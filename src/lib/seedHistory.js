/**
 * Historia de demostración: semanas de atención de un centro de salud de primer nivel, generada de
 * forma determinista (misma semilla → mismos datos). Solo usa datos ficticios.
 *
 * Reglas que siguen los datos, para que el tablero cuente algo creíble:
 * - Lunes a sábado (el sábado solo por la mañana); la demanda se concentra entre 7 y 10 h.
 * - La prioridad NO se inventa: se calcula con evalTriage sobre los signos generados, igual que en triaje.
 * - Ruta completa: el no asegurado paga en Caja antes del triaje (con SIS no paga); después del triaje
 *   recibe una cita con las mismas reglas que usa Admisión (agenda.js): el primer cupo libre de la
 *   especialidad según el horario de cada médico. Si la especialidad no atiende ese día, la cita es otro día.
 * - La espera de consulta se cuenta desde la hora de la cita y mejora semana a semana.
 * - La receta respeta las alergias registradas del paciente.
 */
import { allergyConflicts, evalTriage } from './clinical.js';
import { CANCEL, CIE, DAY, MIN, TH_DEFAULT, TARIFA_CONSULTA, SIS_EXONERADO, TRIAGE_STATION, ACTIVE_STATES } from './constants.js';
import { startOfDay } from './format.js';
import { especialidadSugerida, sameDay, sugerirCita } from './agenda.js';

/** Personal de la demostración. Las cuentas de Supabase se crean con los mismos datos en schema.sql. */
export const DEMO_USERS = [
  { u: 'a.admision', n: 'Carla Vidal (demo)', role: 'adm', col: '', on: true },
  { u: 'c.caja', n: 'Rocío Tello (demo)', role: 'caj', col: '', on: true },
  { u: 'e.triaje', n: 'Pedro Luna (demo)', role: 'enf', col: 'CEP-00000', on: true },
  { u: 'm.consulta', n: 'Dra. Elena Ríos (demo)', role: 'med', col: 'CMP-00000', on: true, esp: 'MG' },
  { u: 'm.consulta2', n: 'Dr. Luis Paz (demo)', role: 'med', col: 'CMP-00001', on: true, esp: 'MG' },
  { u: 'm.pediatria', n: 'Dra. Sofía Mora (demo)', role: 'med', col: 'CMP-00002', on: true, esp: 'PED' },
  { u: 'm.cardio', n: 'Dr. Raúl Vega (demo)', role: 'med', col: 'CMP-00003', on: true, esp: 'CAR' },
  { u: 'm.general3', n: 'Dra. Patricia Núñez (demo)', role: 'med', col: 'CMP-00004', on: true, esp: 'MG' },
  { u: 'm.pediatria2', n: 'Dr. Andrés Salas (demo)', role: 'med', col: 'CMP-00005', on: true, esp: 'PED' },
  { u: 'a.admision2', n: 'Jorge Huamán (demo)', role: 'adm', col: '', on: true },
  { u: 'c.caja2', n: 'Lucía Paredes (demo)', role: 'caj', col: '', on: true },
  { u: 'e.triaje2', n: 'Ana Quispe (demo)', role: 'enf', col: 'CEP-00002', on: true },
  { u: 'm.gineco', n: 'Dra. Carmen Salazar (demo)', role: 'med', col: 'CMP-00006', on: true, esp: 'GIN' },
  { u: 'm.general4', n: 'Dr. Hugo Medina (demo)', role: 'med', col: 'CMP-00007', on: true, esp: 'MG' },
  { u: 'a.admision3', n: 'Elsa Chávez (demo)', role: 'adm', col: '', on: true },
  { u: 'c.caja3', n: 'Martín Rojas (demo)', role: 'caj', col: '', on: true },
  { u: 'e.triaje3', n: 'Luis Vargas (demo)', role: 'enf', col: 'CEP-00003', on: true },
  { u: 'j.calidad', n: 'Silvia Torres (demo)', role: 'jef', col: '', on: true },
  { u: 'j.jefatura', n: 'Marco Soto (demo)', role: 'jef', col: '', on: true },
  // Resto de la cartera de primer nivel: medicina familiar e interna, materno-infantil, salud bucal, mental y nutrición
  { u: 'm.familiar', n: 'Dr. Ernesto Llanos (demo)', role: 'med', col: 'CMP-00013', on: true, esp: 'MF' },
  { u: 'm.interna', n: 'Dra. Liliana Pacheco (demo)', role: 'med', col: 'CMP-00014', on: true, esp: 'MI' },
  { u: 'm.obstetra', n: 'Obst. Milagros Cárdenas (demo)', role: 'med', col: 'COP-00001', on: true, esp: 'OBS' },
  { u: 'm.cred', n: 'Lic. Enf. Judith Arce (demo)', role: 'med', col: 'CEP-00006', on: true, esp: 'CRED' },
  { u: 'm.odonto', n: 'C.D. Renato Valdivia (demo)', role: 'med', col: 'COP-10001', on: true, esp: 'ODO' },
  { u: 'm.odonto2', n: 'C.D. Andrea Monzón (demo)', role: 'med', col: 'COP-10002', on: true, esp: 'ODO' },
  { u: 'm.psicologia', n: 'Ps. Diana Ugaz (demo)', role: 'med', col: 'CPsP-00001', on: true, esp: 'PSI' },
  { u: 'm.nutricion', n: 'Lic. Nut. Pablo Herrera (demo)', role: 'med', col: 'CNP-00001', on: true, esp: 'NUT' },
  { u: 'e.turno2', n: 'Iris Campos (demo)', role: 'enf', col: 'CEP-00001', on: false },
  // Autor de las citas que el paciente reserva por la web (no inicia sesión)
  { u: 'a.citasweb', n: 'Citas por web (sistema)', role: 'adm', col: '', on: false },
];

