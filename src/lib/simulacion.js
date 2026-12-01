/**
 * Simulador del ciclo del paciente. Cada escenario es una lista de pasos que ejecutan las MISMAS acciones de
 * dominio que usan las estaciones (store/actions.js), sobre una copia de prueba de los datos de demostración:
 * nunca toca la base real. Así, lo que muestra el simulador (estados, prioridad, cita, boleta, receta, rechazos)
 * es exactamente lo que haría el sistema.
 *
 * Paso: { st, quien, titulo, texto, min?, hasta?, accion?, rechazo?, falla?, conexion? }
 * - st: estación (adm, caj, enf, cita, med, alta, sis, red) · quien: usuario que actúa (o función de la memoria).
 * - accion(db, ctx, mem): acción de dominio. Con `rechazo` se espera que el sistema la impida (DomainError).
 * - falla: 'servidor' | 'red'. La acción no se guarda: el sistema la deshace y avisa (como en StoreProvider.run).
 * - min: minutos que pasan antes del paso · hasta(mem): hora mínima del paso (por ejemplo, la hora de la cita).
 * - ui: lo que la simulación en vivo escribe y pulsa en la pantalla real de la estación (ver lib/simGuion.js).
 */
import { DomainError, isCurrent, turnKey } from './clinical.js';
import { ACTIVE_STATES, CANCEL, CIE, DAY, MIN, MOTIVOS_ACCESO_HC, TRIAGE_STATION, moduloTriaje } from './constants.js';
import { fmtHora, fmtSoles, fullName, startOfDay } from './format.js';
import { cuposLibres, especialidadSugerida, sugerirCita } from './agenda.js';
import { lastComprobante, lastRecipe } from './ids.js';
import { applyChanges } from '../data/merge.js';
import { buildSeed } from './seed.js';
import { med } from './seedHistory.js';
import {
  accesoJustificado, assignCita, callTurn, cancelTurn, checkIn, createTurn, finishConsult, registerLatePayment, registerPayment,
  reservarCita, saveTriage, searchAudit, startConsult, startTriage,
} from '../store/actions.js';

