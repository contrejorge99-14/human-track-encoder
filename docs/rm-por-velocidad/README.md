# Estimación del 1RM por velocidad de ejecución — Especificación para implementar

> **Para Claude (u otro desarrollador):** este paquete describe cómo añadir a una app de entrenamiento
> un **test de estimación del 1RM basado en la velocidad** de la barra/cuerpo. Lee este archivo entero,
> luego `exercises.json` (datos por ejercicio) y `rmVelocity.js` (implementación de referencia, probada).
> Adapta el código al stack de la app (TS/React, Swift, Kotlin, Python…) **sin cambiar las fórmulas**.

Contenido del paquete:

| Archivo | Para qué |
|---|---|
| `README.md` | Esta especificación: teoría, fórmulas, protocolo del test, UX, validaciones. |
| `exercises.json` | Datos por ejercicio: velocidad en el 1RM (MVT), ecuaciones generales, protocolo, fuentes. |
| `rmVelocity.js` | Implementación de referencia en JavaScript puro (sin dependencias). |
| `ejemplo.js` | Ejemplos ejecutables (`node ejemplo.js`) con salida esperada, sirven como tests. |
| `package.json` | Solo marca la carpeta como módulo ES para poder ejecutar los ejemplos. |

---

## 1. Idea en una frase

Cuanto más pesada es la carga, más lenta se mueve. Esa relación **carga–velocidad es casi lineal y muy estable**
en cada persona y ejercicio. Si medimos la velocidad con 3–5 cargas submáximas, trazamos la recta y la prolongamos
hasta la **velocidad a la que se mueve el 1RM** (la *MVT*, *minimal velocity threshold*), obtenemos el 1RM
sin tener que levantarlo.

---

## 2. Conceptos

| Término | Significado |
|---|---|
| **MV** (*mean velocity*) | Velocidad media de toda la fase concéntrica (m/s). La dan casi todos los encoders/apps. |
| **MPV** (*mean propulsive velocity*) | Velocidad media solo de la fase propulsiva (excluye la parte final en que la barra desacelera más que la gravedad). Usada por el grupo de González-Badillo. Con cargas altas (>~75 %1RM) MV ≈ MPV. |
| **PV** (*peak velocity*) | Velocidad pico. **No usar** para estimar el 1RM (más ruidosa). |
| **MVT / V1RM** | Velocidad con la que se mueve el 1RM. Es propia del ejercicio (≈ 0,16–0,32 m/s según ejercicio). |
| **Perfil carga‑velocidad (L‑V)** | Regresión lineal `v = a + b·carga` de las cargas del test (b < 0). |

**Regla de oro:** la MVT usada debe estar en el **mismo tipo de velocidad** (MV o MPV) que mide el dispositivo.
`exercises.json` indica para cada valor si es MV o MPV.

---

## 3. Métodos de cálculo (implementar los tres)

### Método A — Perfil individual carga‑velocidad (PRINCIPAL, recomendado)

Datos: `n ≥ 2` pares `(carga_kg, velocidad_m/s)` — idealmente 4–6 — del mismo día.
Por cada carga se toma **la mejor (más rápida) repetición**.

1. Regresión lineal por mínimos cuadrados con la carga como X y la velocidad como Y:

```
v = a + b · L

b = Σ (Lᵢ − L̄)(vᵢ − v̄) / Σ (Lᵢ − L̄)²        (pendiente, debe ser < 0)
a = v̄ − b · L̄                                 (intercepto, velocidad teórica a carga 0)
```

2. Despejar la carga que corresponde a la MVT:

```
1RM_estimado = (MVT − a) / b
```

3. Calidad del ajuste:

```
R² = 1 − Σ (vᵢ − v̂ᵢ)² / Σ (vᵢ − v̄)²
SEE = sqrt( Σ (vᵢ − v̂ᵢ)² / (n − 2) )           (solo si n ≥ 3)
L0  = −a / b    (carga teórica a velocidad 0 — útil como dato de perfil)
v0  = a         (velocidad teórica a carga 0)
```