const bloque = (med, dows, ini, fin, area) => dows.map((dow) => ({ id: `hor-${med}-${dow}`, med, dow, ini, fin, area, on: true }));

/**
 * Horario semanal de la demostración (el mismo que inserta schema.sql): Medicina General de mañana (dos
 * médicos) y de tarde, Pediatría lunes, miércoles y viernes (mañana y tarde), Cardiología solo martes y jueves,
 * Ginecología y Obstetricia lunes, miércoles y viernes por la mañana, y en los consultorios 5 a 8 el resto de la
 * cartera: Medicina Familiar (mañana) e Interna (tarde), Obstetricia (mañana) y CRED (tarde), Odontología (mañana y
 * tarde), y Psicología (mañana) y Nutrición (tarde).
 */
export const DEMO_HORARIOS = [
  ...bloque('m.consulta', [1, 2, 3, 4, 5, 6], '07:00', '13:00', 'Consultorio 1'),
  ...bloque('m.consulta2', [1, 2, 3, 4, 5], '13:00', '19:00', 'Consultorio 1'),
  ...bloque('m.pediatria', [1, 3, 5], '08:00', '14:00', 'Consultorio 2'),
  ...bloque('m.cardio', [2, 4], '08:00', '13:00', 'Consultorio 2'),
  ...bloque('m.general3', [1, 2, 3, 4, 5], '07:00', '13:00', 'Consultorio 3'),
  ...bloque('m.pediatria2', [1, 3, 5], '14:00', '19:00', 'Consultorio 3'),
  ...bloque('m.gineco', [1, 3, 5], '08:00', '13:00', 'Consultorio 4'),
  ...bloque('m.general4', [2, 4], '13:00', '19:00', 'Consultorio 4'),
  ...bloque('m.general4', [6], '08:00', '13:00', 'Consultorio 4'),
  ...bloque('m.familiar', [1, 2, 3, 4, 5], '07:00', '13:00', 'Consultorio 5'),
  ...bloque('m.interna', [1, 2, 3, 4, 5], '13:00', '19:00', 'Consultorio 5'),
  ...bloque('m.obstetra', [1, 2, 3, 4, 5, 6], '07:00', '13:00', 'Consultorio 6'),
  ...bloque('m.cred', [1, 2, 3, 4, 5], '13:00', '18:00', 'Consultorio 6'),
  ...bloque('m.odonto', [1, 2, 3, 4, 5, 6], '07:00', '13:00', 'Consultorio 7'),
  ...bloque('m.odonto2', [1, 2, 3, 4, 5], '13:00', '19:00', 'Consultorio 7'),
  ...bloque('m.psicologia', [1, 2, 3, 4, 5], '08:00', '14:00', 'Consultorio 8'),
  ...bloque('m.nutricion', [1, 2, 3, 4, 5], '14:00', '19:00', 'Consultorio 8'),
];

