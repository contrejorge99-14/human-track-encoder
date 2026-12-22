"""Puente encoder Vitruve -> página web local.

Se conecta al encoder por Bluetooth (bleak), descifra cada repetición y la
envía a la página http://127.0.0.1:8765 mediante Server-Sent Events.
Uso: .venv/bin/python bridge.py
"""
import asyncio, json, random, time
from pathlib import Path
from aiohttp import web
from bleak import BleakScanner, BleakClient
from Crypto.Cipher import AES

HERE = Path(__file__).parent
PORT = 8765
SVC = "4fafc201-1fb5-459e-8fcc-c5c9c331914b"
REPS = "8bfe4af5-79ad-4858-903a-b670c659b9f2"
TEETH = "beb5483e-36e1-4688-b7f5-eabcd61b26a8"
KEY = "bdd9354f-57be-455a-9756-e4c81a21a526"
RELAY = "0311be00-2c80-4ead-81bd-3410a7055abb"
BATT = "3f9a766c-c8ed-49ef-a1f4-5ebe4d1a7293"
ALPH = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#/()[]{}-_=*+"


def make_key():
    t = "".join(random.choice(ALPH) for _ in range(15))
    t = t[:2] + str(random.randint(7, 9)) + t[2:]
    t = t[:5] + str(random.randint(0, 9)) + t[5:]
    t = t[:9] + str(random.randint(0, 3)) + t[9:]
    return t[:15] + "x" + t[15:]


def parse_rep(s):
    """Mismo formato que la app: @N*MPV#ROM$PV?MV/PACC{C|E}MACC%PCT"""
    typ = "concentric" if "C" in s else "eccentric"
    s = s.replace("&", "")
    def sp(x, d):
        i = x.find(d)
        return (x, "") if i < 0 else (x[:i], x[i + 1:])
    num, a = sp(s, "*"); mpv, b = sp(a, "#"); rom, c = sp(b, "$"); pv, d = sp(c, "?")
    mv, e = sp(d, "/"); pacc, f = sp(e, "E" if typ == "eccentric" else "C"); macc, pct = sp(f, "%")
    n = lambda x: float(x) if x not in ("", None) else None
    rom_cm = n(rom)
    ttp = (rom_cm / 100) / n(mv) * (n(pct) / 100) * 1000 if rom_cm and n(mv) and pct else None
    return dict(n=int(num.replace("@", "") or 0), type=typ, mpv=n(mpv), rom=rom_cm, pv=n(pv), mv=n(mv),
                pacc=n(pacc), macc=n(macc), ttp=ttp, raw=s, t=time.time())


