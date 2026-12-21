// Implementación de referencia: estimación del 1RM por velocidad de ejecución.
// JavaScript puro (ES modules), sin dependencias. Ver README.md para la teoría.
// Portar a TS/Swift/Kotlin/Python manteniendo las fórmulas tal cual.

/**
 * @typedef {'MV'|'MPV'} VelocityType
 * @typedef {{ loadKg: number, velocity: number }} Point  // loadKg = carga externa (o lastre en ejercicios de peso corporal)
 * @typedef {{ level: 'error'|'warning'|'info', code: string, message: string }} Notice
 */

const round = (x, step = 0.5) => Math.round(x / step) * step;
const r3 = (x) => Math.round(x * 1000) / 1000;

/** Regresión lineal v = a + b·L (mínimos cuadrados). */
export function linearRegression(points) {
  const n = points.length;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const p of points) {
    sxy += (p.x - mx) * (p.y - my);
    sxx += (p.x - mx) ** 2;
    syy += (p.y - my) ** 2;
  }
  if (sxx === 0) return null;
  const b = sxy / sxx;
  const a = my - b * mx;
  const ssRes = points.reduce((s, p) => s + (p.y - (a + b * p.x)) ** 2, 0);
  const r2 = syy === 0 ? 0 : 1 - ssRes / syy;
  const see = n >= 3 ? Math.sqrt(ssRes / (n - 2)) : null;
  return { a, b, r2, see, n };
}

/** Devuelve la MVT a usar: personal > general del mismo tipo > general del otro tipo (con aviso). */
export function resolveMVT(exercise, velocityType, personalMVT, notices) {
  if (personalMVT && personalMVT.velocityType === velocityType) {
    return { value: personalMVT.value, origin: 'personal' };
  }
  const same = exercise.mvt[velocityType];
  if (same) {
    if (!same.verified) notices.push({ level: 'info', code: 'MVT_UNVERIFIED', message: `MVT ${velocityType} de ${exercise.name} (${same.value} m/s) es un valor por defecto no verificado.` });
    return { value: same.value, origin: 'general' };
  }
  const other = exercise.mvt[velocityType === 'MV' ? 'MPV' : 'MV'];
  if (other) {
    notices.push({ level: 'warning', code: 'MVT_TYPE_FALLBACK', message: `No hay MVT ${velocityType} para ${exercise.name}; se usa la de ${velocityType === 'MV' ? 'MPV' : 'MV'} (${other.value} m/s).` });
    return { value: other.value, origin: 'general-other-type' };
  }
  throw new Error(`Sin MVT para ${exercise.name}`);
}

/** Mejor (más rápida) velocidad por carga a partir de sets con varias reps. */
export function bestRepPerLoad(sets) {
  return sets
    .filter((s) => s.reps && s.reps.length)
    .map((s) => ({ loadKg: s.loadKg, velocity: Math.max(...s.reps.map((r) => r.velocity)) }));
}

/**
 * MÉTODO A / C — perfil individual carga‑velocidad.
 * @param {object} opts
 * @param {object} opts.exercise        entrada de exercises.json
 * @param {Point[]} opts.points         una entrada por carga (mejor rep)
 * @param {VelocityType} opts.velocityType
 * @param {number} [opts.bodyMassKg]    obligatorio si exercise.bodyweight
 * @param {{value:number, velocityType:VelocityType}} [opts.personalMVT]
 * @param {number} [opts.roundingKg=0.5]
 */