/** Datos del médico tal como firma la atención. */
export const medico = (u) => {
  const x = DEMO_USERS.find((y) => y.u === u);
  return { u: x.u, n: x.n, col: x.col };
};
export const STAFF = ['a.admision', 'a.admision2', 'a.admision3', 'c.caja', 'c.caja2', 'c.caja3', 'e.triaje', 'e.triaje3', 'm.consulta', 'm.consulta2', 'm.general3'];

/**
 * Quién atiende cada paso: de mañana dos ventanillas de Admisión, dos cajas (el paciente va a la que esté libre) y
 * dos enfermeras; de tarde, el turno de tarde.
 */
const ventanilla = (t, a, b, tarde) => (new Date(t).getHours() >= 13 ? tarde : new Date(t).getMinutes() % 2 ? b : a);
const enfermeraDe = (t) => ventanilla(t, 'e.triaje', 'e.triaje3', 'e.triaje2');

/** Generador pseudoaleatorio reproducible (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    next,
    between: (lo, hi, dec = 0) => +(lo + next() * (hi - lo)).toFixed(dec),
    chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    weighted: (pairs) => {
      const total = pairs.reduce((s, [, w]) => s + w, 0);
      let x = next() * total;
      for (const [v, w] of pairs) if ((x -= w) < 0) return v;
      return pairs[pairs.length - 1][0];
    },
  };
  return r;
}

const NOMBRES_F = ['Rosa', 'María', 'Carmen', 'Julia', 'Elena', 'Sofía', 'Valeria', 'Camila', 'Milagros', 'Gladys', 'Norma', 'Flor',
  'Luz', 'Yolanda', 'Patricia', 'Karina', 'Daniela', 'Fiorella', 'Ximena', 'Mariela', 'Noemí', 'Isabel', 'Rocío', 'Maribel'];
const NOMBRES_M = ['José', 'Juan', 'Carlos', 'Jorge', 'Miguel', 'Víctor', 'César', 'Raúl', 'Santiago', 'Alonso', 'Renzo', 'Edwin',
  'Wilmer', 'Hugo', 'Walter', 'Fernando', 'Óscar', 'Iván', 'Joel', 'Gustavo', 'Rolando', 'Teodoro', 'Abel', 'Nilton'];
const APELLIDOS = ['Quispe', 'Mamani', 'Huamán', 'Flores', 'Rojas', 'Ramos', 'Torres', 'Chávez', 'Vargas', 'Castillo', 'Mendoza',
  'Espinoza', 'Gutiérrez', 'Condori', 'Sánchez', 'Díaz', 'Cruz', 'Salazar', 'Ccori', 'Paucar', 'Ticona', 'Villanueva', 'Huanca',
  'Palomino', 'Poma', 'Yupanqui', 'Soto', 'Medina', 'Aguilar', 'Nina'];

export const med = (n, dosis, frec, dias) => ({ n, dosis, frec, dias, cant: '' });
const PARACETAMOL = med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 3);

/**
 * Perfiles clínicos frecuentes en primer nivel: motivo, diagnósticos, examen, receta y cómo alteran
 * los signos. `ages` limita el perfil a ciertas edades, `sexo` a mujeres u hombres; `chronic` lo liga a un antecedente.
 * El motivo decide la especialidad de la cita (agenda.especialidadSugerida), igual que en el triaje real.
 */