class Encoder:
    def __init__(self):
        self.client = None
        self.name = None
        self.battery = None
        self.set_open = False
        self.reps_buf = ""
        self.teeth_buf = ""
        self.subscribers = set()
        self.seq = 0
        self.recent = []          # últimas repeticiones, para reenviarlas si la página se reconecta
        self.set_id = None
        self.want_connected = True
        self.status = "buscando"

    # ---- eventos hacia la página ----
    def emit(self, **ev):
        if ev.get("type") == "rep":
            self.seq += 1
            ev["seq"] = self.seq
            ev["setId"] = self.set_id
            self.recent = (self.recent + [(self.seq, json.dumps(ev))])[-300:]
        data = json.dumps(ev)
        for q in list(self.subscribers):
            q.put_nowait(data)

    def log(self, msg):
        print(msg, flush=True)
        self.emit(type="log", msg=msg)

    def push_status(self):
        self.emit(type="status", status=self.status, name=self.name, battery=self.battery, setOpen=self.set_open, setId=self.set_id, seq=self.seq)

    # ---- Bluetooth ----
    async def run(self):
        while True:
            if not self.want_connected:
                await asyncio.sleep(0.5); continue
            try:
                await self.connect_once()
            except Exception as e:
                self.log("Error de conexión: %s" % e)
            self.client = None; self.set_open = False
            self.status = "buscando" if self.want_connected else "desconectado"; self.push_status()
            await asyncio.sleep(2)

    async def connect_once(self):
        self.status = "buscando"; self.push_status()
        dev = await BleakScanner.find_device_by_filter(
            lambda d, a: (d.name or a.local_name or "").startswith("Vit") or SVC in (a.service_uuids or []), timeout=10)
        if not dev:
            return
        self.status = "conectando"; self.name = dev.name; self.push_status()
        disconnected = asyncio.Event()
        async with BleakClient(dev, timeout=20, disconnected_callback=lambda _: disconnected.set()) as c:
            self.client = c
            key = make_key()
            aes = AES.new(key[:-3].encode(), AES.MODE_ECB)
            self.dec = lambda b: aes.decrypt(bytes(b)[: len(b) // 16 * 16]).decode("utf-8", "replace").replace("\x00", "")
            await c.write_gatt_char(KEY, key.encode(), response=True)
            await self.read_battery()
            # El encoder no tiene descriptor CCCD: el intento de suscripción falla,
            # pero tras él macOS entrega igualmente las notificaciones.
            for ch in (REPS, TEETH):
                try:
                    await c.start_notify(ch, lambda *_: None)
                except Exception:
                    pass
            deleg = c._backend._delegate
            h_reps = c.services.get_characteristic(REPS).handle
            h_teeth = c.services.get_characteristic(TEETH).handle
            deleg._characteristic_notify_callbacks[h_reps] = self.on_reps
            deleg._characteristic_notify_callbacks[h_teeth] = self.on_teeth
            self.status = "conectado"; self.push_status(); self.log("Conectado a %s" % dev.name)
            while c.is_connected and self.want_connected and not disconnected.is_set():
                await asyncio.sleep(0.3)
            if c.is_connected and self.set_open:
                await self.close_set()
        self.log("Encoder desconectado")

    async def read_battery(self):
        try:
            v = bytes(await self.client.read_gatt_char(BATT)).decode("ascii", "ignore")
            self.battery = "".join(ch for ch in v if ch.isdigit()) or None
        except Exception:
            pass

    def on_reps(self, data):
        t = self.dec(data)
        if self.set_open:
            self.reps_buf += t

    def on_teeth(self, data):
        t = self.dec(data)
        if not self.set_open:
            return
        self.teeth_buf += t
        if "&" not in self.teeth_buf:
            return
        vals = []
        for x in self.teeth_buf.split("$"):
            try:
                vals.append(float(x.replace("@", "").replace("&", "")))
            except ValueError:
                pass
        vals = vals[1:]
        if not vals:
            return
        pct = (vals.index(max(vals)) + 1) / len(vals) * 100
        raw = self.reps_buf + "%%%.2f" % pct
        self.reps_buf = ""; self.teeth_buf = ""
        parts = [p for p in raw.split("^") if p]
        for i, part in enumerate(parts):
            try:
                rep = parse_rep(part)
                if i == len(parts) - 1:
                    rep["vel"] = vals      # velocidades dentro de la repetición: con esto la página arma la curva de fuerza
                self.emit(type="rep", rep=rep)
                print("REP", {k: v for k, v in rep.items() if k != "vel"}, flush=True)
            except Exception as e:
                self.log("No pude leer una repetición: %r (%s)" % (part, e))

    async def open_set(self, rom, ecc):
        rom = max(10, min(99, int(rom)))
        self.reps_buf = ""; self.teeth_buf = ""
        self.set_id = "s%d" % int(time.time() * 1000)
        await self.client.write_gatt_char(RELAY, ("S%d%s!7" % (rom, "EM" if ecc else "CM")).encode(), response=True)
        self.set_open = True; self.push_status(); self.log("Serie abierta (recorrido mín. %d cm)" % rom)

    async def close_set(self):
        self.set_open = False
        try:
            await self.client.write_gatt_char(RELAY, b"F26/9!7", response=True)
        except Exception as e:
            self.log("Error al cerrar la serie: %s" % e)
        await self.read_battery(); self.push_status(); self.log("Serie cerrada")


enc = Encoder()

# ---- Atletas y series guardados en disco (carpeta datos/) ----
DATA = HERE / "datos"
DATA.mkdir(exist_ok=True)
ATHLETES = DATA / "atletas.json"
SETS = DATA / "series.jsonl"


def load_athletes():
    return json.loads(ATHLETES.read_text()) if ATHLETES.exists() else []


def save_athletes(lst):
    tmp = ATHLETES.with_suffix(".tmp"); tmp.write_text(json.dumps(lst, ensure_ascii=False, indent=1)); tmp.replace(ATHLETES)


EXERCISES = DATA / "ejercicios.json"


async def exercises_get(_):
    try:
        return web.json_response(json.loads(EXERCISES.read_text()))
    except Exception:
        return web.json_response({})


async def exercises_post(request):
    body = await request.json()
    if not isinstance(body, dict):
        return web.json_response({"ok": False, "error": "formato"}, status=400)
    tmp = EXERCISES.with_suffix(".tmp")
    tmp.write_text(json.dumps(body, ensure_ascii=False, indent=1))
    tmp.replace(EXERCISES)
    return web.json_response({"ok": True})


RMTESTS = DATA / "tests_1rm.json"


async def rmtests_get(_):
    try:
        return web.json_response(json.loads(RMTESTS.read_text()))
    except Exception:
        return web.json_response([])


async def rmtests_post(request):
    body = await request.json()
    try:
        allt = json.loads(RMTESTS.read_text())
    except Exception:
        allt = []
    allt.append(body)
    tmp = RMTESTS.with_suffix(".tmp")
    tmp.write_text(json.dumps(allt, ensure_ascii=False, indent=1))
    tmp.replace(RMTESTS)
    return web.json_response({"ok": True})


PLAN = DATA / "calendario.json"


async def plan_get(_):
    try:
        return web.json_response(json.loads(PLAN.read_text()))
    except Exception:
        return web.json_response({})


async def plan_post(request):
    body = await request.json()
    if not isinstance(body, dict):
        return web.json_response({"ok": False, "error": "formato"}, status=400)
    tmp = PLAN.with_suffix(".tmp")
    tmp.write_text(json.dumps(body, ensure_ascii=False, indent=1))
    tmp.replace(PLAN)
    return web.json_response({"ok": True})


async def athletes_get(_):
    return web.json_response(load_athletes())


async def athletes_post(request):
    body = await request.json()
    name = (body.get("name") or "").strip()
    if not name:
        return web.json_response({"ok": False, "error": "Falta el nombre"})
    lst = load_athletes()
    if body.get("id"):
        for a in lst:
            if a["id"] == body["id"]:
                a.update({k: body.get(k) for k in ("name", "weight", "height", "birth", "sport", "notes")})
                a["name"] = name
        save_athletes(lst)
        return web.json_response({"ok": True, "id": body["id"]})
    aid = "a%d%03d" % (int(time.time()), random.randint(0, 999))
    lst.append({"id": aid, "name": name, "weight": body.get("weight"), "height": body.get("height"), "birth": body.get("birth"),
                "sport": body.get("sport"), "notes": body.get("notes"), "created": time.strftime("%Y-%m-%d")})
    save_athletes(lst)
    return web.json_response({"ok": True, "id": aid})


PHOTOS = DATA / "fotos"
PHOTOS.mkdir(exist_ok=True)


def _aid_ok(aid):
    return aid.isalnum() and len(aid) < 40


async def photo_post(request):
    aid = request.match_info["aid"]
    data = await request.read()
    if not _aid_ok(aid) or not data.startswith(b"\xff\xd8") or len(data) > 1_500_000:
        return web.json_response({"ok": False, "error": "Foto no válida"})
    (PHOTOS / (aid + ".jpg")).write_bytes(data)
    return web.json_response({"ok": True})


async def photo_get(request):
    aid = request.match_info["aid"]
    f = PHOTOS / (aid + ".jpg")
    if not _aid_ok(aid) or not f.exists():
        raise web.HTTPNotFound()
    return web.FileResponse(f, headers={"Cache-Control": "no-cache"})


async def athletes_delete(request):
    aid = request.match_info["aid"]
    save_athletes([a for a in load_athletes() if a["id"] != aid])
    return web.json_response({"ok": True})


VOICE = DATA / "voz"
VOICE.mkdir(exist_ok=True)
VOICE_WORDS = [str(i) for i in range(10)] + ["coma", "poder", "baja", "dale"]


async def voice_list(_):
    return web.json_response([w for w in VOICE_WORDS if (VOICE / (w + ".wav")).exists()])


async def voice_post(request):
    w = request.match_info["w"]
    if w not in VOICE_WORDS:
        return web.json_response({"ok": False, "error": "Palabra no válida"})
    data = await request.read()
    if not data.startswith(b"RIFF") or len(data) > 2_000_000:
        return web.json_response({"ok": False, "error": "Audio no válido"})
    (VOICE / (w + ".wav")).write_bytes(data)
    return web.json_response({"ok": True})


async def voice_get(request):
    w = request.match_info["w"]
    f = VOICE / (w + ".wav")
    if w not in VOICE_WORDS or not f.exists():
        raise web.HTTPNotFound()
    return web.FileResponse(f, headers={"Cache-Control": "no-store"})


async def sets_get(request):
    aid = request.query.get("athlete")
    out = []
    if SETS.exists():
        for line in SETS.read_text().splitlines():
            try:
                s = json.loads(line)
            except ValueError:
                continue
            if not aid or s.get("athlete") == aid:
                out.append(s)
    return web.json_response(out)


def complete_from_server(s):
    """La página puede haberse perdido repeticiones (se recargó o se cortó la Wi-Fi).
    El puente las tiene todas: si tiene más, guarda las del puente."""
    sid = s.get("setId")
    if not sid:
        return
    mine = []
    for _, data in enc.recent:
        ev = json.loads(data)
        if ev.get("setId") == sid and ev.get("rep"):
            mine.append({k: v for k, v in ev["rep"].items() if k != "vel"})
    detail = s.get("detail") or []
    keep_ecc = any(r.get("type") == "eccentric" for r in detail)
    mine = [r for r in mine if r.get("type") == "concentric" or keep_ecc]
    lo, hi = s.get("romMin") or 0, s.get("romMax") or 0   # mismo rango de recorrido que eligió la página
    mine = [r for r in mine if r.get("rom") is None or ((not lo or r["rom"] >= lo) and (not hi or r["rom"] <= hi))]
    seen, uniq = set(), []
    for r in mine:
        k = (r.get("n"), r.get("type"))
        if k in seen:
            continue
        seen.add(k)
        if r.get("type") != "concentric" and uniq and uniq[-1].get("type") != "concentric":
            uniq[-1] = r          # nunca dos excéntricas seguidas: queda la última
        else:
            uniq.append(r)
    while uniq and uniq[-1].get("type") != "concentric":
        uniq.pop()
    con = [r for r in uniq if r.get("type") == "concentric"]
    if len(con) <= len([r for r in detail if r.get("type") == "concentric"]):
        return
    s["detail"] = uniq
    m = [r["mpv"] for r in con if r.get("mpv") is not None]
    s["reps"] = len(con)
    if m:
        s["best"] = max(m); s["mean"] = sum(m) / len(m)
    s["bestPv"] = max((r.get("pv") or 0) for r in con)
    s["completedByBridge"] = True


async def sets_post(request):
    s = await request.json()
    if s.get("setId") and SETS.exists() and ('"setId": "%s"' % s["setId"]) in SETS.read_text():
        return web.json_response({"ok": True, "duplicate": True})
    complete_from_server(s)
    s["saved"] = time.strftime("%Y-%m-%d %H:%M:%S")
    with SETS.open("a") as f:
        f.write(json.dumps(s, ensure_ascii=False) + "\n")
    return web.json_response({"ok": True})


async def index(_):
    return web.FileResponse(HERE / "index.html", headers={"Cache-Control": "no-store"})


async def events(request):
    resp = web.StreamResponse(headers={"Content-Type": "text/event-stream", "Cache-Control": "no-cache"})
    await resp.prepare(request)
    try:
        since = int(request.query.get("since", "-1"))
    except ValueError:
        since = -1
    q = asyncio.Queue(); enc.subscribers.add(q)
    for seq, data in enc.recent:          # reenvía lo que la página se perdió mientras estaba desconectada
        if seq > since >= 0:
            q.put_nowait(data)
    enc.push_status()
    try:
        await resp.write(b"retry: 2000\n\n")
        while True:
            try:
                data = await asyncio.wait_for(q.get(), timeout=8)
                await resp.write(("data: %s\n\n" % data).encode())
            except asyncio.TimeoutError:
                await resp.write(b'data: {"type":"ping"}\n\n')
    except (ConnectionResetError, asyncio.CancelledError):
        pass
    finally:
        enc.subscribers.discard(q)
    return resp


async def api(request):
    action = request.match_info["action"]
    try:
        if action == "start":
            if not (enc.client and enc.client.is_connected):
                return web.json_response({"ok": False, "error": "Encoder no conectado"})
            await enc.open_set(request.query.get("rom", 20), request.query.get("ecc") == "1")
        elif action == "stop":
            if enc.client and enc.client.is_connected:
                await enc.close_set()
        elif action == "connect":
            enc.want_connected = True
        elif action == "disconnect":
            enc.want_connected = False
        return web.json_response({"ok": True})
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)})