Con **n = 2** es el "método de dos puntos" (carga ligera ≈ 40–50 %1RM y pesada ≈ 80–90 %1RM): válido y rápido,
pero sin R² útil; mostrar aviso de menor fiabilidad.

### Método B — Ecuación general a partir de UNA carga (rápido, menos preciso)

Si el usuario solo hace una carga, se estima el `%1RM` que representa esa velocidad con una ecuación poblacional
y se despeja:

```
%1RM = c2·v² + c1·v + c0          (coeficientes en exercises.json → generalEquation)
1RM_estimado = carga / (%1RM / 100)
```

Solo disponible en ejercicios donde `generalEquation` no es `null`. Error típico ±5–10 %. Usar velocidades del
rango válido (`validVelocityRange`); con cargas muy ligeras (>1,0 m/s) el error crece mucho.
Mostrar siempre como "estimación rápida".

### Método C — MVT individual (mejora del método A)

Si el usuario ha hecho alguna vez un 1RM real midiendo la velocidad, guardar esa velocidad como su **MVT personal**
por ejercicio y usarla en lugar de la MVT general. Reduce el sesgo de forma notable. Si no existe, usar la de
`exercises.json`.

---

## 4. Casos especiales

### Dominadas / pull‑ups (ejercicio con peso corporal)

La carga que se mueve es **masa del sistema = peso corporal + lastre** (lastre puede ser negativo si se usa
asistencia, pero por defecto el test empieza con el peso corporal solo).

```
L_sistema = peso_corporal + lastre
1RM_sistema = (MVT − a) / b                    (regresión usando L_sistema)
1RM_lastre  = 1RM_sistema − peso_corporal       ← lo que se muestra al usuario como "1RM (lastre)"
```

- Pedir el **peso corporal del día** antes del test (obligatorio).
- Escalones típicos: PC, PC+10, PC+20, PC+30 kg…
- Si `1RM_lastre < 0` → el usuario aún no puede hacer 1 dominada estricta: mostrar mensaje en vez de número.
- Mostrar también `%PC = 1RM_sistema / peso_corporal × 100`.

### Hip thrust y peso muerto

Funcionan igual que A, pero la MVT es más alta/variable que en press banca; el perfil individual es mucho mejor
que las ecuaciones generales (Benavides‑Ubric 2020). Por eso `generalEquation` es `null` → solo método A/C.

### Sentadilla

Indicar en la UI la profundidad estándar (completa / paralela): la MVT publicada es para sentadilla completa.
Cambiar de profundidad entre tests invalida la comparación.

---

## 5. Protocolo del test (lo que la app guía paso a paso)

Valores concretos por ejercicio en `exercises.json → protocol`.

1. **Calentamiento general** 5–10 min + 1–2 series ligeras del ejercicio.
2. **Carga inicial** ≈ 30–50 %1RM estimado (o `protocol.startLoadHint`).
3. **Escalones** de carga crecientes (`protocol.suggestedIncrementKg`), todas las reps **a máxima velocidad intencional**,
   técnica idéntica, sin rebotes (pausa breve en el pecho en banca).
4. **Repeticiones por carga:** 3 reps si `v > fastThreshold`, 2 reps en zona media, 1 rep cuando `v < heavyThreshold`.
   Guardar la mejor rep (velocidad más alta).
5. **Descansos:** 2 min en cargas ligeras, 3–5 min en las pesadas.
6. **Parar** cuando la mejor velocidad de una carga ≤ `protocol.stopVelocity` (≈ 80–90 %1RM). No hace falta
   acercarse más al fallo. Mínimo 3 cargas, ideal 4–6, con al menos `protocol.minVelocitySpread` m/s de diferencia
   entre la carga más rápida y la más lenta.
7. Calcular y mostrar resultados.