const cie = (code) => CIE.find((c) => c[0] === code);
const turnoDe = (db, mem, now) => db.turns.find((t) => t.id === mem.id && isCurrent(t, now));
const pacienteDe = (db, dni) => db.patients.find((p) => p.dni === dni);
const medicoDe = (db, u) => db.users.find((x) => x.u === u)?.n ?? u;
const pad = (n) => String(n).padStart(2, '0');
/** Fecha de nacimiento de alguien que cumple `anios` el mismo día de `now`. */
const cumpleHoy = (now, anios) => {
  const d = new Date(now);
  return `${d.getFullYear() - anios}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** Otro médico de Medicina General, distinto del que tiene la cita. */
const otroMedico = (u) => (u === 'm.consulta' ? 'm.consulta2' : 'm.consulta');

/**
 * Varias acciones de dominio seguidas como un solo paso (por ejemplo, el triaje completo de un segundo paciente).
 * Cada una ve el resultado de la anterior; los cambios se suman en orden.
 */
const enCadena = (...acciones) => (db, ctx, mem) => {
  let d = db;
  let res = null;
  const changes = {};
  for (const accion of acciones) {
    res = accion(d, ctx, mem);
    d = applyChanges(d, res.changes);
    for (const [tabla, filas] of Object.entries(res.changes)) changes[tabla] = [...(changes[tabla] || []), ...filas];
  }
  return { ...res, changes };
};

/** Grupos del simulador: así la lista de casos no es interminable. */
export const GRUPOS = [
  { k: 'atencion', n: 'Atención habitual' },
  { k: 'prioridad', n: 'Urgencias y prioridad' },
  { k: 'reglas', n: 'Reglas y datos' },
  { k: 'fallas', n: 'Fallas y contingencia' },
  { k: 'seguridad', n: 'Seguridad y acceso' },
];

/** Hora de inicio: hoy a las 8:00 si es día de semana; si no, el lunes siguiente (los consultorios atienden). */
export function relojInicial(now = Date.now()) {
  let d = startOfDay(now);
  while ([0, 6].includes(new Date(d).getDay())) d = startOfDay(d + DAY + 3 * 3600_000);
  return d + 8 * 60 * MIN;
}

/** Copia de prueba: personal, horarios, umbrales y pacientes con su historia, sin turnos abiertos ni de hoy. */
export function crearSandbox(reloj) {
  const seed = buildSeed(reloj);
  const turns = seed.turns.filter((t) => !ACTIVE_STATES.includes(t.state) && t.t0 < startOfDay(reloj));
  return {
    ...seed, turns, audit: [],
    meta: { recMax: lastRecipe(turns, new Date(reloj).getFullYear()), compMax: lastComprobante(turns) },
  };
}

/* ---------- Pasos reutilizables ---------- */

const NUEVA = { dni: '46000250', nom: 'Elena', ape: 'Vargas Ruiz', nac: '1990-03-15', sexo: 'F', tel: '987 654 321' };
const NUEVO_SIN_SIS = { dni: '46000257', nom: 'Marco', ape: 'Ríos Delgado', nac: '1987-08-02', sexo: 'M', tel: '987 222 333' };
const GESTANTE = { dni: '46000262', nom: 'Lucía', ape: 'Mendoza Aguirre', nac: '1997-06-20', sexo: 'F', tel: '987 444 555' };
/** Su fecha de nacimiento se calcula el día de la simulación: siempre cumple 60 años ese día. */
const CUMPLE = { dni: '46000281', nom: 'Hilda', ape: 'Quispe Ramos', sexo: 'F', tel: '987 666 777' };
const DATOS = { dni: '46000293', nom: 'Renzo', ape: 'Salazar Paz', nac: '1992-05-04', sexo: 'M', tel: '987 888 999' };
const NORMAL = { pa: '118/76', fc: '78', fr: '16', t: '36.8', spo2: '98', peso: '64', talla: '1.62' };

const buscar = (dni, texto) => ({
  st: 'adm', quien: 'a.admision', min: 1, titulo: 'Admisión busca el DNI',
  texto, accion: (db, ctx) => searchAudit(db, ctx, dni), ui: { tipo: 'buscar', dni },
});

const registrar = (dni, form, sis, texto) => ({
  st: 'adm', quien: 'a.admision', min: 2, titulo: 'Admisión genera el turno',
  texto, accion: (db, ctx) => createTurn(db, ctx, { dni, form, sis }), ui: { tipo: 'registrar', form, nuevo: !!form.nom },
});

const triaje = ({ vitals = NORMAL, motivo, falla, titulo, texto } = {}) => [
  {
    st: 'enf', quien: 'e.triaje', min: 4, titulo: 'Enfermería llama al paciente',
    texto: `El llamado aparece en la pantalla de sala con el código del turno y «${TRIAGE_STATION}». Es por código: la sala no muestra nombres.`,
    accion: (db, ctx, mem) => callTurn(db, ctx, mem.id), ui: { tipo: 'llamar' },
  },
  {
    st: 'enf', quien: 'e.triaje', min: 1, titulo: 'Inicia el triaje', ui: { tipo: 'iniciar', boton: 'Iniciar triaje' },
    texto: 'Cada enfermera atiende a un paciente a la vez en su módulo; las demás enfermeras atienden la misma cola en sus módulos.',
    accion: (db, ctx, mem) => startTriage(db, ctx, mem.id),
  },
  {
    st: 'enf', quien: 'e.triaje', min: 6, falla,
    titulo: titulo || 'Registra los signos vitales',
    texto: texto || 'El sistema calcula la prioridad (normal, prioritaria o crítica) con los umbrales clínicos aprobados. Nadie la elige a mano.',
    accion: (db, ctx, mem) => saveTriage(db, ctx, mem.id, { ...vitals, motivo }, pacienteDe(db, turnoDe(db, mem, ctx.now).dni)?.alg ?? ''),
    ui: { tipo: 'triaje', vitals, motivo },
  },
];

const cita = (texto) => ({
  st: 'cita', quien: 'e.triaje', min: 1, titulo: 'Se asigna la cita',
  texto: texto || 'Al terminar el triaje se le da la cita sin volver a Admisión. El sistema propone la especialidad según el motivo y la edad (control prenatal a Obstetricia, dolor de muela a Odontología, niños a Pediatría, presión o pecho a Cardiología…) y el primer cupo libre del horario de los profesionales.',
  accion: (db, ctx, mem) => {
    const t = turnoDe(db, mem, ctx.now);
    const esp = especialidadSugerida(pacienteDe(db, t.dni), t.tri, ctx.now);
    const s = sugerirCita(db, esp, t.prio, ctx.now, turnKey(t));
    if (!s) throw new DomainError('No hay cupos libres para la especialidad.');
    return assignCita(db, ctx, mem.id, s.cita);
  },
  ui: { tipo: 'cita' },
  guarda: (res, mem) => {
    mem.med = res.result.cita.med;
    mem.area = res.result.cita.area;
    mem.at = res.result.cita.at;
    mem.esp = res.result.cita.esp;
  },
});

/** Cita reservada por la web (usuario «Citas por web»): primer cupo libre de hoy en Medicina General, dentro de una hora. */
const reservaWeb = ({ dni, nac, titulo, texto, rechazo = false }) => ({
  st: 'adm', quien: 'a.citasweb', min: 1, rechazo, titulo, texto,
  accion: (db, ctx) => {
    const c = cuposLibres(db, 'MG', ctx.now, { dias: 0 }).find((x) => x.at >= ctx.now + 50 * MIN) ?? {};
    return reservarCita(db, ctx, { dni, nac, cita: { esp: 'MG', med: c.med, at: c.at }, canal: 'web' });
  },
  guarda: (res, mem) => {
    mem.med = res.result.cita.med;
    mem.area = res.result.cita.area;
    mem.at = res.result.cita.at;
  },
});

/** Llegada de un paciente con cita reservada: media hora antes de la cita. */
const llegada = (texto) => ({
  st: 'adm', quien: 'a.admision', min: 1, hasta: (mem) => mem.at - 30 * MIN, titulo: 'Llega y Admisión registra su llegada',
  texto, accion: (db, ctx, mem) => checkIn(db, ctx, mem.id), ui: { tipo: 'llegada' },
});

const consulta = ({ notas, dx, meds = [], dest = 'Alta', destx = '', previo = [] }) => [
  {
    st: 'med', quien: (mem) => mem.med, area: (mem) => mem.area, hasta: (mem) => mem.at, titulo: 'El médico llama al paciente',
    texto: (db, mem) => `A la hora de su cita, ${medicoDe(db, mem.med)} lo llama a ${mem.area}. Cada médico solo llama a los pacientes que tienen cita con él, y el consultorio no llama a otro mientras tiene una atención abierta.`,
    accion: (db, ctx, mem) => callTurn(db, ctx, mem.id), ui: { tipo: 'llamar' },
  },
  {
    st: 'med', quien: (mem) => mem.med, area: (mem) => mem.area, min: 1, titulo: 'Abre la historia clínica', ui: { tipo: 'iniciar', boton: 'Iniciar atención' },
    texto: (db, mem, now) => {
      const t = turnoDe(db, mem, now);
      const p = pacienteDe(db, t.dni);
      const antes = db.turns.filter((x) => x.dni === t.dni && x.state === 'ATENDIDO').length;
      return `Al abrirla, la lectura queda en la auditoría. El médico ve el triaje de hoy${p.alg ? `, la alergia registrada (${p.alg})` : ''} y ${antes ? `${antes} atención${antes > 1 ? 'es' : ''} anterior${antes > 1 ? 'es' : ''}` : 'que es su primera atención'}.`;
    },
    accion: (db, ctx, mem) => startConsult(db, ctx, mem.id),
  },
  ...previo,
  {
    st: 'med', quien: (mem) => mem.med, area: (mem) => mem.area, min: 15, titulo: 'Cierra la atención y emite la receta',
    texto: 'Se exige anamnesis y al menos un diagnóstico CIE-10. La receta recibe su número correlativo y el consultorio queda libre para el siguiente paciente.',
    accion: (db, ctx, mem) => finishConsult(db, ctx, mem.id, { notas, dx: dx.map((c) => [...cie(c), 'D']), meds, dest, destx }),
    ui: { tipo: 'consulta', notas, dx, meds, dest, destx },
  },
];

const alta = (texto) => ({ st: 'alta', min: 1, titulo: 'Fin del ciclo', texto });

/* ---------- Escenarios ---------- */

export const ESCENARIOS = [
  {
    k: 'nuevo-sis', grupo: 'atencion', icon: 'shield', titulo: 'Paciente nuevo con SIS',
    resumen: 'Primera vez en el centro, asegurado: no paga y pasa directo a triaje.',
    pasos: [
      buscar(NUEVA.dni, 'El DNI no está registrado: se piden nombres, apellidos, fecha de nacimiento y teléfono. Al buscar, el sistema deja constancia en la auditoría (con el DNI enmascarado).'),
      { st: 'sis', quien: 'a.admision', min: 1, titulo: 'Verifica el seguro', texto: 'La consulta al SIS responde «SIS activo». Con seguro la consulta no se cobra.', ui: { tipo: 'sis' } },
      registrar(NUEVA.dni, NUEVA, 'ACTIVO', 'Se abre su historia clínica con un número nuevo (HC) y se genera el turno. Con SIS se registra un pago de S/ 0.00 sin boleta y el paciente no pasa por Caja.'),
      ...triaje({ motivo: 'Dolor de garganta y tos desde hace 2 días' }),
      cita(),
      ...consulta({ notas: 'Faringe congestiva, sin exudado. Pulmones limpios.', dx: ['J06.9'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 3)] }),
      alta('El paciente sale con su receta impresa. Desde su llegada, cada etapa quedó medida (espera de triaje, de cita y de consulta) para los indicadores de Jefatura.'),
    ],
  },
  {
    k: 'nuevo-sin-sis', grupo: 'atencion', icon: 'scroll', titulo: 'Paciente nuevo sin seguro',
    resumen: 'No asegurado: paga en Caja antes del triaje; el sistema controla el vuelto.',
    pasos: [
      buscar(NUEVO_SIN_SIS.dni, 'El DNI no está registrado: se toman sus datos.'),
      { st: 'sis', quien: 'a.admision', min: 1, titulo: 'Verifica el seguro', texto: 'El SIS responde «No asegurado»: deberá pagar la consulta en Caja.', ui: { tipo: 'sis' } },
      registrar(NUEVO_SIN_SIS.dni, NUEVO_SIN_SIS, 'NO_ASEGURADO', 'El turno queda «Pendiente de pago». Aún no entra a la lista de triaje: Admisión le indica que pase a la caja que esté libre.'),
      {
        st: 'caj', quien: 'c.caja', min: 3, rechazo: true, titulo: 'Caja intenta cobrar con S/ 10.00',
        texto: 'La consulta cuesta S/ 20.00. El sistema no deja registrar un pago en efectivo que no cubre la tarifa.',
        accion: (db, ctx, mem) => registerPayment(db, ctx, mem.id, { metodo: 'EFECTIVO', recibido: 10 }),
        ui: { tipo: 'cobrar', metodo: 'EFECTIVO', recibido: '10' },
      },
      {
        st: 'caj', quien: 'c.caja', min: 1, titulo: 'Cobra con un billete de S/ 50.00',
        texto: `Vuelto: ${fmtSoles(30)}. Se emite la boleta con su número correlativo (serie B001) y el paciente pasa a la lista de triaje.`,
        accion: (db, ctx, mem) => registerPayment(db, ctx, mem.id, { metodo: 'EFECTIVO', recibido: 50 }),
        ui: { tipo: 'cobrar', metodo: 'EFECTIVO', recibido: '50' },
      },
      ...triaje({ motivo: 'Dolor lumbar al cargar peso' }),
      cita(),
      ...consulta({ notas: 'Contractura paravertebral lumbar, Lasègue negativo.', dx: ['M54.5'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 5)], dest: 'Reposo médico', destx: '2' }),
      alta('Sale con receta y 2 días de reposo médico. Caja ve el cobro en su cuadre del día por medio de pago.'),
    ],
  },
  {
    k: 'historial', grupo: 'atencion', icon: 'folder', titulo: 'Paciente con historial',
    resumen: 'Ya tiene historia y una alergia: el sistema bloquea una receta peligrosa.',
    pasos: [
      buscar('70000001', (db) => {
        const p = pacienteDe(db, '70000001');
        return `${fullName(p)} ya tiene su historia ${p.hc}: no se vuelve a registrar. Admisión solo confirma su teléfono.`;
      }),
      { st: 'sis', quien: 'a.admision', min: 1, titulo: 'Verifica el seguro', texto: 'SIS activo: no paga.', ui: { tipo: 'sis' } },
      registrar('70000001', { tel: '999 000 101' }, 'ACTIVO', 'El turno se genera con la misma historia clínica: todo lo de hoy se suma a sus atenciones anteriores.'),
      ...triaje({ vitals: { ...NORMAL, t: '38.6', fc: '96' }, motivo: 'Fiebre y dolor de garganta' }),
      cita(),
      ...consulta({
        notas: 'Amígdalas hipertróficas con exudado. Faringoamigdalitis bacteriana probable.',
        dx: ['J06.9'],
        meds: [med('Azitromicina 500 mg', '1 tableta', 'cada 24 h', 3), med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 3)],
        previo: [{
          st: 'med', quien: (mem) => mem.med, area: (mem) => mem.area, min: 10, rechazo: true, titulo: 'Intenta recetar amoxicilina',
          texto: 'La paciente es alérgica a la penicilina. El sistema cruza la receta con la alergia registrada y no la deja emitir sin una confirmación explícita.',
          accion: (db, ctx, mem) => finishConsult(db, ctx, mem.id, {
            notas: 'Faringoamigdalitis.', dx: [[...cie('J06.9'), 'D']], meds: [med('Amoxicilina 500 mg', '1 cápsula', 'cada 8 h', 7)], dest: 'Alta', destx: '',
          }),
          ui: { tipo: 'consulta', notas: 'Faringoamigdalitis.', dx: ['J06.9'], meds: [med('Amoxicilina 500 mg', '1 cápsula', 'cada 8 h', 7)], dest: 'Alta', destx: '' },
        }],
      }),
      alta('El médico cambió a azitromicina. La historia de la paciente suma esta atención a las anteriores.'),
    ],
  },
  {
    k: 'prenatal', grupo: 'atencion', icon: 'bed', titulo: 'Gestante: control prenatal',
    resumen: 'El motivo lleva la cita a Obstetricia, en la rama materno-infantil.',
    pasos: [
      buscar(GESTANTE.dni, 'Gestante sin historia en el centro: se toman sus datos.'),
      { st: 'sis', quien: 'a.admision', min: 1, titulo: 'Verifica el seguro', texto: 'SIS activo: la gestante no paga.', ui: { tipo: 'sis' } },
      registrar(GESTANTE.dni, GESTANTE, 'ACTIVO', 'Turno generado. Con SIS pasa directo a triaje.'),
      ...triaje({ motivo: 'Control prenatal', vitals: { ...NORMAL, pa: '110/70', peso: '66' } }),
      cita('Por el motivo «Control prenatal», el sistema propone Obstetricia (rama materno-infantil) y el primer cupo libre de la obstetra en el consultorio 6. No pasa por Medicina General.'),
      ...consulta({
        notas: 'Gestación de 20 semanas, altura uterina acorde, latidos fetales presentes. Se indica suplemento.',
        dx: ['Z34.9'],
        meds: [med('Ácido fólico 0.5 mg', '1 tableta', 'cada 24 h', 30), med('Sulfato ferroso 300 mg', '1 tableta', 'cada 24 h', 30)],
      }),
      alta('Sale con su receta de suplementos. En el tablero cuenta en la especialidad Obstetricia; el resto de la cartera (CRED, Odontología, Psicología, Nutrición…) funciona igual.'),
    ],
  },
  {
    k: 'critico', grupo: 'prioridad', icon: 'ambulance', titulo: 'Paciente crítico',
    resumen: 'El triaje detecta una saturación baja: sobrecupo inmediato y derivación.',
    pasos: [
      buscar('70000002', (db) => `${fullName(pacienteDe(db, '70000002'))} llega con falta de aire. Tiene historia (hipertensión arterial).`),
      registrar('70000002', { tel: '999 000 102' }, 'ACTIVO', 'Con SIS pasa directo a triaje.'),
      ...triaje({
        vitals: { pa: '150/95', fc: '124', fr: '32', t: '38.9', spo2: '86', peso: '82', talla: '1.70' },
        motivo: 'Falta de aire y fiebre desde ayer',
        titulo: 'Signos vitales: SpO₂ 86 %',
        texto: 'Saturación bajo el umbral crítico y frecuencia respiratoria alta: el sistema marca prioridad CRÍTICA y lo avisa en todas las estaciones.',
      }),
      cita('Prioridad crítica: no espera un cupo. El sistema asigna un sobrecupo ahora mismo con el médico que está atendiendo, y el paciente pasa primero en la cola de consulta.'),
      ...consulta({ notas: 'Crepitantes en base derecha, SpO₂ 86 %. Neumonía con insuficiencia respiratoria.', dx: ['J18.9'], dest: 'Derivación a hospital', destx: 'Hospital Nacional (demo)' }),
      alta('Sale derivado al hospital. En el tablero de Jefatura cuenta como paciente crítico y se mide si se atendió dentro de los 5 minutos objetivo.'),
    ],
  },
  {
    k: 'sis-caido', grupo: 'fallas', icon: 'satellite', titulo: 'Caída del SIS',
    resumen: 'El servicio del SIS no responde: la atención no se detiene (contingencia).',
    pasos: [
      { ...buscar(NUEVA.dni, 'Paciente nuevo: se toman sus datos. En Admisión se marca «Probar SIS caído» para simular que el servicio no responde.'), ui: { tipo: 'buscar', dni: NUEVA.dni, caido: true } },
      {
        st: 'sis', quien: 'a.admision', min: 1, conexion: 'sis', titulo: 'El SIS no responde', ui: { tipo: 'sis' },
        texto: 'Pasado el tiempo límite, el sistema no deja al paciente esperando: registra su seguro como «Pendiente de validación» (modo contingencia, Regla 6). En Admisión se prueba con «Probar SIS caído».',
      },
      registrar(NUEVA.dni, NUEVA, 'PENDIENTE_VALIDACION', 'Mientras se valida, se atiende como asegurado: no paga y pasa a triaje. El turno queda marcado como «contingencia SIS» en la auditoría.'),
      ...triaje({ motivo: 'Dolor de cabeza intenso' }),
      cita(),
      ...consulta({ notas: 'Cefalea tensional, examen neurológico normal.', dx: ['R51'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 3)] }),
      { st: 'sis', quien: 'a.admision', min: 30, titulo: 'El SIS vuelve', texto: 'En su próxima visita, la verificación confirma el seguro y el estado pasa a «SIS activo». Si no tuviera seguro, pagaría desde esa visita.' },
    ],
  },
  {
    k: 'servidor', grupo: 'fallas', icon: 'warning', titulo: 'Caída del servidor',
    resumen: 'El servidor falla al guardar el triaje: el sistema no pierde ni inventa datos.',
    pasos: [
      buscar('70000005', (db) => `${fullName(pacienteDe(db, '70000005'))}, con historia y SIS.`),
      registrar('70000005', { tel: '999 000 105' }, 'ACTIVO', 'Turno generado: pasa a triaje.'),
      ...triaje({
        motivo: 'Dolor abdominal leve', falla: 'servidor', titulo: 'Guarda el triaje… y el servidor falla',
        texto: 'El servidor no responde. Cada acción se guarda en una sola transacción: o se guarda completa o no se guarda nada. La pantalla deshace el cambio, avisa «No se guardó» y el indicador pasa a «Sin conexión». El formulario conserva los signos escritos.',
      }),
      { st: 'red', quien: 'e.triaje', min: 3, titulo: 'El servidor vuelve', texto: 'La app recarga los datos sola. El turno sigue «En triaje», tal como estaba: no se perdió ni se duplicó nada.' },
      ...triaje({ motivo: 'Dolor abdominal leve' }).slice(2).map((p) => ({ ...p, titulo: 'Vuelve a guardar el triaje', texto: 'Ahora se guarda. Si dos estaciones intentan lo mismo a la vez, la base de datos solo acepta una (por ejemplo, un cupo de cita o un número de boleta).' })),
      cita(),
      ...consulta({ notas: 'Abdomen blando, dolor epigástrico leve.', dx: ['K29.7'], meds: [med('Omeprazol 20 mg', '1 cápsula', 'en ayunas', 14)] }),
      alta('El ciclo terminó normalmente pese a la caída.'),
    ],
  },
  {
    k: 'sin-conexion', grupo: 'fallas', icon: 'locked', titulo: 'Prueba sin conexión',
    resumen: 'Caja pierde internet al cobrar: no se emite boleta hasta que vuelve la red.',
    pasos: [
      buscar('70000004', (db) => `${fullName(pacienteDe(db, '70000004'))}, no asegurado, ya tiene historia.`),
      registrar('70000004', { tel: '999 000 104' }, 'NO_ASEGURADO', 'Debe pagar en Caja.'),
      {
        st: 'caj', quien: 'c.caja', min: 3, falla: 'red', conexion: 'red', titulo: 'Caja cobra… sin internet',
        texto: 'El equipo de Caja perdió la conexión. El sistema lo detecta y lo muestra en la barra superior. El pago no se registra y NO se imprime boleta: así no se cobra dos veces ni queda una boleta sin respaldo.',
        accion: (db, ctx, mem) => registerPayment(db, ctx, mem.id, { metodo: 'TARJETA' }),
        ui: { tipo: 'cobrar', metodo: 'TARJETA' },
      },
      { st: 'red', quien: 'c.caja', min: 2, titulo: 'Vuelve la conexión', texto: 'Al volver la red, la app avisa «Conexión restablecida» y recarga los datos sola: el turno sigue «Pendiente de pago».' },
      {
        st: 'caj', quien: 'c.caja', min: 1, titulo: 'Cobra de nuevo',
        texto: 'Ahora se registra el pago con tarjeta y se emite la boleta. El paciente pasa a triaje.',
        accion: (db, ctx, mem) => registerPayment(db, ctx, mem.id, { metodo: 'TARJETA' }),
        ui: { tipo: 'cobrar', metodo: 'TARJETA' },
      },
      ...triaje({ motivo: 'Dolor de cabeza y mareo', vitals: { ...NORMAL, pa: '138/88' } }),
      cita(),
      ...consulta({ notas: 'Cefalea tensional, presión arterial en rango.', dx: ['R51'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 3)] }),
      alta('Ciclo completo. Otras estaciones conectadas no se enteraron del corte: solo Caja quedó en espera.'),
    ],
  },
  {
    k: 'no-se-presenta', grupo: 'reglas', icon: 'megaphone', titulo: 'No se presenta al llamado',
    resumen: 'Se le llama dos veces y no acude: el turno se cierra y cuenta como abandono.',
    pasos: [
      buscar('70000006', (db) => `${fullName(pacienteDe(db, '70000006'))} saca su turno.`),
      registrar('70000006', { tel: '999 000 106' }, 'ACTIVO', 'Con SIS pasa a la lista de triaje.'),
      triaje({ motivo: '-' })[0],
      {
        st: 'enf', quien: 'e.triaje', min: 3, titulo: 'Lo llama otra vez',
        texto: 'Nadie se acerca. El llamado se repite en la pantalla de sala y el sistema cuenta las veces.',
        accion: (db, ctx, mem) => callTurn(db, ctx, mem.id), ui: { tipo: 'rellamar' },
      },
      {
        st: 'enf', quien: 'e.triaje', min: 3, titulo: 'Cierra el turno',
        texto: 'Se cierra con el motivo «No se presentó al llamado». La sala deja de mostrarlo y el siguiente paciente puede pasar.',
        accion: (db, ctx, mem) => cancelTurn(db, ctx, mem.id, CANCEL.noShow), ui: { tipo: 'noShow' },
      },
      alta('En los indicadores de Jefatura cuenta como abandono, junto con los que no pagan o no asisten a su cita.'),
    ],
  },

  /* ---------- Atención habitual ---------- */
  {
    k: 'cita-web', grupo: 'atencion', icon: 'calendar', titulo: 'Paciente con cita web',
    resumen: 'Reservó su cita por internet: al llegar, Admisión solo registra su llegada.',
    pasos: [
      reservaWeb({
        dni: '70000006', nac: '1983-01-15', titulo: 'Reserva su cita por la web',
        texto: (db, mem) => `Desde su celular escribe su DNI y su fecha de nacimiento, elige Medicina General y el cupo de las ${fmtHora(mem.at)} con ${medicoDe(db, mem.med)}. No llama por teléfono ni hace cola para sacar cita.`,
      }),
      llegada('Media hora antes de su cita se acerca a la ventanilla. Admisión no lo vuelve a registrar: lo encuentra en «Citados por llegar» y marca su llegada. Con SIS no paga y pasa a triaje.'),
      ...triaje({ motivo: 'Dolor de espalda desde hace una semana' }),
      ...consulta({ notas: 'Lumbalgia mecánica, sin signos de alarma neurológica.', dx: ['M54.5'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 5)] }),
      alta('No hizo falta asignarle cita después del triaje: ya la tenía. Su espera en consulta se mide desde la hora de su cita, así llegar temprano no empeora el indicador.'),
    ],
  },

  /* ---------- Urgencias y prioridad ---------- */
  {
    k: 'urgencia', grupo: 'prioridad', icon: 'heart', titulo: 'Urgencia sin pago previo',
    resumen: 'Sin seguro y con un signo de alarma: pasa primero a triaje y paga después.',
    pasos: [
      buscar('70000004', (db) => `${fullName(pacienteDe(db, '70000004'))} llega con mucho dolor. No tiene seguro.`),
      {
        st: 'adm', quien: 'a.admision', min: 1, titulo: 'Admisión marca el signo de alarma',
        texto: 'Marca «Dolor intenso». Aunque no tiene seguro, el pago no detiene una urgencia: el turno pasa directo a triaje, primero en la lista, y Caja lo cobra después de la atención.',
        accion: (db, ctx) => createTurn(db, ctx, { dni: '70000004', form: { tel: '999 000 104' }, sis: 'NO_ASEGURADO', urg: 'Dolor intenso' }),
        ui: { tipo: 'registrar', form: { tel: '999 000 104' }, nuevo: false },
      },
      ...triaje({ vitals: { ...NORMAL, pa: '128/82', fc: '112', t: '38.2' }, motivo: 'Dolor abdominal intenso desde la mañana' }),
      cita(),
      ...consulta({ notas: 'Dolor epigástrico intenso, abdomen blando, sin signos de abdomen agudo.', dx: ['K29.7'], meds: [med('Omeprazol 20 mg', '1 cápsula', 'en ayunas', 14)] }),
      {
        st: 'caj', quien: 'c.caja', min: 3, titulo: 'Paga en Caja al salir',
        texto: 'Caja lo tiene en «Por cobrar después». Paga S/ 20.00 en efectivo y recibe su boleta. Si se fuera sin pagar, la deuda quedaría registrada, pero su atención nunca se detuvo.',
        accion: (db, ctx, mem) => registerLatePayment(db, ctx, mem.id, { metodo: 'EFECTIVO', recibido: 20 }),
        ui: { tipo: 'cobrar', metodo: 'EFECTIVO', recibido: '20' },
      },
      alta('El turno queda atendido y pagado. En los indicadores cuenta como urgencia, con su espera medida desde que llegó.'),
    ],
  },
  {
    k: 'cumple-60', grupo: 'prioridad', icon: 'hourglass', titulo: 'Cumple 60 años hoy',
    resumen: 'El día de su cumpleaños ya es adulto mayor: el sistema le da atención preferente.',
    pasos: [
      buscar(CUMPLE.dni, 'Paciente nueva: se toman sus datos. Hoy cumple 60 años.'),
      { st: 'sis', quien: 'a.admision', min: 1, titulo: 'Verifica el seguro', texto: 'SIS activo: no paga.', ui: { tipo: 'sis' } },
      {
        st: 'adm', quien: 'a.admision', min: 2, titulo: 'Admisión genera el turno',
        texto: 'Admisión no marca nada a mano: con la fecha de nacimiento, el sistema calcula que hoy cumplió 60 años y marca «Atención preferente: adulto mayor». La edad se cuenta por calendario, igual que en la base de datos (corrección INC-07).',
        accion: (db, ctx) => createTurn(db, ctx, { dni: CUMPLE.dni, form: { ...CUMPLE, nac: cumpleHoy(ctx.now, 60) }, sis: 'ACTIVO' }),
        ui: (now) => ({ tipo: 'registrar', form: { ...CUMPLE, nac: cumpleHoy(now, 60) }, nuevo: true }),
      },
      ...triaje({ motivo: 'Dolor lumbar al levantarse' }),
      cita('En las listas de espera pasa antes que los pacientes de su misma prioridad que no tienen atención preferente (las urgencias siguen primero).'),
      ...consulta({ notas: 'Lumbalgia mecánica, sin irradiación.', dx: ['M54.5'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 5)] }),
      alta('La atención preferente queda en su turno. Un día antes, con 59 años, el mismo registro no habría sido preferente.'),
    ],
  },

  /* ---------- Reglas y datos ---------- */
  {
    k: 'atencion-abierta', grupo: 'reglas', icon: 'stethoscope', titulo: 'Llamar con una atención abierta',
    resumen: 'El médico intenta llamar a otro paciente sin cerrar la consulta actual: el sistema lo impide (CR-06).',
    pasos: [
      buscar('70000005', (db) => `${fullName(pacienteDe(db, '70000005'))} saca su turno. Detrás llega otro paciente que irá con el mismo médico.`),
      registrar('70000005', { tel: '999 000 105' }, 'ACTIVO', 'Con SIS pasa a triaje.'),
      {
        ...registrar('70000006', { tel: '999 000 106' }, 'ACTIVO', 'Turno del segundo paciente. También tiene SIS.'),
        titulo: 'Admisión genera el turno del segundo paciente', ui: undefined,
        guarda: (res, mem) => { mem.id2 = res.result.id; },
      },
      ...triaje({ motivo: 'Dolor de garganta' }),
      cita(),
      {
        st: 'enf', quien: 'e.triaje', min: 3, titulo: 'Triaje y cita del segundo paciente',
        texto: (db, mem) => `${mem.id2} pasa por triaje y recibe una cita más tarde con el mismo médico, ${medicoDe(db, mem.med)}.`,
        accion: enCadena(
          (db, ctx, mem) => callTurn(db, ctx, mem.id2),
          (db, ctx, mem) => startTriage(db, ctx, mem.id2),
          (db, ctx, mem) => saveTriage(db, ctx, mem.id2, { ...NORMAL, motivo: 'Dolor de cabeza' }, ''),
          (db, ctx, mem) => {
            const t = db.turns.find((x) => x.id === mem.id2 && isCurrent(x, ctx.now));
            const c = cuposLibres(db, mem.esp, ctx.now, { med: mem.med, dias: 0, except: turnKey(t) }).find((x) => x.at > mem.at);
            return assignCita(db, ctx, mem.id2, { esp: mem.esp, med: mem.med, at: c?.at });
          },
        ),
      },
      ...consulta({
        notas: 'Faringe congestiva, sin exudado.', dx: ['J06.9'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 3)],
        previo: [{
          st: 'med', quien: (mem) => mem.med, area: (mem) => mem.area, min: 5, rechazo: true, titulo: 'Intenta llamar al segundo paciente',
          texto: 'Con la consulta todavía abierta, el médico pulsa «Llamar» para el segundo paciente. El sistema no lo deja: primero debe cerrar o devolver la atención actual. Así un consultorio nunca tiene a dos pacientes a la vez.',
          accion: (db, ctx, mem) => callTurn(db, ctx, mem.id2),
        }],
      }),
      {
        st: 'med', quien: (mem) => mem.med, area: (mem) => mem.area, min: 1, titulo: 'Ahora sí llama al segundo paciente',
        texto: (db, mem) => `Con la atención cerrada, el consultorio queda libre y ${mem.id2} aparece en la pantalla de sala.`,
        accion: (db, ctx, mem) => callTurn(db, ctx, mem.id2),
      },
      alta('La regla vale igual en los módulos de triaje: una enfermera tampoco llama a otro paciente mientras tiene uno abierto.'),
    ],
  },
  {
    k: 'datos-invalidos', grupo: 'reglas', icon: 'clipboard', titulo: 'Datos mal ingresados',
    resumen: 'DNI corto, ficha incompleta, signos imposibles, receta sin diagnóstico: el sistema los rechaza.',
    pasos: [
      {
        st: 'adm', quien: 'a.admision', min: 1, rechazo: true, titulo: 'Escribe un DNI de 4 dígitos',
        texto: 'El DNI tiene 8 dígitos. Con un número incompleto el sistema no busca ni genera un turno.',
        accion: (db, ctx) => createTurn(db, ctx, { dni: '4600', form: DATOS, sis: 'ACTIVO' }),
      },
      buscar(DATOS.dni, 'Con el DNI completo, el sistema indica que es un paciente nuevo.'),
      {
        st: 'adm', quien: 'a.admision', min: 1, rechazo: true, titulo: 'Intenta generar el turno con la ficha vacía',
        texto: 'Nombres, apellidos, fecha de nacimiento y sexo son obligatorios: el sistema marca cada campo que falta y no abre la historia clínica.',
        accion: (db, ctx) => createTurn(db, ctx, { dni: DATOS.dni, form: { nom: '', ape: '', nac: '', sexo: '', tel: '' }, sis: 'ACTIVO' }),
      },
      {
        st: 'adm', quien: 'a.admision', min: 1, rechazo: true, titulo: 'Lo marca como gestante por error',
        texto: 'El paciente es varón: el sistema no acepta para él la atención preferente de gestante.',
        accion: (db, ctx) => createTurn(db, ctx, { dni: DATOS.dni, form: DATOS, sis: 'ACTIVO', pref: 'GESTANTE' }),
      },
      registrar(DATOS.dni, DATOS, 'ACTIVO', 'Con los datos corregidos se abre su historia clínica y se genera el turno.'),
      ...triaje().slice(0, 2),
      {
        st: 'enf', quien: 'e.triaje', min: 4, rechazo: true, titulo: 'Escribe una saturación de 150 %',
        texto: 'La saturación de oxígeno va de 50 a 100 %. El sistema marca el campo («SpO₂ entre 50 y 100») y no guarda el triaje.',
        accion: (db, ctx, mem) => saveTriage(db, ctx, mem.id, { ...NORMAL, spo2: '150', motivo: 'Tos con flema' }, ''),
        ui: { tipo: 'triaje', vitals: { ...NORMAL, spo2: '150' }, motivo: 'Tos con flema' },
      },
      { ...triaje({ motivo: 'Tos con flema' })[2], min: 1, titulo: 'Corrige la saturación y guarda', texto: 'Con 98 % el triaje se guarda y el sistema calcula la prioridad.' },
      cita(),
      ...consulta({
        notas: 'Tos productiva de 4 días, roncantes aislados. Bronquitis aguda.', dx: ['J20.9'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 3)],
        previo: [
          {
            st: 'med', quien: (mem) => mem.med, area: (mem) => mem.area, min: 6, rechazo: true, titulo: 'Intenta cerrar sin diagnóstico',
            texto: 'Toda atención necesita al menos un diagnóstico CIE-10: sin él, el sistema no cierra la atención ni emite la receta.',
            accion: (db, ctx, mem) => finishConsult(db, ctx, mem.id, { notas: 'Tos productiva de 4 días.', dx: [], meds: [], dest: 'Alta', destx: '' }),
          },
          {
            st: 'med', quien: (mem) => mem.med, area: (mem) => mem.area, min: 2, rechazo: true, titulo: 'Indica 45 días de reposo',
            texto: 'El descanso médico va de 1 a 30 días. El sistema pide corregirlo antes de cerrar.',
            accion: (db, ctx, mem) => finishConsult(db, ctx, mem.id, { notas: 'Tos productiva de 4 días.', dx: [[...cie('J20.9'), 'D']], meds: [], dest: 'Reposo médico', destx: '45' }),
          },
        ],
      }),
      alta('Cada rechazo mostró un mensaje claro, sin textos técnicos, y ninguno dejó datos guardados a medias.'),
    ],
  },

  /* ---------- Seguridad y acceso ---------- */
  {
    k: 'historia-protegida', grupo: 'seguridad', icon: 'scan', titulo: 'Historia clínica protegida',
    resumen: 'Otro médico no puede llamar a la paciente ni abrir su historia sin un motivo; todo queda en la auditoría.',
    pasos: [
      buscar('70000003', (db) => `${fullName(pacienteDe(db, '70000003'))} tiene historia en el centro. Al buscarla, la auditoría guarda la búsqueda con el DNI enmascarado (700•••••).`),
      registrar('70000003', { tel: '999 000 103' }, 'ACTIVO', 'Con SIS pasa a triaje. A sus 67 años tiene atención preferente.'),
      ...triaje({ motivo: 'Tos seca desde hace una semana' }),
      cita(),
      {
        st: 'med', quien: (mem) => otroMedico(mem.med), min: 2, rechazo: true, titulo: 'Otro médico intenta llamarla',
        texto: (db, mem) => `${medicoDe(db, otroMedico(mem.med))} pulsa «Llamar» sobre ${mem.id}. El sistema no lo deja: tiene cita con ${medicoDe(db, mem.med)} y solo su médico puede llamarla.`,
        accion: (db, ctx, mem) => callTurn(db, ctx, mem.id),
      },
      {
        st: 'med', quien: (mem) => otroMedico(mem.med), min: 1, rechazo: true, titulo: 'Intenta abrir su historia sin motivo',
        texto: 'Como hoy no la atiende, para abrir su historia clínica debe elegir un motivo. Sin motivo, el sistema no se la muestra.',
        accion: (db, ctx) => accesoJustificado(db, ctx, '70000003', ''),
      },
      {
        st: 'med', quien: (mem) => otroMedico(mem.med), min: 1, titulo: 'La abre con un motivo',
        texto: `Elige «${MOTIVOS_ACCESO_HC[1]}». Ahora puede leerla, y la auditoría guarda quién la abrió, cuándo y por qué.`,
        accion: (db, ctx) => accesoJustificado(db, ctx, '70000003', MOTIVOS_ACCESO_HC[1]),
      },
      ...consulta({ notas: 'Tos seca, pulmones limpios. Faringitis viral.', dx: ['J06.9'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 3)] }),
      alta('Jefatura puede revisar en la auditoría cada acceso a una historia clínica: los de su médico y los justificados.'),
    ],
  },
  {
    k: 'cobro-protegido', grupo: 'seguridad', icon: 'ticket', titulo: 'Cobro protegido',
    resumen: 'No pasa a triaje sin pagar, no se cobra con un medio inválido y no se cobra dos veces.',
    pasos: [
      buscar('70000004', (db) => `${fullName(pacienteDe(db, '70000004'))}, no asegurado, ya tiene historia.`),
      registrar('70000004', { tel: '999 000 104' }, 'NO_ASEGURADO', 'El turno queda «Pendiente de pago».'),
      {
        st: 'enf', quien: 'e.triaje', min: 2, rechazo: true, titulo: 'Enfermería intenta llamarlo antes del pago',
        texto: 'Con el pago pendiente, el turno no aparece en la lista de triaje y el sistema no deja llamarlo. Solo una urgencia pasa sin pagar.',
        accion: (db, ctx, mem) => callTurn(db, ctx, mem.id),
      },
      {
        st: 'caj', quien: 'c.caja', min: 2, rechazo: true, titulo: 'Caja intenta registrarlo como SIS',
        texto: 'El paciente no tiene seguro y «SIS» no es un medio de pago: el sistema solo acepta efectivo, tarjeta o billetera digital.',
        accion: (db, ctx, mem) => registerPayment(db, ctx, mem.id, { metodo: 'SIS' }),
      },
      {
        st: 'caj', quien: 'c.caja', min: 1, titulo: 'Cobra con Yape',
        texto: 'Se registra el pago y se emite la boleta con su número correlativo. El paciente pasa a la lista de triaje.',
        accion: (db, ctx, mem) => registerPayment(db, ctx, mem.id, { metodo: 'BILLETERA' }),
        ui: { tipo: 'cobrar', metodo: 'BILLETERA' },
      },
      {
        st: 'caj', quien: 'c.caja2', min: 1, rechazo: true, titulo: 'La otra caja intenta cobrarle de nuevo',
        texto: 'Desde la segunda caja se intenta cobrar el mismo turno. Ya está pagado: el sistema no emite una segunda boleta.',
        accion: (db, ctx, mem) => registerPayment(db, ctx, mem.id, { metodo: 'TARJETA' }),
      },
      ...triaje({ motivo: 'Dolor de cabeza y mareo' }),
      cita(),
      ...consulta({ notas: 'Cefalea tensional, examen neurológico normal.', dx: ['R51'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 3)] }),
      alta('Una sola boleta por atención: Caja la ve en su cuadre del día y Jefatura en los indicadores.'),
    ],
  },
  {
    k: 'identidad', grupo: 'seguridad', icon: 'idcard', titulo: 'Identidad del paciente',
    resumen: 'Por la web solo reserva quien sabe su DNI y su fecha de nacimiento, y nadie tiene dos turnos a la vez.',
    pasos: [
      reservaWeb({
        dni: '70000005', nac: '1990-01-01', rechazo: true, titulo: 'Alguien intenta reservar con su DNI',
        texto: 'Escribe el DNI de Ana, pero no sabe su fecha de nacimiento. El sistema responde con un mensaje general: no dice si el DNI existe ni muestra ningún dato.',
      }),
      reservaWeb({
        dni: '70000005', nac: '1994-09-30', titulo: 'Ana reserva su cita',
        texto: (db, mem) => `Con su DNI y su fecha de nacimiento reserva para hoy a las ${fmtHora(mem.at)} con ${medicoDe(db, mem.med)}.`,
      }),
      reservaWeb({
        dni: '70000005', nac: '1994-09-30', rechazo: true, titulo: 'Intenta reservar una segunda cita',
        texto: 'Solo se puede tener una cita o un turno a la vez: así nadie acapara los cupos.',
      }),
      {
        st: 'adm', quien: 'a.admision', min: 1, hasta: (mem) => mem.at - 30 * MIN, rechazo: true, titulo: 'Admisión intenta sacarle otro turno',
        texto: 'Al llegar, por error se le intenta generar un turno nuevo. El sistema avisa que ya tiene uno activo: el mismo paciente no aparece dos veces en la cola.',
        accion: (db, ctx) => createTurn(db, ctx, { dni: '70000005', form: { tel: '999 000 105' }, sis: 'ACTIVO' }),
      },
      { ...llegada('Admisión busca su cita en «Citados por llegar» y registra su llegada. Con SIS pasa a triaje.'), hasta: undefined },
      ...triaje({ motivo: 'Dolor de cabeza frecuente' }),
      ...consulta({ notas: 'Cefalea tensional episódica, examen neurológico normal.', dx: ['R51'], meds: [med('Paracetamol 500 mg', '1 tableta', 'cada 8 h', 3)] }),
      alta('La reserva fallida, la reserva válida y la llegada quedan en la auditoría con la hora y el canal (web o Admisión).'),
    ],
  },
];

/**
 * Ejecuta un escenario de principio a fin y devuelve una foto por paso:
 * { paso, n, quien, area, now, db, turno, paciente, toast, result, error, audit, conexion }.
 * Si el sistema responde distinto de lo previsto (por ejemplo, un día sin cupos), la simulación se detiene en
 * ese paso con `inesperado` y el motivo, en lugar de mostrar un resultado que no es el real.
 */
export function ejecutar(esc, base, reloj) {
  let db = base;
  let now = reloj;
  const mem = {};
  const fotos = [];
  for (const [n, paso] of esc.pasos.entries()) {
    now = Math.max(now + (paso.min ?? 2) * MIN, paso.hasta?.(mem) ?? 0);
    // Lo que escribe la simulación en vivo puede depender del día (por ejemplo, una fecha de nacimiento)
    const p = typeof paso.ui === 'function' ? { ...paso, ui: paso.ui(now) } : paso;
    const quien = db.users.find((u) => u.u === (typeof p.quien === 'function' ? p.quien(mem) : p.quien)) || null;
    // La enfermera trabaja en su módulo de triaje; el médico, en el consultorio de la cita
    const area = typeof p.area === 'function' ? p.area(mem) : quien?.role === 'enf' ? moduloTriaje(db.users, quien.u) : undefined;
    const ctx = { user: quien, area, now, ip: '' };
    let res = null;
    let error = null;
    if (p.accion) {
      try {
        res = p.accion(db, ctx, mem);
      } catch (e) {
        if (!(e instanceof DomainError)) throw e;
        error = e.message;
      }
    }
    const inesperado = (error && !p.rechazo) || (!error && p.rechazo);
    if (inesperado && !error) error = 'El sistema aceptó una acción que debía impedir.';
    let audit = [];
    if (inesperado) {
      res = null;
    } else if (res && p.falla) {
      error = p.falla === 'red' ? 'No hay conexión con el servidor.' : 'El servidor no respondió (error 503).';
    } else if (res) {
      db = applyChanges(db, res.changes);
      audit = res.changes.audit || [];
      if (!mem.id && res.result?.id && res.result.dni) mem.id = res.result.id;
      p.guarda?.(res, mem);
    }
    const turno = mem.id ? turnoDe(db, mem, now) : null;
    fotos.push({
      paso: p, n, quien, area: ctx.area, now, db, turno, inesperado,
      paciente: turno ? pacienteDe(db, turno.dni) : null,
      texto: typeof p.texto === 'function' ? p.texto(db, mem, now) : p.texto,
      toast: res && !p.falla ? res.toast : null,
      result: res && !p.falla ? res.result : null,
      error, audit,
      conexion: p.falla === 'red' || p.conexion === 'red' ? 'red' : p.falla === 'servidor' ? 'servidor' : p.conexion === 'sis' ? 'sis' : 'ok',
      sala: turno?.calledAt === now ? `${turno.id} → ${turno.dest}` : null,
      cita: turno?.cita ? `${fmtHora(turno.cita.at)} con ${medicoDe(db, turno.cita.med)} (${turno.cita.area})${turno.cita.sobre ? ', sobrecupo' : ''}` : null,
    });
    if (inesperado) break;
  }
  return fotos;
}