const PROFILES = [
  { w: 26, motivo: ['Dolor de garganta y tos', 'Congestión nasal y malestar general', 'Tos y fiebre de 2 días'],
    dx: ['J00', 'J06.9', 'J10.1'], notas: 'Faringe congestiva, sin exudado. Murmullo vesicular conservado.',
    meds: [PARACETAMOL, med('Loratadina 10 mg', '1 tableta', 'cada 24 h', 5)], fever: 0.45, hyper: 0.04 },
  { w: 8, motivo: ['Tos persistente con flema'], dx: ['J20.9'], notas: 'Roncantes dispersos en ambos campos pulmonares.',
    meds: [med('Salbutamol inhalador', '2 puff', 'cada 6 h', 5), PARACETAMOL], fever: 0.2, resp: 0.4 },
  { w: 4, motivo: ['Fiebre alta y dificultad para respirar'], dx: ['J18.9'], notas: 'Crepitantes en base derecha. Se solicita radiografía de tórax.',
    meds: [med('Amoxicilina 500 mg', '1 cápsula', 'cada 8 h', 7), PARACETAMOL], fever: 0.8, severe: 0.7 },
  { w: 4, motivo: ['Crisis de asma', 'Silbido en el pecho y falta de aire'], dx: ['J45.9'], notas: 'Sibilancias espiratorias difusas.',
    meds: [med('Salbutamol inhalador', '2 puff', 'cada 4 h', 5)], resp: 0.8, spo2: 0.4 },
  { w: 8, motivo: ['Dolor abdominal y acidez'], dx: ['K29.7'], notas: 'Dolor a la palpación en epigastrio, sin signos de alarma.',
    meds: [med('Omeprazol 20 mg', '1 cápsula', 'cada 24 h', 14)], ages: [12, 99] },
  { w: 7, motivo: ['Diarrea y vómitos', 'Deposiciones líquidas desde ayer'], dx: ['A09'], notas: 'Mucosas semihúmedas, abdomen blando y depresible.',
    meds: [med('Suero de rehidratación oral', '1 sobre', 'según pérdidas', 2)], fever: 0.25 },
  { w: 5, motivo: ['Ardor al orinar'], dx: ['N39.0'], notas: 'Disuria de 2 días. Puño percusión lumbar negativa.',
    meds: [med('Nitrofurantoína 100 mg', '1 cápsula', 'cada 12 h', 5)], ages: [15, 99] },
  { w: 6, motivo: ['Dolor de cabeza intenso'], dx: ['R51'], notas: 'Examen neurológico sin alteraciones.',
    meds: [PARACETAMOL], ages: [10, 99], hta: 0.2 },
  { w: 6, motivo: ['Dolor lumbar'], dx: ['M54.5'], notas: 'Contractura paravertebral lumbar, Lasègue negativo.',
    meds: [med('Naproxeno 550 mg', '1 tableta', 'cada 12 h', 5)], ages: [18, 99] },
  { w: 3, motivo: ['Control de presión arterial'], dx: ['I10'], notas: 'Asintomático, adherente al tratamiento.',
    meds: [med('Enalapril 10 mg', '1 tableta', 'cada 12 h', 30)], chronic: 'Hipertensión arterial', hta: 0.9 },
  { w: 3, motivo: ['Control de glucosa'], dx: ['E11.9'], notas: 'Glucosa capilar elevada. Se refuerzan las indicaciones de dieta.',
    meds: [med('Metformina 850 mg', '1 tableta', 'cada 12 h', 30)], chronic: 'Diabetes mellitus tipo 2' },
  { w: 5, motivo: ['Fiebre sin causa aparente'], dx: ['R50.9', 'B34.9'], notas: 'Sin foco evidente al examen. Control en 48 horas.',
    meds: [PARACETAMOL], fever: 0.9, hyper: 0.12 },
  // Resto de la cartera de primer nivel
  { w: 3, motivo: ['Chequeo preventivo anual'], dx: ['Z00.0'], notas: 'Examen físico general sin alteraciones. Se solicitan análisis de rutina.',
    meds: [], ages: [18, 99] },
  { w: 2, motivo: ['Control de colesterol'], dx: ['E78.5'], notas: 'Perfil lipídico elevado. Dieta baja en grasas y actividad física.',
    meds: [med('Atorvastatina 20 mg', '1 tableta', 'cada 24 h', 30)], ages: [35, 99] },
  { w: 14, motivo: ['Control de crecimiento y desarrollo'], dx: ['Z00.1', 'D50.9'], notas: 'Peso y talla en curva adecuada. Desarrollo psicomotor acorde a la edad.',
    meds: [], ages: [0, 4] },
  { w: 10, motivo: ['Control prenatal'], dx: ['Z34.9'], notas: 'Gestación de evolución normal. Altura uterina acorde, latidos fetales presentes.',
    meds: [med('Ácido fólico 0.5 mg', '1 tableta', 'cada 24 h', 30), med('Sulfato ferroso 300 mg', '1 tableta', 'cada 24 h', 30)], ages: [18, 40], sexo: 'F' },
  { w: 6, motivo: ['Planificación familiar'], dx: ['Z30.0'], notas: 'Consejería en métodos anticonceptivos. Elige método de barrera y control en 3 meses.',
    meds: [], ages: [16, 48], sexo: 'F' },
  { w: 4, motivo: ['Flujo vaginal con picazón'], dx: ['N76.0'], notas: 'Flujo blanquecino grumoso. Vaginitis candidiásica probable.',
    meds: [med('Clotrimazol óvulo 100 mg', '1 óvulo', 'cada noche', 6)], ages: [16, 60], sexo: 'F' },
  { w: 4, motivo: ['Dolor de muela', 'Sangrado de encías al cepillarse'], dx: ['K02.9', 'K05.1'], notas: 'Caries en molar inferior y encías inflamadas. Se programa restauración e higiene oral.',
    meds: [med('Clorhexidina 0.12 % enjuague', '15 ml', 'cada 12 h', 7), PARACETAMOL], ages: [4, 99] },
  { w: 3, motivo: ['Ansiedad y problemas para dormir', 'Tristeza y desánimo persistente'], dx: ['F41.1', 'F32.9'],
    notas: 'Entrevista psicológica inicial. Se acuerdan sesiones de seguimiento y pautas de higiene del sueño.', meds: [], ages: [12, 99] },
  { w: 3, motivo: ['Control de peso y alimentación'], dx: ['E66.9'], notas: 'IMC elevado. Plan de alimentación y actividad física; control en 4 semanas.',
    meds: [], ages: [8, 99] },
];