**Sugerencia automática de la siguiente carga (opcional pero útil):** tras ≥ 2 cargas, con la regresión parcial
estimar qué carga daría `v ≈ stopVelocity` y proponer un escalón intermedio redondeado al disco disponible
(p. ej. múltiplos de 2,5 kg).

---

## 6. Validaciones y avisos (obligatorio implementarlas)

| Comprobación | Acción |
|---|---|
| `n < 2` | No calcular. |
| `n = 2` | Calcular con aviso "método de dos puntos, menor fiabilidad". |
| Pendiente `b ≥ 0` | Error: "la velocidad no baja con la carga; revisa los datos". |
| `R² < 0.90` (n ≥ 3) | Aviso fuerte: resultado poco fiable, repetir test. `0.90–0.95`: aviso leve. |
| Diferencia de velocidad (máx − mín) < `minVelocitySpread` | Aviso: cargas demasiado parecidas. |
| Carga más pesada < 70 %1RM estimado (extrapolación larga) | Aviso: añadir una carga más pesada. |
| Alguna velocidad fuera de `validVelocityRange` | Aviso: posible error de medición. |
| Tipo de velocidad (MV/MPV) del dispositivo ≠ tipo de la MVT | Usar el valor de MVT correspondiente al tipo medido; si no existe, aviso. |

Mostrar siempre el 1RM **redondeado a 0,5 kg** y un **rango orientativo** (`±` 1 SEE convertido a kg:
`SEE / |b|`) cuando n ≥ 3.

---

## 7. Qué mostrar al usuario (resultado)

- 1RM estimado (kg) — y en dominadas: 1RM de lastre + 1RM del sistema + %PC.
- Calidad: R², nº de cargas, método usado, avisos.
- Gráfica: puntos (carga, velocidad), recta de regresión, línea horizontal en la MVT y punto del 1RM estimado.
- **Tabla de cargas de entrenamiento** derivada del perfil: para 50, 60, 70, 75, 80, 85, 90 %1RM →
  carga en kg y **velocidad objetivo** `v = a + b · (pct · 1RM)`. Esto permite entrenar por velocidad.
- Histórico por ejercicio (fecha, 1RM, R², v0, L0) para ver progreso.

---

## 8. Modelo de datos sugerido

```ts
type VelocityType = 'MV' | 'MPV';

interface VelocityTest {
  id: string;
  date: string;               // ISO
  exerciseId: string;         // clave de exercises.json
  velocityType: VelocityType; // lo que mide el dispositivo
  bodyMassKg?: number;        // obligatorio si exercise.bodyweight === true
  device?: string;            // encoder, app de vídeo, etc.
  sets: { loadKg: number; reps: { velocity: number }[] }[];  // loadKg = lastre en ejercicios de peso corporal
  result?: EstimateResult;    // lo que devuelve estimate1RM()
}

interface UserExerciseSettings {
  exerciseId: string;
  personalMVT?: { value: number; velocityType: VelocityType; date: string };
}
```

---

## 9. Integración recomendada

1. Copiar `exercises.json` como recurso/config de la app (no hardcodear valores en la UI).
2. Portar `rmVelocity.js` al lenguaje de la app y portar `ejemplo.js` como tests unitarios
   (los resultados esperados están en los comentarios).
3. Añadir en la pantalla del ejercicio una opción **"Test de 1RM por velocidad"** con dos modos:
   - *Test completo* (perfil L‑V, método A/C) — el principal.
   - *Estimación rápida* (una carga, método B) — solo si el ejercicio tiene `generalEquation`.
4. Entrada de velocidades: manual (el usuario teclea lo que marca su encoder/app) y, si la app ya integra un
   sensor, automática.
5. Guardar cada test en el histórico y permitir fijar una **MVT personal** cuando el usuario haga un 1RM real.

---

## 10. Limitaciones (mostrar en una pantalla de "info")

- Requiere medir la velocidad con un dispositivo válido (encoder lineal o app de vídeo validada). Algunos
  acelerómetros de muñeca/barra son poco precisos en peso muerto (Chéry & Ruf 2019).
