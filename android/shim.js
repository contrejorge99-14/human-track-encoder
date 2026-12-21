// ---- Modo app (tablet sin Mac) ----
// Reemplaza al puente del Mac: las repeticiones llegan desde la app (Native) y
// atletas, series y voz se guardan en la propia tablet (localStorage).
(() => {
  const N = window.Native;
  const LS = localStorage;
  const J = (k, d) => { try { const v = JSON.parse(LS.getItem(k)); return v ?? d; } catch { return d; } };
  const S = (k, v) => LS.setItem(k, JSON.stringify(v));
  window.__appStore = { J, S };

  // Datos traídos del Mac la primera vez que se abre la app
  if (!LS.getItem('app:seeded')) {
    if (!LS.getItem('app:athletes')) S('app:athletes', __SEED_ATHLETES__);
    if (!LS.getItem('app:sets')) S('app:sets', __SEED_SETS__);
    LS.setItem('app:seeded', '1');
  }
  // Sonido como viene por defecto (una sola vez, para deshacer la versión en silencio)
  if (!LS.getItem('app:sound-default')) { LS.setItem('muted', '0'); LS.setItem('repSnd', '1'); LS.removeItem('repSay3'); LS.setItem('app:sound-default', '1'); }
  const BUNDLED_VOICE = __SEED_VOICE__;   // { palabra: base64 WAV }

  const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json' } });
  const b64ToBytes = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));
  const bytesToB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const voiceB64 = w => LS.getItem('app:voz:' + w) || BUNDLED_VOICE[w] || null;

  // ---- eventos del encoder (en lugar de /events del Mac) ----
  let seq = 0, setId = null, st = { type: 'status', status: 'buscando', name: null, battery: null, setOpen: false };
  const listeners = new Set();
  const statusEv = () => ({ ...st, setId, seq });
  const dispatch = ev => listeners.forEach(l => l._send(ev));
  window.__native = ev => {
    if (ev.type === 'status') { st = ev; dispatch(statusEv()); }
    else if (ev.type === 'rep') dispatch({ type: 'rep', rep: ev.rep, seq: ++seq, setId });
    else dispatch(ev);
  };
  class AppEvents {
    constructor() { this.onmessage = null; this.onerror = null; listeners.add(this); setTimeout(() => this._send(statusEv()), 0); }
    _send(ev) { try { this.onmessage && this.onmessage({ data: JSON.stringify(ev) }); } catch (e) { console.error(e); } }
    close() { listeners.delete(this); }
  }
  window.EventSource = AppEvents;
  setInterval(() => dispatch(statusEv()), 8000);   // mantiene viva la página (su vigilante espera noticias cada 20 s)

  // ---- «servidor» local: mismas rutas que bridge.py ----
  const origFetch = window.fetch.bind(window);
  async function bodyJson(opt) { try { return JSON.parse(typeof opt.body === 'string' ? opt.body : await new Response(opt.body).text()); } catch { return {}; } }
  async function route(p, m, q, opt) {
    let mm;
    if (p === '/api/start') {
      setId = 's' + Date.now();
      const err = N.startSet(Number(q.get('rom') || 20), q.get('ecc') === '1');
      return json(err ? { ok: false, error: err } : { ok: true });
    }
    if (p === '/api/stop') { N.stopSet(); return json({ ok: true }); }
    if (p === '/api/connect') { N.connect(); return json({ ok: true }); }
    if (p === '/api/disconnect') { N.disconnect(); return json({ ok: true }); }
    if (p === '/api/rmtests' && m === 'GET') return json(J('app:rmtests', []));
    if (p === '/api/rmtests' && m === 'POST') { const a = J('app:rmtests', []); a.push(await bodyJson(opt)); LS.setItem('app:rmtests', JSON.stringify(a)); return json({ ok: true }); }
    if (p === '/api/plan' && m === 'GET') return json(J('app:plan', {}));
    if (p === '/api/plan' && m === 'POST') { LS.setItem('app:plan', JSON.stringify(await bodyJson(opt))); return json({ ok: true }); }
    if (p === '/api/exercises' && m === 'GET') return json(J('app:exercises', {}));
    if (p === '/api/exercises' && m === 'POST') { LS.setItem('app:exercises', JSON.stringify(await bodyJson(opt))); return json({ ok: true }); }
    if (p === '/api/athletes' && m === 'GET') return json(J('app:athletes', []));
    if (p === '/api/athletes' && m === 'POST') {
      const a = await bodyJson(opt); const name = String(a.name || '').trim();
      if (!name) return json({ ok: false, error: 'Falta el nombre' });
      const list = J('app:athletes', []); a.name = name;
      if (a.id && list.some(x => x.id === a.id)) list[list.findIndex(x => x.id === a.id)] = { ...list.find(x => x.id === a.id), ...a };
      else { a.id = 'a' + Date.now(); a.created = new Date().toISOString(); list.push(a); }
      S('app:athletes', list); return json({ ok: true, id: a.id });
    }
    if ((mm = p.match(/^\/api\/athletes\/([^/]+)$/)) && m === 'DELETE') {
      S('app:athletes', J('app:athletes', []).filter(x => x.id !== mm[1])); return json({ ok: true });
    }
    if (p === '/api/sets' && m === 'GET') {
      const a = q.get('athlete'); return json(J('app:sets', []).filter(s => !a || s.athlete === a));
    }
    if (p === '/api/sets' && m === 'POST') {
      const s = await bodyJson(opt), list = J('app:sets', []);
      if (s.setId && list.some(x => x.setId === s.setId)) return json({ ok: true, dup: true });
      s.saved = new Date().toISOString(); list.push(s);
      try { S('app:sets', list); } catch (e) { return json({ ok: false, error: 'La tablet se quedó sin espacio para guardar' }); }
      return json({ ok: true });
    }
    if (p === '/api/voice' && m === 'GET') {
      const ws = new Set(Object.keys(BUNDLED_VOICE));
      for (let i = 0; i < LS.length; i++) { const k = LS.key(i); if (k.startsWith('app:voz:')) ws.add(k.slice(8)); }
      return json([...ws]);
    }
    if ((mm = p.match(/^\/api\/voice\/([a-z0-9]+)$/)) && m === 'POST') {
      const u8 = new Uint8Array(await new Response(opt.body).arrayBuffer());
      if (u8.length > 600000) return json({ ok: false, error: 'Grabación demasiado larga' });
      try { LS.setItem('app:voz:' + mm[1], bytesToB64(u8)); } catch { return json({ ok: false, error: 'No hay espacio para guardar la grabación' }); }
      return json({ ok: true });
    }
    if ((mm = p.match(/^\/voz\/([a-z0-9]+)\.wav$/))) {
      const b = voiceB64(mm[1]); if (!b) return new Response('', { status: 404 });
      return new Response(b64ToBytes(b), { headers: { 'Content-Type': 'audio/wav' } });
    }
    return json({ ok: false, error: 'No disponible en la app' }, 404);
  }
  window.fetch = async (url, opt = {}) => {
    const u = new URL(String(url), 'http://app.local/');
    if (u.host === 'app.local' && (u.pathname.startsWith('/api/') || u.pathname.startsWith('/voz/')))
      return route(u.pathname, (opt.method || 'GET').toUpperCase(), u.searchParams, opt);
    return origFetch(url, opt);
  };

  // ---- voz del sistema: la de Android (la del navegador no funciona dentro de apps) ----
  let ttsN = 0; const ttsCb = {};
  window.__ttsDone = id => { const f = ttsCb[id]; delete ttsCb[id]; f && f(); };
  function Utter(text) { this.text = text; this.lang = 'es-ES'; this.rate = 1; this.pitch = 1; this.onend = null; }
  const synth = {
    speak(u) { const id = 'u' + (++ttsN); if (u.onend) ttsCb[id] = u.onend;
      if (!N.speak(String(u.text), u.rate || 1, u.pitch || 1, id)) { delete ttsCb[id]; u.onend && setTimeout(u.onend, 0); } },
    cancel() { N.stopSpeak(); }, getVoices() { return []; }, speaking: false, pending: false,
  };
  try { Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true, writable: true }); } catch {}
  try { Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utter, configurable: true, writable: true }); } catch {}

  // ---- descargas (CSV): se guardan en la carpeta Descargas de la tablet ----
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && this.href.startsWith('blob:')) {
      origFetch(this.href).then(r => r.text()).then(t => { const e = N.saveText(this.download, t, 'text/csv'); if (e) alert('No pude guardar: ' + e); });
      return;
    }
    return origClick.call(this);
  };
})();
