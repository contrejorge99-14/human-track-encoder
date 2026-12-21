// Ejemplos ejecutables: `node ejemplo.js` (Node 18+). Sirven también como tests (assert).
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { estimate1RMFromProfile, estimate1RMFromSingleLoad, bestRepPerLoad, suggestNextLoad } from './rmVelocity.js';

const { exercises } = JSON.parse(readFileSync(new URL('./exercises.json', import.meta.url)));
const show = (title, r) => console.log(`\n=== ${title} ===\n`, JSON.stringify(r, null, 1));

// 1) Press banca, 4 cargas, encoder que mide MPV (mejor rep por carga)
const bench = estimate1RMFromProfile({
  exercise: exercises.bench_press,
  velocityType: 'MPV',
  points: bestRepPerLoad([
    { loadKg: 40, reps: [{ velocity: 1.10 }, { velocity: 1.14 }, { velocity: 1.12 }] },
    { loadKg: 60, reps: [{ velocity: 0.80 }, { velocity: 0.79 }] },
    { loadKg: 70, reps: [{ velocity: 0.64 }, { velocity: 0.62 }] },
    { loadKg: 80, reps: [{ velocity: 0.48 }] },
  ]),
});
show('Press banca (perfil)', bench);
assert.equal(bench.ok, true);
assert.ok(bench.oneRM > 95 && bench.oneRM < 100, 'banca ≈ 99 kg');
assert.ok(bench.profile.r2 > 0.99);

// 2) Misma persona, estimación rápida con una sola carga (70 kg a 0.64 m/s MPV)
const quick = estimate1RMFromSingleLoad({ exercise: exercises.bench_press, loadKg: 70, velocity: 0.64, velocityType: 'MPV' });
show('Press banca (una carga)', quick);
assert.ok(quick.oneRM > 95 && quick.oneRM < 105);

// 3) Sentadilla, MV, 5 cargas
const squat = estimate1RMFromProfile({
  exercise: exercises.back_squat,
  velocityType: 'MV',
  points: [
    { loadKg: 60, velocity: 1.15 }, { loadKg: 80, velocity: 0.98 }, { loadKg: 100, velocity: 0.82 },
    { loadKg: 115, velocity: 0.70 }, { loadKg: 125, velocity: 0.61 },
  ],
});
show('Sentadilla', squat);
assert.ok(squat.oneRM > 155 && squat.oneRM < 165, 'sentadilla ≈ 160 kg');

// 4) Peso muerto, MV
const dl = estimate1RMFromProfile({
  exercise: exercises.deadlift,
  velocityType: 'MV',
  points: [{ loadKg: 80, velocity: 0.95 }, { loadKg: 110, velocity: 0.74 }, { loadKg: 130, velocity: 0.61 }, { loadKg: 150, velocity: 0.47 }],
});
show('Peso muerto', dl);
assert.ok(dl.oneRM > 180 && dl.oneRM < 190, 'peso muerto ≈ 183 kg');

// 5) Hip thrust, MV
const ht = estimate1RMFromProfile({
  exercise: exercises.hip_thrust,
  velocityType: 'MV',
  points: [{ loadKg: 80, velocity: 0.90 }, { loadKg: 120, velocity: 0.70 }, { loadKg: 150, velocity: 0.55 }, { loadKg: 170, velocity: 0.45 }],
});
show('Hip thrust', ht);
assert.ok(ht.oneRM > 205 && ht.oneRM < 215, 'hip thrust ≈ 210 kg');

// 6) Dominadas: peso corporal 75 kg, lastre 0 / 10 / 20 / 30 kg, MPV
const pu = estimate1RMFromProfile({
  exercise: exercises.pull_up,
  velocityType: 'MPV',
  bodyMassKg: 75,
  points: [{ loadKg: 0, velocity: 0.95 }, { loadKg: 10, velocity: 0.78 }, { loadKg: 20, velocity: 0.62 }, { loadKg: 30, velocity: 0.46 }],
});
show('Dominadas', pu);
assert.ok(pu.oneRM > 45 && pu.oneRM < 50, 'lastre ≈ 46 kg');
assert.ok(pu.oneRMSystem > 120 && pu.oneRMSystem < 125);

// 7) Errores y avisos
const bad = estimate1RMFromProfile({ exercise: exercises.pull_up, velocityType: 'MPV', points: [{ loadKg: 0, velocity: 1 }] });
assert.equal(bad.ok, false); // falta peso corporal
const flat = estimate1RMFromProfile({ exercise: exercises.bench_press, velocityType: 'MPV', points: [{ loadKg: 40, velocity: 1.0 }, { loadKg: 50, velocity: 1.05 }] });
assert.equal(flat.notices[0].code, 'NON_NEGATIVE_SLOPE');
const noEq = estimate1RMFromSingleLoad({ exercise: exercises.deadlift, loadKg: 100, velocity: 0.7, velocityType: 'MV' });
assert.equal(noEq.ok, false);

// 8) Sugerencia de siguiente carga durante el test
show('Siguiente carga (banca)', suggestNextLoad({ exercise: exercises.bench_press, points: [{ loadKg: 40, velocity: 1.14 }, { loadKg: 60, velocity: 0.80 }] }));

console.log('\nTodos los ejemplos OK ✔');