- Las ecuaciones generales y MVT proceden sobre todo de **hombres entrenados**; en mujeres y principiantes la MVT
  puede diferir (en peso muerto el perfil parece específico del sexo — Nieto‑Acevedo 2023). Por eso el perfil
  individual y la MVT personal son preferibles.
- Fatiga, técnica y "intención de máxima velocidad" afectan a la medición: el test debe hacerse descansado.
- Error típico del método A en población entrenada: ~3–7 % del 1RM real.

---

## 11. Referencias

1. González‑Badillo JJ, Sánchez‑Medina L. *Movement velocity as a measure of loading intensity in resistance training.* Int J Sports Med. 2010;31(5):347‑52. https://doi.org/10.1055/s-0030-1248333 — press banca, V1RM 0,16 ± 0,04 m/s (MPV), R² = 0,98.
2. Sánchez‑Medina L, Pallarés JG, Pérez CE, Morán‑Navarro R, González‑Badillo JJ. *Estimation of relative load from bar velocity in the full back squat exercise.* Sports Med Int Open. 2017;1(2):E80‑E88. https://doi.org/10.1055/s-0043-102933 — sentadilla completa.
3. Sánchez‑Moreno M, et al. *Movement velocity as indicator of relative intensity and level of effort attained during the set in pull‑up exercise.* IJSPP. 2017;12(10):1378‑84. https://doi.org/10.1123/ijspp.2016-0791 — dominadas, V1RM 0,20 ± 0,05 m/s (MPV), r = −0,96.
4. Morán‑Navarro R, et al. *Load‑velocity relationship of the deadlift exercise.* Eur J Sport Sci. 2021;21(5):678‑84. https://doi.org/10.1080/17461391.2020.1785017 — peso muerto, V1RM 0,24 ± 0,03 m/s (MV).
5. Benavides‑Ubric A, et al. *Analysis of the load‑velocity relationship in deadlift exercise.* J Sports Sci Med. 2020;19(3):452‑9. (PMID 32874097) — perfiles individuales > ecuaciones generales.
6. de Hoyo M, et al. *Predicting loading intensity measuring velocity in barbell hip thrust exercise.* JSCR. 2021;35(8):2075‑81. https://doi.org/10.1519/JSC.0000000000003159 — hip thrust, 1RM a 0,25 ± 0,03 m/s, SEE ≈ 7 %1RM.
7. Nieto‑Acevedo R, et al. *Should we use the men load‑velocity profile for women in deadlift and hip thrust?* IJERPH. 2023;20(6):4888. https://doi.org/10.3390/ijerph20064888
8. Balsalobre‑Fernández C, et al. *RIR and RPE increase the prediction capabilities of the load‑velocity relationship.* JSCR. 2021;35(3):724‑30. https://doi.org/10.1519/JSC.0000000000002818
9. Díez‑Fernández DM, et al. *Estimating the 1RM on the leg‑press exercise…* PeerJ. 2023;11:e16175. https://doi.org/10.7717/peerj.16175 — método de dos puntos y MVT general (MV 0,24 m/s en prensa).
10. Chéry C, Ruf L. *Reliability of the load‑velocity relationship and validity of the PUSH to measure velocity in the deadlift.* JSCR. 2019;33(9):2370‑80. https://doi.org/10.1519/JSC.0000000000002663
11. Naclerio F, Larumbe‑Zabala E. *Technical note on using the movement velocity to estimate the relative load…* Sports Med Int Open. 2018;2(1):E16. https://doi.org/10.1055/s-0043-118710 — crítica metodológica a las ecuaciones generales (otra razón para priorizar el perfil individual).

> Los valores marcados en `exercises.json` con `"verified": false` son valores de consenso habituales en la
> práctica de VBT que no se han contrastado con el artículo original en este paquete: revisarlos antes de
> publicar la app o tratarlos como valores por defecto editables.