export function estimate1RMFromProfile({ exercise, points, velocityType, bodyMassKg, personalMVT, roundingKg = 0.5 }) {
  /** @type {Notice[]} */
  const notices = [];
  const proto = exercise.protocol || {};

  if (exercise.bodyweight && !(bodyMassKg > 0)) {
    return { ok: false, notices: [{ level: 'error', code: 'BODY_MASS_REQUIRED', message: 'Introduce el peso corporal del día.' }] };
  }
  const offset = exercise.bodyweight ? bodyMassKg : 0;
  const pts = points.map((p) => ({ x: p.loadKg + offset, y: p.velocity }));

  if (pts.length < 2) {
    return { ok: false, notices: [{ level: 'error', code: 'NOT_ENOUGH_LOADS', message: 'Se necesitan al menos 2 cargas distintas.' }] };
  }
  const reg = linearRegression(pts);
  if (!reg) return { ok: false, notices: [{ level: 'error', code: 'SAME_LOADS', message: 'Todas las cargas son iguales.' }] };
  if (reg.b >= 0) {
    return { ok: false, notices: [{ level: 'error', code: 'NON_NEGATIVE_SLOPE', message: 'La velocidad no baja al subir la carga: revisa los datos.' }] };
  }

  const mvt = resolveMVT(exercise, velocityType, personalMVT, notices);
  const oneRMSystem = (mvt.value - reg.a) / reg.b;

  // --- avisos de calidad ---
  if (pts.length === 2) notices.push({ level: 'warning', code: 'TWO_POINT', message: 'Método de dos puntos: menor fiabilidad.' });
  if (pts.length >= 3 && reg.r2 < 0.9) notices.push({ level: 'warning', code: 'LOW_R2', message: `R² = ${reg.r2.toFixed(3)}: resultado poco fiable, repite el test.` });
  else if (pts.length >= 3 && reg.r2 < 0.95) notices.push({ level: 'info', code: 'MID_R2', message: `R² = ${reg.r2.toFixed(3)}: ajuste aceptable.` });

  const vs = pts.map((p) => p.y);
  const spread = Math.max(...vs) - Math.min(...vs);
  if (proto.minVelocitySpread && spread < proto.minVelocitySpread) {
    notices.push({ level: 'warning', code: 'LOW_SPREAD', message: `Diferencia de velocidad ${spread.toFixed(2)} m/s < ${proto.minVelocitySpread}: usa cargas más separadas.` });
  }
  const heaviest = Math.max(...pts.map((p) => p.x));
  if (heaviest / oneRMSystem < 0.7) {
    notices.push({ level: 'warning', code: 'LONG_EXTRAPOLATION', message: `La carga más pesada es solo ~${Math.round((heaviest / oneRMSystem) * 100)} % del 1RM estimado: añade una carga más pesada.` });
  }
  if (proto.validVelocityRange) {
    const [lo, hi] = proto.validVelocityRange;
    if (vs.some((v) => v < lo || v > hi)) notices.push({ level: 'warning', code: 'VELOCITY_OUT_OF_RANGE', message: `Hay velocidades fuera de ${lo}–${hi} m/s: posible error de medición.` });
  }

  const rangeKg = reg.see != null ? reg.see / Math.abs(reg.b) : null;

  const result = {
    ok: true,
    method: pts.length === 2 ? 'two-point' : 'multi-point',
    mvtUsed: mvt.value,
    mvtOrigin: mvt.origin,
    velocityType,
    profile: {
      a: r3(reg.a), b: Number(reg.b.toFixed(5)),
      r2: r3(reg.r2), see: reg.see != null ? r3(reg.see) : null, n: reg.n,
      v0: r3(reg.a),                      // velocidad teórica a carga 0
      L0: round(-reg.a / reg.b, 0.1),    // carga teórica a velocidad 0 (sistema)
    },
    oneRM: round(oneRMSystem - offset, roundingKg),
    oneRMRangeKg: rangeKg != null ? round(rangeKg, 0.5) : null,
    notices,
  };

  if (exercise.bodyweight) {
    result.oneRMSystem = round(oneRMSystem, roundingKg);
    result.bodyMassKg = bodyMassKg;
    result.percentBodyMass = Math.round((oneRMSystem / bodyMassKg) * 100);
    if (result.oneRM < 0) {
      notices.push({ level: 'warning', code: 'BELOW_BODYWEIGHT', message: 'El 1RM estimado es menor que el peso corporal: aún no se puede hacer una dominada estricta con lastre.' });
    }
  }

  result.trainingTable = trainingTable(reg, oneRMSystem, offset, roundingKg);
  return result;
}

