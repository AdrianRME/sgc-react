import { DAY, MIN } from './constants.js';

const LOCALE = 'es-PE';
const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric' });
const longDayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
const numFmt = new Intl.NumberFormat(LOCALE);

export const DOW_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** Día de la semana: «Lunes» o, corto, «Lun». */
export const dowName = (d, short = false) => cap(short ? DOW_NAMES[d].slice(0, 3) : DOW_NAMES[d]);

export const fmtT = (t) => timeFmt.format(t);
export const fmtD = (t) => dateFmt.format(t);
export const fmtDT = (t) => `${fmtD(t)} ${fmtT(t)}`;
/** «lun 22»: etiqueta corta de un día en los ejes. */
export const fmtDay = (t) => dayFmt.format(t).replace('.', '');
export const fmtLongDay = (t) => longDayFmt.format(t);
const hourFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Hora de una cita en 24 h («08:30»), como el horario de los médicos. */
export const fmtHora = (t) => hourFmt.format(t);
const moneyFmt = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** «S/ 20.00». */
export const fmtSoles = (n) => `S/ ${moneyFmt.format(n ?? 0)}`;
const citaDayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'short' });
/** Día de una cita relativo a hoy: «hoy», «mañana» o «martes 14 oct.». */
export function fmtCitaDia(t, now = Date.now()) {
  const d = Math.round((startOfDay(t) - startOfDay(now)) / DAY);
  return d === 0 ? 'hoy' : d === 1 ? 'mañana' : citaDayFmt.format(t);
}
export const fmtNum = (n) => (n == null ? '—' : numFmt.format(n));
export const fmtPct = (x) => (x == null ? '—' : `${Math.round(x * 100)} %`);

/** Minutos legibles: «45 min», «1 h 05 min». */
export function fmtMin(m) {
  if (m == null || Number.isNaN(m)) return '—';
  const r = Math.round(m);
  if (r < 60) return `${r} min`;
  return `${Math.floor(r / 60)} h ${String(r % 60).padStart(2, '0')} min`;
}

/** «hace 3 min», «hace 2 h», o la fecha si pasó más de un día. */
export function fmtAgo(t, now = Date.now()) {
  const m = Math.max(0, Math.round((now - t) / MIN));
  if (m < 1) return 'ahora';
  if (m < 60) return `hace ${m} min`;
  if (m < 24 * 60) return `hace ${Math.round(m / 60)} h`;
  return fmtD(t);
}

/** Edad cumplida en la fecha `t`, por calendario: el día del cumpleaños ya cuenta el año nuevo. */
export const ageAt = (nac, t = Date.now()) => {
  const [y, m, d] = String(nac).split('-').map(Number);
  const f = new Date(t);
  const antesDelCumple = f.getMonth() + 1 < m || (f.getMonth() + 1 === m && f.getDate() < d);
  return f.getFullYear() - y - (antesDelCumple ? 1 : 0);
};
export const age = (nac) => ageAt(nac);
export const maskDni = (dni) => `${String(dni).slice(0, 3)}•••••`;
export const fullName = (p) => (p ? `${p.nom} ${p.ape}` : '—');
/** Iniciales de un paciente: primer nombre y primer apellido. */
export const iniciales = (p) => `${p.nom.trim()[0] || ''}${p.ape.trim()[0] || ''}`.toUpperCase();
export const saludo = (t) => {
  const h = new Date(t).getHours();
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
};
export const initials = (name = '') =>
  name.replace(/\(.*?\)|Dra?\.\s*/g, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Inicio del día local de `t`: los indicadores de «hoy» se calculan desde medianoche. */
export const startOfDay = (t = Date.now()) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
export const startOfToday = () => startOfDay();

/** Fecha local en formato ISO (AAAA-MM-DD), sin pasar por UTC. */
export const isoDay = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Tono de una fecha respecto de hoy, para las listas que mezclan días: lo de días anteriores se atenúa,
 * lo de días siguientes va un tono menor y lo de hoy resalta.
 */
export const tonoDia = (t, now = Date.now()) => {
  const d = startOfDay(t);
  const h = startOfDay(now);
  return d < h ? 'pasado' : d > h ? 'futuro' : 'hoy';
};

const UNIDADES = ['', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece',
  'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiún', 'veintidós', 'veintitrés',
  'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
const DECENAS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const CENTENAS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];
function menosDeMil(n) {
  if (n === 100) return 'cien';
  const c = Math.floor(n / 100);
  const r = n % 100;
  const resto = r < 30 ? UNIDADES[r] : `${DECENAS[Math.floor(r / 10)]}${r % 10 ? ` y ${UNIDADES[r % 10]}` : ''}`;
  return [CENTENAS[c], resto].filter(Boolean).join(' ');
}
/** Número entero en letras (hasta 999 999): 21 → «veintiún», 1500 → «mil quinientos». */
export function enLetras(n) {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'cero';
  const miles = Math.floor(n / 1000);
  const resto = n % 1000;
  const m = miles === 0 ? '' : miles === 1 ? 'mil' : `${menosDeMil(miles)} mil`;
  return [m, menosDeMil(resto)].filter(Boolean).join(' ');
}
/** Importe en letras como lo pide la boleta: «SON: VEINTE CON 00/100 SOLES». */
export const solesEnLetras = (monto) => {
  const cent = Math.round((monto ?? 0) * 100);
  return `SON: ${enLetras(Math.floor(cent / 100)).replace(/ún$/, 'uno').replace(/\bun$/, 'uno').toUpperCase()} CON ${String(cent % 100).padStart(2, '0')}/100 SOLES`;
};
