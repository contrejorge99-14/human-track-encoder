// ---- Extras de la app: exportar todo lo guardado en la tablet ----
(() => {
  const { J } = window.__appStore;
  const today = () => new Date().toISOString().slice(0, 10);
  $('btnCsvAll').onclick = () => {
    const sets = J('app:sets', []);
    if (!sets.length) { alert('Aún no hay series guardadas.'); return; }
    const rows = [['fecha', 'hora', 'atleta', 'ejercicio', 'carga_kg', 'rep', 'tipo', 'mpv', 'vel_media', 'vel_pico', 'recorrido_cm', 'acel_media', 'acel_pico', 't_pico_ms', 'indice_acel']];
    const q = x => x == null ? '' : /[",\n]/.test(String(x)) ? '"' + String(x).replace(/"/g, '""') + '"' : x;
    sets.forEach(s => (s.detail || []).forEach((r, i) => rows.push([s.date, s.time, s.athleteName, s.exercise, s.load, i + 1, r.type, r.mpv, r.mv, r.pv, r.rom, r.macc, r.pacc,
      r.ttp && Math.round(r.ttp), r.pv && r.ttp ? (r.pv / (r.ttp / 1000)).toFixed(2) : ''].map(q))));
    const e = Native.saveText('encoder-historial-' + today() + '.csv', rows.map(r => r.join(',')).join('\n'), 'text/csv');
    if (e) alert('No pude guardar: ' + e);
  };
  $('btnBackup').onclick = () => {
    const data = { athletes: J('app:athletes', []), sets: J('app:sets', []), exported: new Date().toISOString() };
    const e = Native.saveText('encoder-respaldo-' + today() + '.json', JSON.stringify(data), 'application/json');
    if (e) alert('No pude guardar: ' + e);
  };
})();