/** Tabla de entrenamiento: carga y velocidad objetivo por %1RM. */
export function trainingTable(reg, oneRMSystem, offset = 0, roundingKg = 0.5, pcts = [50, 60, 70, 75, 80, 85, 90, 95]) {
  return pcts.map((pct) => {
    const sysLoad = (pct / 100) * oneRMSystem;
    return { pct, loadKg: round(sysLoad - offset, roundingKg), targetVelocity: r3(reg.a + reg.b * sysLoad) };
  });
}

/**
 * MÉTODO B — estimación rápida con UNA carga y la ecuación general.
 */
export function estimate1RMFromSingleLoad({ exercise, loadKg, velocity, velocityType, roundingKg = 0.5 }) {
  const eq = exercise.generalEquation;
  const notices = [];
  if (!eq) return { ok: false, notices: [{ level: 'error', code: 'NO_GENERAL_EQUATION', message: `${exercise.name} no tiene ecuación general: usa el test completo.` }] };
  if (eq.velocityType !== velocityType) {
    notices.push({ level: 'warning', code: 'EQ_TYPE_MISMATCH', message: `La ecuación usa ${eq.velocityType} y el dispositivo mide ${velocityType}; el error aumenta con cargas ligeras.` });
  }
  if (!eq.verified) notices.push({ level: 'info', code: 'EQ_UNVERIFIED', message: 'Coeficientes de la ecuación general pendientes de verificar.' });
  const pct = eq.c2 * velocity ** 2 + eq.c1 * velocity + eq.c0;
  if (!(pct > 0) || pct > 105) return { ok: false, notices: [{ level: 'error', code: 'PCT_OUT_OF_RANGE', message: 'Velocidad fuera del rango de la ecuación.' }] };
  if (velocity > 1.0) notices.push({ level: 'warning', code: 'LIGHT_LOAD', message: 'Carga muy ligera: la estimación rápida pierde precisión. Usa una carga más pesada.' });
  notices.push({ level: 'info', code: 'QUICK_ESTIMATE', message: 'Estimación rápida (±5–10 %). Para más precisión haz el test completo.' });
  return { ok: true, method: 'general-equation', percent1RM: Math.round(pct * 10) / 10, oneRM: round(loadKg / (pct / 100), roundingKg), notices };
}

/** Sugerencia de la siguiente carga del test (≥2 cargas hechas). */
export function suggestNextLoad({ exercise, points, bodyMassKg, plateStepKg = 2.5 }) {
  const proto = exercise.protocol;
  const last = points[points.length - 1];
  if (last && last.velocity <= proto.stopVelocity) return { done: true, message: 'Velocidad de parada alcanzada: test terminado.' };
  const offset = exercise.bodyweight ? bodyMassKg || 0 : 0;
  if (points.length < 2) {
    const inc = proto.suggestedIncrementKg[0];
    return { done: false, nextLoadKg: last ? last.loadKg + inc : null };
  }
  const reg = linearRegression(points.map((p) => ({ x: p.loadKg + offset, y: p.velocity })));
  if (!reg || reg.b >= 0) return { done: false, nextLoadKg: last.loadKg + proto.suggestedIncrementKg[0] };
  const loadAtStop = (proto.stopVelocity - reg.a) / reg.b - offset;
  // Avanzar como mucho hasta la carga de parada, en saltos de la tabla de incrementos según la velocidad actual.
  const inc = last.velocity > proto.fastThreshold ? proto.suggestedIncrementKg[0]
    : last.velocity > proto.heavyThreshold ? (proto.suggestedIncrementKg[1] ?? proto.suggestedIncrementKg[0])
    : (proto.suggestedIncrementKg[2] ?? proto.suggestedIncrementKg.at(-1));
  const next = Math.min(last.loadKg + inc, Math.max(loadAtStop, last.loadKg + plateStepKg));
  return { done: false, nextLoadKg: round(next, plateStepKg), predictedStopLoadKg: round(loadAtStop, plateStepKg) };
}

/** Reps recomendadas para la siguiente carga según la última velocidad. */
export function recommendedReps(exercise, lastVelocity) {
  const p = exercise.protocol;
  if (lastVelocity == null || lastVelocity > p.fastThreshold) return 3;
  if (lastVelocity > p.heavyThreshold) return 2;
  return 1;
}
