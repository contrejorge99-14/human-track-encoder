"""Arma la app Android (Encoder.apk) a partir de la página index.html.

Uso:  python3 android/build.py
Necesita: Android SDK (build-tools 34, platform android-30) y openjdk@17 de Homebrew.
"""
import sys
import base64, json, os, re, shutil, subprocess, sys, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SDK = Path.home() / "Library/Android/sdk"
BT = SDK / "build-tools/34.0.0"
JAR = SDK / "platforms/android-30/android.jar"
JDK = Path("/opt/homebrew/opt/openjdk@17/bin")
OUT = HERE / "out"
ENV = dict(os.environ, PATH=f"{JDK}:{os.environ['PATH']}", JAVA_HOME=str(JDK.parent))


def run(*cmd):
    r = subprocess.run([str(c) for c in cmd], env=ENV, capture_output=True, text=True)
    if r.returncode:
        print(r.stdout, r.stderr, file=sys.stderr)
        sys.exit("Falló: " + " ".join(map(str, cmd[:2])))
    return r.stdout


def must_replace(html, old, new, count=1):
    if html.count(old) != count:
        sys.exit(f"No encontré el texto a cambiar ({html.count(old)} veces): {old[:60]!r}")
    return html.replace(old, new)


def build_html():
    html = (ROOT / "index.html").read_text()
    # sin manifest/iconos web
    html = must_replace(html, '<link rel="manifest" href="/manifest.json">\n', "")
    html = must_replace(html, '<link rel="icon" href="/icon-192.png">\n', "")
    # grabar la voz directo en la tablet
    html = re.sub(r'<div class="mut">Graba cada frase con tu voz\..*?</div>',
                  '<div class="mut">Graba cada frase con tu voz: pulsa «🎙 Grabar», espera el pitido y dila (tienes 2 segundos).</div>', html, count=1, flags=re.S)
    html = must_replace(html, '<button class="sec" data-pfile="${p.w}">📱 Grabar</button><button class="sec" data-prec="${p.w}">🎙 Mac</button>',
                        '<button class="sec" data-prec="${p.w}">🎙 Grabar</button>')
    html = must_replace(html, " Graba desde el Mac: el móvil no deja usar el micrófono en esta página.", "")
    html = must_replace(html, '<button id="btnFull" class="sec">⛶</button>', "")
    html = must_replace(html, "$('btnFull').onclick", "if ($('btnFull')) $('btnFull').onclick")
    # exportar todo
    html = must_replace(html, '<button id="btnCsv" class="sec" disabled>Descargar CSV</button>',
                        '<button id="btnCsv" class="sec" disabled>CSV de hoy</button> <button id="btnCsvAll" class="sec">CSV de todo el historial</button>'
                        ' <button id="btnBackup" class="sec">Respaldo completo</button>')
    html = must_replace(html, "Sin conexión con el Mac: ¿está encendido y con \"Abrir encoder\" abierto?", "Sin conexión con el encoder")
    # datos actuales del Mac como punto de partida
    if CLEAN:   # versión para compartir: sin atletas, series ni voz grabada
        ath, sets, voice = [], [], {}
    else:
      ath = json.loads((ROOT / "datos/atletas.json").read_text()) if (ROOT / "datos/atletas.json").exists() else []
      sets = [json.loads(l) for l in (ROOT / "datos/series.jsonl").read_text().splitlines() if l.strip()] if (ROOT / "datos/series.jsonl").exists() else []
      voice = {p.stem: base64.b64encode(p.read_bytes()).decode() for p in sorted((ROOT / "datos/voz").glob("*.wav"))}
    clip = ROOT / "media/soyotro.mp4"
    if CLEAN or not clip.exists():
        html = re.sub(r'<!--clips-->.*?<!--/clips-->', '', html, count=1, flags=re.S)
    else:
        pass   # el clip va como archivo en assets/media (WebView no reproduce bien videos en data:)
    shim = (HERE / "shim.js").read_text()
    shim = shim.replace("__SEED_ATHLETES__", json.dumps(ath, ensure_ascii=False)).replace("__SEED_SETS__", json.dumps(sets, ensure_ascii=False)) \
               .replace("__SEED_VOICE__", json.dumps(voice))
    extra = (HERE / "extra.js").read_text()
    html = must_replace(html, "<script>\nconst $ = id", "<script>\n" + shim + "\n</script>\n<script>\nconst $ = id")
    html = must_replace(html, "</script>\n</body>", "</script>\n<script>\n" + extra + "</script>\n</body>")
    print(f"Página: {len(ath)} atletas, {len(sets)} series, voz: {', '.join(voice) or 'ninguna'}")
    return html


CLEAN = "--limpia" in sys.argv


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / "assets").mkdir(parents=True)
    (OUT / "classes").mkdir()
    (OUT / "dex").mkdir()
    (OUT / "assets/index.html").write_text(build_html())
    (OUT / "assets/media").mkdir(exist_ok=True)
    if not CLEAN: (OUT / "assets/devtools").write_text("1")
    if (ROOT / "media/intro.m4a").exists(): shutil.copy(ROOT / "media/intro.m4a", OUT / "assets/media/intro.m4a")
    if not CLEAN and (ROOT / "media/soyotro.mp4").exists():
        (OUT / "assets/media").mkdir(exist_ok=True)
        for f in ("soyotro.mp4", "nau.mp4"):
            if (ROOT / "media" / f).exists(): shutil.copy(ROOT / "media" / f, OUT / "assets/media" / f)

    run(BT / "aapt2", "compile", "--dir", HERE / "res", "-o", OUT / "res.zip")
    run(BT / "aapt2", "link", "-I", JAR, "--manifest", HERE / "AndroidManifest.xml", "-A", OUT / "assets",
        "--min-sdk-version", "23", "--target-sdk-version", "30", "--version-code", "17", "--version-name", "3.0",
        "-o", OUT / "base.apk", OUT / "res.zip")
    srcs = [str(p) for p in (HERE / "src").rglob("*.java")]
    run(JDK / "javac", "-source", "8", "-target", "8", "-bootclasspath", f"{JAR}:{BT / 'core-lambda-stubs.jar'}", "-Xlint:-options", "-encoding", "UTF-8",
        "-d", OUT / "classes", *srcs)
    classes = [str(p) for p in (OUT / "classes").rglob("*.class")]
    run(BT / "d8", "--release", "--min-api", "23", "--lib", JAR, "--output", OUT / "dex", *classes)
    shutil.copy(OUT / "base.apk", OUT / "unsigned.apk")
    with zipfile.ZipFile(OUT / "unsigned.apk", "a") as z:
        z.write(OUT / "dex/classes.dex", "classes.dex")
    run(BT / "zipalign", "-f", "-p", "4", OUT / "unsigned.apk", OUT / "aligned.apk")
    ks = HERE / "encoder-app.keystore"   # misma firma siempre, así las actualizaciones se instalan encima
    if not ks.exists():
        run(JDK / "keytool", "-genkeypair", "-keystore", ks, "-alias", "encoder", "-keyalg", "RSA", "-keysize", "2048",
            "-validity", "10000", "-storepass", "encoder-app", "-keypass", "encoder-app", "-dname", "CN=Encoder App")
    apk = ROOT / ("Encoder-para-compartir.apk" if CLEAN else "Encoder.apk")
    run(BT / "apksigner", "sign", "--ks", ks, "--ks-pass", "pass:encoder-app", "--key-pass", "pass:encoder-app",
        "--out", apk, OUT / "aligned.apk")
    run(BT / "apksigner", "verify", apk)
    print(f"Listo: {apk} ({apk.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
