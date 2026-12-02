/**
 * Carga de pacientes de demostración para mostrar el aprendizaje automático (Jefatura › Tablero › Predicción con ML).
 * Agrega la mañana de hoy hasta la hora actual (algunos pacientes siguen esperando: el modelo estima su espera) y una
 * parte de los últimos días (el modelo se vuelve a entrenar con más datos). Solo en el modo visita, una vez al día.
 *
 * Usa el mismo generador de la historia de demostración (lib/seedHistory.js), con las reglas del sistema: triaje con
 * los umbrales, citas en cupos libres del horario, pago en Caja y destino según la gravedad.
 */
import { ACTIVE_STATES, SERIE_BOLETA } from './constants.js';
import { preferenteDe } from './clinical.js';
import { isoDay, startOfDay } from './format.js';
import { lastComprobante, lastRecipe, uid } from './ids.js';
import { ahoraReal } from './reloj.js';
import { generateHistory, rng } from './seedHistory.js';

/** Días hacia atrás que reciben pacientes nuevos. */
export const DIAS_ATRAS = 10;
/** Parte de un día normal que se agrega en cada día pasado (hoy se agrega completo hasta la hora actual). */
export const PROPORCION_PASADO = 0.35;
const CLAVE = 'sgc-carga-ml';

const numero = (re, v) => +(re.exec(v || '')?.[1] ?? 0);

/** Última carga en este navegador: { dia, lote, total, hoy, antes } o null. */
export function ultimaCargaML() {
  try {
    return JSON.parse(localStorage.getItem(CLAVE)) || null;
  } catch {
    return null;
  }
}

/** ¿Ya se cargó hoy en este navegador? El día es el del reloj real (la simulación en vivo mueve el reloj). */
export const cargaMLHecha = (ultima = ultimaCargaML(), hoy = isoDay(ahoraReal())) => ultima?.dia === hoy;

export function marcarCargaML(info) {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(info));
  } catch {
    /* sin almacenamiento: el límite diario no se puede recordar */
  }
}

/**
 * Acción de dominio (como las de store/actions.js): devuelve los cambios para guardar.
 * `lote` numera las cargas (1, 2, 3…): los turnos de días pasados usan un bloque de códigos propio de cada carga
 * (TR-501, TR-601…), para no repetir los códigos que ya tenían esos días.
 */
export function cargarPacientesML(db, ctx, { lote = 1 } = {}) {
  const now = ctx.now;
  const hoy = startOfDay(now);
  const semilla = Number(isoDay(now).replaceAll('-', '')) + lote;
  const maxHc = Math.max(0, ...db.patients.map((p) => numero(/^HC-(\d+)$/, p.hc)));
  // La agenda de hoy ya tiene cupos ocupados: las citas nuevas buscan los libres
  const ocupados = db.turns.filter((t) => t.t0 >= hoy || ACTIVE_STATES.includes(t.state));
  const h = generateHistory({ now, days: DIAS_ATRAS, todayUntil: now, seed: semilla, firstHc: maxHc + 1, ocupados });

  // Hoy, todo lo que llegó hasta ahora; los días pasados, una parte y solo turnos ya cerrados
  const r = rng(semilla + 1);
  const elegidos = h.turns.filter((t) => (t.t0 >= hoy ? true : !ACTIVE_STATES.includes(t.state) && r.chance(PROPORCION_PASADO)));

  // Pacientes nuevos: DNI de la serie 72… y su propia historia clínica, sin chocar con los que ya existen
  const usados = new Set(db.patients.map((p) => p.dni));
  let dni = Math.max(72000000, ...[...usados].filter((d) => /^72\d{6}$/.test(d)).map(Number));
  let hc = maxHc;
  const conTurno = new Set(elegidos.map((t) => t.dni));
  const nuevoDni = new Map();
  const patients = h.patients.filter((p) => conTurno.has(p.dni)).map((p) => {
    do dni += 1; while (usados.has(String(dni)));
    nuevoDni.set(p.dni, String(dni));
    return { ...p, dni: String(dni), hc: `HC-${String(++hc).padStart(6, '0')}` };
  });
  const porDni = new Map(patients.map((p) => [p.dni, p]));

  // Códigos: hoy siguen al último turno abierto o de hoy; cada día pasado usa el bloque de esta carga
  let hoyN = Math.max(0, ...db.turns.filter((t) => t.t0 >= hoy || ACTIVE_STATES.includes(t.state)).map((t) => numero(/^TR-(\d+)$/, t.id)));
  const bloque = 400 + lote * 100;
  const porDia = new Map();
  const turns = elegidos
    .map((t) => ({ ...t, dni: nuevoDni.get(t.dni) }))
    .sort((a, b) => a.t0 - b.t0)
    .map((t) => {
      let n;
      if (t.t0 >= hoy) n = ++hoyN;
      else {
        const d = startOfDay(t.t0);
        n = (porDia.get(d) ?? bloque) + 1;
        porDia.set(d, n);
      }
      const pref = preferenteDe(porDni.get(t.dni), null, t.t0);
      return { ...t, id: `TR-${String(n).padStart(3, '0')}`, ...(pref && { pref }) };
    });

  // Boletas y recetas: correlativas después de las que ya existen
  let boleta = Math.max(db.meta?.compMax ?? 0, lastComprobante(db.turns));
  turns.filter((t) => t.pago && t.pago.metodo !== 'SIS').sort((a, b) => a.pago.t - b.pago.t).forEach((t) => {
    t.pago = { ...t.pago, comp: `${SERIE_BOLETA}-${String(++boleta).padStart(6, '0')}` };
  });
  const receta = new Map();
  turns.filter((t) => t.consult).sort((a, b) => a.consult.t - b.consult.t).forEach((t) => {
    const y = new Date(t.consult.t).getFullYear();
    const n = (receta.get(y) ?? Math.max(y === new Date(now).getFullYear() ? db.meta?.recMax ?? 0 : 0, lastRecipe(db.turns, y))) + 1;
    receta.set(y, n);
    t.consult = { ...t.consult, rec: `REC-${y}-${String(n).padStart(6, '0')}` };
  });

  const deHoy = turns.filter((t) => t.t0 >= hoy);
  const result = {
    total: turns.length,
    hoy: deHoy.length,
    antes: turns.length - deHoy.length,
    esperando: deHoy.filter((t) => ACTIVE_STATES.includes(t.state)).length,
    pacientes: patients.length,
  };
  const detalle = `${result.total} turnos de demostración para el ML: ${result.hoy} de hoy (${result.esperando} en espera) y ${result.antes} de los últimos ${DIAS_ATRAS} días`;
  return {
    changes: { patients, turns, audit: [{ id: uid(), t: now, u: ctx.user?.u ?? '-', a: 'CARGA_ML', d: detalle, ip: ctx.ip ?? '' }] },
    toast: ['ok', `${result.hoy
      ? `Se cargaron ${result.total} turnos: ${result.hoy} de hoy (${result.esperando} siguen esperando) y ${result.antes} de los últimos ${DIAS_ATRAS} días.`
      : `Se cargaron ${result.antes} turnos de los últimos ${DIAS_ATRAS} días. Hoy el centro todavía no atiende, así que no hay pacientes de hoy.`} Véalos en Jefatura › Tablero › Predicción con ML.`],
    result,
  };
}