async def main():
    app = web.Application()
    app.router.add_get("/", index)
    app.router.add_get("/events", events)
    app.router.add_get("/fondo.png", lambda _: web.FileResponse(HERE / "fondo.png"))
    for f in ("manifest.json", "icon-192.png", "icon-512.png", "prueba.html", "media/soyotro.mp4", "media/nau.mp4", "media/intro.m4a"):
        app.router.add_get("/" + f, lambda _, f=f: web.FileResponse(HERE / f))
    # la app Android para la tablet (se arma con android/build.py)
    app.router.add_get("/app-compartir", lambda _: web.FileResponse(HERE / "Encoder-para-compartir.apk", headers={
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Disposition": 'attachment; filename="Encoder.apk"'}))
    app.router.add_get("/app", lambda _: web.FileResponse(HERE / "Encoder.apk", headers={
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Disposition": 'attachment; filename="Encoder.apk"'}))
    app.router.add_get("/api/rmtests", rmtests_get)
    app.router.add_post("/api/rmtests", rmtests_post)
    app.router.add_get("/api/plan", plan_get)
    app.router.add_post("/api/plan", plan_post)
    app.router.add_get("/api/exercises", exercises_get)
    app.router.add_post("/api/exercises", exercises_post)
    app.router.add_get("/api/athletes", athletes_get)
    app.router.add_post("/api/athletes", athletes_post)
    app.router.add_delete("/api/athletes/{aid}", athletes_delete)
    app.router.add_post("/api/athletes/{aid}/photo", photo_post)
    app.router.add_get("/fotos/{aid}.jpg", photo_get)
    app.router.add_get("/api/sets", sets_get)
    app.router.add_get("/api/voice", voice_list)
    app.router.add_post("/api/voice/{w}", voice_post)
    app.router.add_get("/voz/{w}.wav", voice_get)
    app.router.add_post("/api/sets", sets_post)
    app.router.add_post("/api/{action}", api)
    runner = web.AppRunner(app); await runner.setup()
    await web.TCPSite(runner, "0.0.0.0", PORT).start()
    import socket
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(("10.255.255.255", 1)); ip = s.getsockname()[0]; s.close()
    except OSError:
        ip = "127.0.0.1"
    print("Página lista en http://127.0.0.1:%d" % PORT, flush=True)
    print("Desde el móvil (misma Wi-Fi): http://%s:%d" % (ip, PORT), flush=True)
    await enc.run()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