/** Alternativas cuando la receta del perfil choca con una alergia registrada. */
const SAFE_SWAP = {
  'Amoxicilina 500 mg': med('Azitromicina 500 mg', '1 tableta', 'cada 24 h', 3),
  'Naproxeno 550 mg': PARACETAMOL,
};

const cie = (code) => CIE.find((c) => c[0] === code);

/** Llegadas por hora (7–15 h): la mayoría llega temprano para alcanzar turno. */
const HOUR_WEIGHTS = [[7, 16], [8, 20], [9, 17], [10, 13], [11, 10], [12, 7], [13, 6], [14, 6], [15, 5]];
const BASE_BY_DOW = [0, 24, 21, 20, 21, 23, 12]; // domingo cerrado

function vitalsFor(r, profile, patient, ageYears) {
  const child = ageYears < 12;
  const adult = ageYears >= 18;
  const v = {
    pa: `${r.between(adult ? 105 : 92, adult ? 132 : 115)}/${r.between(62, 84)}`,
    fc: r.between(child ? 80 : 62, child ? 104 : 92),
    fr: r.between(child ? 18 : 14, child ? 23 : 20),
    t: r.between(36.1, 37.3, 1),
    spo2: r.between(95, 99),
  };
  if (child) {
    v.talla = +(0.72 + ageYears * 0.058 + r.between(-0.04, 0.04, 2)).toFixed(2);
    v.peso = +(8 + ageYears * 2.7 + r.between(-2, 3, 1)).toFixed(1);
  } else {
    const f = patient.sexo === 'F';
    v.talla = r.between(f ? 1.47 : 1.57, f ? 1.66 : 1.79, 2);
    v.peso = r.between(f ? 49 : 58, f ? 82 : 94, 1);
  }
  if (r.chance(profile.fever || 0)) v.t = r.between(37.8, 39.7, 1);
  if (r.chance(profile.hyper || 0)) v.t = r.between(40, 40.6, 1);
  if (r.chance(profile.severe || 0)) {
    v.spo2 = r.between(85, 92);
    v.fc = r.between(100, 136);
    v.fr = r.between(22, 32);
  }
  if (r.chance(profile.resp || 0)) v.fr = Math.max(v.fr, r.between(21, 29));
  if (r.chance(profile.spo2 || 0)) v.spo2 = Math.min(v.spo2, r.between(88, 94));
  if (adult && r.chance(profile.hta || 0)) v.pa = `${r.between(138, 186)}/${r.between(86, 108)}`;
  return v;
}

/** Destino del paciente según la gravedad del triaje. */
const DEST_BY_PRIO = {
  NORMAL: [['Alta', 91], ['Reposo médico', 9]],
  PRIORITARIA: [['Alta', 78], ['Reposo médico', 18], ['Derivación a hospital', 4]],
  CRITICA: [['Alta', 25], ['Reposo médico', 25], ['Derivación a hospital', 50]],
};

/**
 * Genera `days` días de atenciones previos a `now` y la mañana de hoy hasta `todayUntil`.
 * Devuelve pacientes nuevos, turnos (sin código: los numera buildSeed por día) y auditoría.
 * `fixed` son visitas pasadas de pacientes con nombre, que se integran en su día.
 * Lo que todavía no ocurrió respecto de `now` (una cita futura, una consulta pendiente) queda abierto.
 */
export function generateHistory({ now, days, todayUntil, seed = 2026, firstHc = 107, fixed = [], ocupados = [] }) {
  const r = rng(seed);
  const patients = [];
  const turns = [];
  const audit = [];
  const lastVisitDay = new Map();
  const busyUntil = new Map();
  // La agenda ve los turnos generados hasta el momento (y los `ocupados` que ya existen): así cada cita ocupa su cupo
  const agenda = { users: DEMO_USERS, horarios: DEMO_HORARIOS, get turns() { return ocupados.length ? [...ocupados, ...turns] : turns; } };
  let dniSeq = 71000000;
  let hcSeq = firstHc;

  const newPatient = () => {
    const sexo = r.chance(0.58) ? 'F' : 'M';
    const ageYears = r.weighted([[r.between(1, 11), 18], [r.between(12, 17), 8], [r.between(18, 29), 20], [r.between(30, 59), 36], [r.between(60, 88), 18]]);
    const birth = new Date(now - ageYears * 365.25 * DAY - r.between(0, 360) * DAY);
    const ant = ageYears >= 35 ? r.weighted([['', 60], ['Hipertensión arterial', 22], ['Diabetes mellitus tipo 2', 12], ['Asma bronquial', 6]]) : r.chance(0.08) ? 'Asma bronquial' : '';
    const p = {
      dni: String((dniSeq += r.between(1, 37))),
      nom: r.pick(sexo === 'F' ? NOMBRES_F : NOMBRES_M),
      ape: `${r.pick(APELLIDOS)} ${r.pick(APELLIDOS)}`,
      nac: birth.toISOString().slice(0, 10),
      sexo,
      tel: `9${r.between(10, 99)} ${r.between(100, 999)} ${r.between(100, 999)}`,
      sis: r.chance(0.8) ? 'ACTIVO' : 'NO_ASEGURADO',
      hc: `HC-${String(hcSeq++).padStart(6, '0')}`,
      ant,
      alg: r.weighted([['', 92], ['Penicilina', 4], ['AINE', 3], ['Sulfas', 1]]),
    };
    patients.push(p);
    return p;
  };

  // Un paciente con un turno abierto (por ejemplo, una cita pendiente) no vuelve a registrarse
  const choosePatient = (dayKey, t0) => {
    const returning = patients.filter((p) => lastVisitDay.get(p.dni) !== dayKey && (busyUntil.get(p.dni) ?? 0) < t0);
    const p = returning.length > 25 && r.chance(0.42) ? r.pick(returning) : newPatient();
    lastVisitDay.set(p.dni, dayKey);
    return p;
  };

  const chooseProfile = (p, ageYears) => {
    const chronic = PROFILES.find((x) => x.chronic && x.chronic === p.ant);
    if (chronic && r.chance(0.45)) return chronic;
    const fit = PROFILES.filter((x) => !x.chronic && (!x.ages || (ageYears >= x.ages[0] && ageYears <= x.ages[1])) && (!x.sexo || x.sexo === p.sexo));
    return r.weighted(fit.map((x) => [x, x.w]));
  };

  /** Cita con la misma regla que propone el sistema en Admisión. */
  const book = (p, tri, prio, at) => {
    const s = sugerirCita(agenda, especialidadSugerida(p, tri, at), prio, at);
    return s ? s.cita : { esp: 'MG', med: 'm.consulta', area: 'Consultorio 1', at, sobre: true };
  };

  const buildTurn = (p, t0, load, eff, fixedVisit) => {
    const ageYears = Math.floor((t0 - new Date(p.nac)) / (365.25 * DAY));
    const profile = fixedVisit?.profile || chooseProfile(p, ageYears);
    const tri = { ...vitalsFor(r, profile, p, ageYears), motivo: r.pick(profile.motivo) };
    const { prio } = evalTriage(tri, TH_DEFAULT);
    const adm = ventanilla(t0, 'a.admision', 'a.admision2', 'a.admision3');
    const turn = { dni: p.dni, adm, t0 };

    // Caja: con SIS no se cobra; el no asegurado paga antes del triaje
    const sis = SIS_EXONERADO.includes(p.sis);
    if (!sis && !fixedVisit && r.chance(0.03)) {
      return { ...turn, state: 'CANCELADO', prio: null, cancel: { motivo: CANCEL.sinPago, by: ventanilla(t0, 'c.caja', 'c.caja2', 'c.caja3'), t: t0 + 30 * MIN } };
    }
    const tPago = sis ? t0 : t0 + Math.round(r.between(2, 9) * eff * MIN);
    const pago = sis
      ? { metodo: 'SIS', monto: 0, comp: null, by: adm, t: tPago }
      : { metodo: r.weighted([['EFECTIVO', 55], ['BILLETERA', 30], ['TARJETA', 15]]), monto: TARIFA_CONSULTA, comp: null, by: ventanilla(tPago, 'c.caja', 'c.caja2', 'c.caja3'), t: tPago };
    const paid = { ...turn, tPago, pago };

    const tTriCall = tPago + Math.round((3 + r.next() * 6 + load * 0.9) * eff * MIN);
    if (!fixedVisit && r.chance(0.03)) {
      return { ...paid, state: 'CANCELADO', prio: null, tTriCall, calls: 3, dest: TRIAGE_STATION,
        cancel: { motivo: CANCEL.noShow, by: enfermeraDe(tTriCall), t: tTriCall + 6 * MIN } };
    }
    const tTriSave = tTriCall + Math.round(r.between(4, 9) * MIN);

    // Cita: el primer cupo libre de la especialidad (sobrecupo si es crítico)
    const tCita = tTriSave + Math.round(r.between(1, 5) * eff * MIN);
    const c = book(p, tri, prio, tCita);
    const base = { ...paid, prio, tTriCall, tTriSave, enf: enfermeraDe(tTriCall), tri, tCita, cita: { ...c, by: 'a.admision', t: tCita } };
    const otherDay = !sameDay(c.at, tCita);
    if (otherDay && !fixedVisit && r.chance(0.06)) {
      return { ...base, state: 'CANCELADO', cancel: { motivo: CANCEL.noAsistio, by: 'a.admision', t: c.at + 60 * MIN } };
    }
    // Quien vuelve otro día llega un rato antes de su hora; la espera cuenta desde la hora de la cita
    const llego = otherDay ? c.at - Math.round(r.between(5, 25) * MIN) : tCita;
    const tLlega = Math.max(llego, c.at);
    // El médico a veces viene atrasado: la espera crece con la carga de esa hora y mejora semana a semana
    const waitMed = prio === 'CRITICA' ? r.between(1, 8) : prio === 'PRIORITARIA' ? r.between(3, 26) * eff : (4 + r.next() * 40 + load * 3) * eff;
    const tMedCall = tLlega + Math.round(waitMed * MIN);
    const arrived = { ...base, llego, tLlega };

    if (!fixedVisit && r.chance(0.02)) {
      return { ...arrived, state: 'CANCELADO', tMedCall, calls: 2, dest: c.area,
        cancel: { motivo: r.pick([CANCEL.noShow, CANCEL.retiro]), by: c.med, t: tMedCall + 5 * MIN } };
    }
    const tEnd = tMedCall + Math.round(r.between(8, 21) * MIN);
    const destino = r.weighted(DEST_BY_PRIO[prio]);
    const meds = (fixedVisit?.meds || profile.meds).map((m) =>
      allergyConflicts(p.alg, [m.n]).length && SAFE_SWAP[m.n] ? SAFE_SWAP[m.n] : m,
    ).filter((m) => !allergyConflicts(p.alg, [m.n]).length);
    const code = fixedVisit?.dx || r.pick(profile.dx);
    return {
      ...arrived, state: 'ATENDIDO', tMedCall, tEnd, dest: c.area, med: c.med,
      consult: {
        notas: profile.notas,
        dx: [[...cie(code), r.chance(0.72) ? 'D' : 'P']],
        meds,
        dest: destino,
        destx: destino === 'Reposo médico' ? String(r.between(1, 3)) : destino === 'Derivación a hospital' ? 'Hospital Regional (demo)' : '',
        t: tEnd, area: c.area, medico: medico(c.med),
      },
    };
  };

  /**
   * Lo que aún no ocurrió respecto de `now` se quita: el paciente que todavía no vuelve para su cita queda
   * CITADO y el que ya llegó, en espera de consulta. (Los turnos de hoy llegan con margen: ya pagaron y
   * pasaron por triaje.)
   */
  const cut = (t) => {
    const end = t.cancel?.t ?? t.tEnd;
    if (end == null || end <= now || !t.cita) return t;
    const { tMedCall: _c, tEnd: _e, consult: _k, med: _m, dest: _d, calls: _n, cancel: _x, ...rest } = t;
    if (rest.llego == null || rest.llego > now) {
      const { llego: _l, tLlega: _t, ...citado } = rest;
      return { ...citado, state: 'CITADO' };
    }
    return { ...rest, state: 'EN_ESPERA_CONSULTA' };
  };
  const add = (t) => {
    const x = cut(t);
    turns.push(x);
    busyUntil.set(x.dni, ACTIVE_STATES.includes(x.state) ? Infinity : x.cancel?.t ?? x.tEnd ?? x.t0);
  };

  // Las visitas fijas que caen en domingo (cerrado) pasan al sábado anterior
  const fixedDay = (f) => {
    const d = startOfDay(now - f.daysAgo * DAY);
    return new Date(d).getDay() === 0 ? startOfDay(d - DAY / 2) : d;
  };

  for (let d = days; d >= 0; d--) {
    const dayStart = startOfDay(now - d * DAY);
    const dow = new Date(dayStart).getDay();
    if (dow === 0) continue; // domingo: el centro no atiende
    const dayFixed = fixed.filter((f) => fixedDay(f) === dayStart);
    const until = d === 0 ? todayUntil : Infinity;
    // Mejora gradual de los tiempos a lo largo del periodo (adopción del sistema)
    const eff = 0.92 + 0.36 * (d / days);
    const n = Math.max(6, Math.round(BASE_BY_DOW[dow] * (0.9 + 0.2 * r.next()) + r.between(-3, 3)));
    const hours = dow === 6 ? HOUR_WEIGHTS.slice(0, 5) : HOUR_WEIGHTS;
    const arrivals = Array.from({ length: n }, () => dayStart + (r.weighted(hours) * 60 + r.between(0, 59)) * MIN).sort((a, b) => a - b);
    const perHour = new Map();
    arrivals.forEach((t) => perHour.set(new Date(t).getHours(), (perHour.get(new Date(t).getHours()) || 0) + 1));

    const dayKey = dayStart;
    arrivals.forEach((t0) => {
      if (t0 >= until) return;
      add(buildTurn(choosePatient(dayKey, t0), t0, perHour.get(new Date(t0).getHours()) || 1, eff));
    });
    dayFixed.forEach((f) => {
      const t0 = dayStart + f.at * MIN;
      lastVisitDay.set(f.patient.dni, dayKey);
      add(buildTurn(f.patient, t0, 2, eff, f));
    });

    if (dayStart + 7 * 60 * MIN < Math.min(until, now)) {
      STAFF.forEach((u, i) => audit.push({ t: dayStart + (6 * 60 + 45 + i * 3) * MIN, u, a: 'LOGIN', d: `Inicio de sesión de ${u}` }));
      if (d > 0) STAFF.forEach((u, i) => audit.push({ t: dayStart + ((dow === 6 ? 13 : 17) * 60 + i * 4) * MIN, u, a: 'LOGOUT', d: `Cierre de sesión de ${u}` }));
    }
  }
  return { patients, turns, audit };
}
