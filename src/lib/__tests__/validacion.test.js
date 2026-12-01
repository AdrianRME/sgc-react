import { describe, it, expect } from 'vitest';
import { buildSeed } from '../seed.js';
import { applyChanges } from '../../data/merge.js';
import { moduloTriaje } from '../constants.js';
import { validateVitals } from '../clinical.js';
import {
  accesoJustificado, callTurn, createTurn, createUser, finishConsult, registerPayment, returnToQueue, saveTriage, startConsult,
  startTriage, validatePatientForm,
} from '../../store/actions.js';

/**
 * Pruebas de validación de datos de entrada: cada regla rechaza el dato inválido con un mensaje que el personal
 * entiende (sin «undefined», «null» ni errores técnicos) y deja pasar el dato válido.
 */
// Lunes 12 de octubre de 2026, 09:10
const NOW = new Date(2026, 9, 12, 9, 10).getTime();

function escenario() {
  let db = buildSeed(NOW);
  const u = (x) => db.users.find((y) => y.u === x);
  const ctx = (user, area = 'Consultorio 1') => ({ user: u(user), area, now: NOW, ip: '-' });
  const step = (fn, c, ...a) => {
    const r = fn(db, c, ...a);
    db = applyChanges(db, r.changes);
    return r;
  };
  return { get db() { return db; }, set db(v) { db = v; }, u, ctx, step };
}

/** El error debe ser del dominio y legible: nada de textos técnicos. */
function rechaza(fn, patron) {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  expect(err, 'debía rechazar el dato').not.toBeNull();
  expect(err.message).toMatch(patron);
  expect(err.message).not.toMatch(/undefined|null|NaN|\[object|TypeError|Error:/);
}

const formOk = { nom: 'Rosa', ape: 'Quispe Mamani', nac: '1990-05-10', sexo: 'F', tel: '987654321' };

describe('Admisión: datos del paciente y del turno', () => {
  it('el formulario del paciente exige nombres, apellidos y una fecha de nacimiento posible', () => {
    expect(validatePatientForm(formOk)).toEqual({});
    expect(validatePatientForm({ ...formOk, nom: '  ', ape: '' })).toMatchObject({ nom: 'Obligatorio', ape: 'Obligatorio' });
    expect(validatePatientForm({ ...formOk, nac: '' }).nac).toBe('Obligatorio');
    expect(validatePatientForm({ ...formOk, nac: '2099-01-01' }).nac).toMatch(/no puede ser futura/);
    expect(validatePatientForm({ ...formOk, nac: '1890-01-01' }).nac).toMatch(/Revise la fecha/);
  });

  it('el teléfono es opcional, pero si se escribe solo admite números', () => {
    expect(validatePatientForm({ ...formOk, tel: '' })).toEqual({});
    expect(validatePatientForm({ ...formOk, tel: '+51 987 654 321' })).toEqual({});
    expect(validatePatientForm({ ...formOk, tel: '98765abc' }).tel).toMatch(/Solo números/);
    expect(validatePatientForm({ ...formOk, tel: '123' }).tel).toMatch(/6 a 15/);
  });

  it('el DNI debe tener exactamente 8 dígitos', () => {
    const s = escenario();
    for (const dni of ['1234567', '123456789', 'ABCDEFGH', '7000 001', '']) {
      rechaza(() => createTurn(s.db, s.ctx('a.admision'), { dni, form: formOk, sis: 'ACTIVO' }), /8 dígitos/);
    }
  });

  it('no deja dos turnos activos para el mismo paciente ni un paciente nuevo con datos incompletos', () => {
    const s = escenario();
    // 70000004 ya tiene un turno pendiente de pago
    rechaza(() => createTurn(s.db, s.ctx('a.admision'), { dni: '70000004', form: {}, sis: 'NO_ASEGURADO' }), /ya tiene el turno TR-\d{3} activo/);
    rechaza(() => createTurn(s.db, s.ctx('a.admision'), { dni: '79999991', form: { ...formOk, ape: '' }, sis: 'ACTIVO' }), /Complete correctamente/);
  });

  it('valida la urgencia y la atención preferente', () => {
    const s = escenario();
    rechaza(() => createTurn(s.db, s.ctx('a.admision'), { dni: '79999992', form: formOk, sis: 'ACTIVO', urg: 'Dolor de muela' }), /signo de alarma/);
    rechaza(() => createTurn(s.db, s.ctx('a.admision'), { dni: '79999993', form: formOk, sis: 'ACTIVO', pref: 'VIP' }), /preferente no válida/);
    rechaza(() => createTurn(s.db, s.ctx('a.admision'), { dni: '79999994', form: { ...formOk, sexo: 'M' }, sis: 'ACTIVO', pref: 'GESTANTE' }), /mujer/);
  });

  it('con datos válidos genera el turno: con SIS pasa a triaje y sin seguro espera en Caja', () => {
    const s = escenario();
    const sis = s.step(createTurn, s.ctx('a.admision'), { dni: '79999995', form: formOk, sis: 'ACTIVO' }).result;
    expect(sis.state).toBe('EN_ESPERA_TRIAJE');
    expect(sis.id).toMatch(/^TR-\d{3}$/);
    const sinSeguro = s.step(createTurn, s.ctx('a.admision'), { dni: '79999996', form: { ...formOk, nom: 'Luis', sexo: 'M' }, sis: 'NO_ASEGURADO' }).result;
    expect(sinSeguro.state).toBe('PENDIENTE_PAGO');
    expect(sinSeguro.id).not.toBe(sis.id);
  });
});

describe('Caja: cobro de la consulta', () => {
  const pendiente = (db) => db.turns.find((t) => t.state === 'PENDIENTE_PAGO');

  it('rechaza medios de pago inválidos y montos que no cubren la tarifa', () => {
    const s = escenario();
    const t = pendiente(s.db);
    rechaza(() => registerPayment(s.db, s.ctx('c.caja'), t.id, { metodo: 'SIS' }), /medio de pago/);
    rechaza(() => registerPayment(s.db, s.ctx('c.caja'), t.id, { metodo: 'CHEQUE' }), /medio de pago/);
    rechaza(() => registerPayment(s.db, s.ctx('c.caja'), t.id, { metodo: 'EFECTIVO', recibido: '10' }), /no cubre la tarifa de S\/ 20\.00/);
    rechaza(() => registerPayment(s.db, s.ctx('c.caja'), t.id, { metodo: 'EFECTIVO', recibido: 'veinte' }), /no cubre/);
  });

  it('con un pago válido emite la boleta y no permite cobrar dos veces el mismo turno', () => {
    const s = escenario();
    const t = pendiente(s.db);
    const r = s.step(registerPayment, s.ctx('c.caja'), t.id, { metodo: 'EFECTIVO', recibido: '50' });
    expect(r.result.pago.comp).toMatch(/^B001-\d{6}$/);
    expect(r.result.state).toBe('EN_ESPERA_TRIAJE');
    rechaza(() => registerPayment(s.db, s.ctx('c.caja'), t.id, { metodo: 'TARJETA' }), /no tiene un pago pendiente/);
  });
});

describe('Triaje: signos vitales', () => {
  const ok = { pa: '120/80', fc: '80', fr: '18', t: '36.8', spo2: '97', peso: '65', talla: '1.62', motivo: 'Tos y fiebre' };

  it('acepta signos vitales normales y marca cada campo fuera de rango', () => {
    expect(validateVitals(ok)).toEqual({});
    const e = validateVitals({ ...ok, fc: '300', fr: '2', t: '50', spo2: '120', peso: '0', talla: '3' });
    expect(Object.keys(e).sort()).toEqual(['fc', 'fr', 'peso', 'spo2', 't', 'talla']);
    expect(e.spo2).toBe('SpO₂ entre 50 y 100');
  });

  it('revisa el formato de la presión arterial y que la diastólica sea menor', () => {
    expect(validateVitals({ ...ok, pa: '120-80' }).pa).toBe('Formato 120/80');
    expect(validateVitals({ ...ok, pa: '80/120' }).pa).toMatch(/diastólica debe ser menor/);
    expect(validateVitals({ ...ok, pa: '300/100' }).pa).toMatch(/Sistólica 50–260/);
    expect(validateVitals({ ...ok, pa: '' }).pa).toBe('Obligatorio');
  });

  it('exige el motivo de consulta y no deja campos vacíos', () => {
    expect(validateVitals({ ...ok, motivo: '   ' }).motivo).toMatch(/motivo de consulta/);
    expect(validateVitals({ ...ok, fc: '' }).fc).toBe('Obligatorio');
    expect(validateVitals({ ...ok, t: 'abc' }).t).toMatch(/Temp\. entre 30 y 45/);
  });

  it('no guarda un triaje con datos inválidos y sí uno correcto', () => {
    const s = escenario();
    const t = s.db.turns.find((x) => x.state === 'EN_ESPERA_TRIAJE');
    const area = moduloTriaje(s.db.users, 'e.triaje');
    s.step(callTurn, s.ctx('e.triaje', area), t.id);
    s.step(startTriage, s.ctx('e.triaje', area), t.id);
    rechaza(() => saveTriage(s.db, s.ctx('e.triaje', area), t.id, { ...ok, spo2: '150' }, ''), /Revise los signos vitales/);
    const r = s.step(saveTriage, s.ctx('e.triaje', area), t.id, ok, '');
    expect(['PENDIENTE_CITA', 'EN_ESPERA_CONSULTA']).toContain(r.result?.state ?? s.db.turns.find((x) => x.id === t.id).state);
  });
});

describe('Consulta: cierre de la atención', () => {
  function enConsulta() {
    const s = escenario();
    const t = s.db.turns.find((x) => x.dni === '70000002' && x.state === 'LLAMADO_CONSULTA');
    for (const x of s.db.turns.filter((y) => y.state === 'EN_CONSULTA' && y.dest === 'Consultorio 1')) s.step(returnToQueue, s.ctx('m.consulta'), x.id);
    s.step(startConsult, s.ctx('m.consulta'), t.id);
    return { s, t };
  }
  const form = { notas: 'Fiebre de dos días.', dx: [['J06.9', 'Infección aguda de vías respiratorias superiores', 'D']], meds: [], dest: 'Alta', destx: '' };
  const amoxi = { n: 'Amoxicilina 500 mg', dosis: '1 tableta', frec: 'cada 8 h', dias: '7', cant: '' };

  it('exige anamnesis y al menos un diagnóstico CIE-10', () => {
    const { s, t } = enConsulta();
    rechaza(() => finishConsult(s.db, s.ctx('m.consulta'), t.id, { ...form, notas: '  ' }), /anamnesis/);
    rechaza(() => finishConsult(s.db, s.ctx('m.consulta'), t.id, { ...form, dx: [] }), /diagnóstico CIE-10/);
  });

  it('revisa la receta, los días de reposo y el destino de la derivación', () => {
    const { s, t } = enConsulta();
    rechaza(() => finishConsult(s.db, s.ctx('m.consulta'), t.id, { ...form, meds: [{ ...amoxi, dosis: '' }] }), /dosis y frecuencia/);
    rechaza(() => finishConsult(s.db, s.ctx('m.consulta'), t.id, { ...form, meds: [{ ...amoxi, dias: '120' }] }), /entre 1 y 90 días/);
    rechaza(() => finishConsult(s.db, s.ctx('m.consulta'), t.id, { ...form, dest: 'Reposo médico', destx: '0' }), /días de reposo \(1 a 30\)/);
    rechaza(() => finishConsult(s.db, s.ctx('m.consulta'), t.id, { ...form, dest: 'Reposo médico', destx: '45' }), /días de reposo/);
    rechaza(() => finishConsult(s.db, s.ctx('m.consulta'), t.id, { ...form, dest: 'Derivación a hospital', destx: ' ' }), /establecimiento de destino/);
  });

  it('detiene una receta que choca con la alergia registrada y la permite solo con confirmación auditada', () => {
    const { s, t } = enConsulta();
    s.db = applyChanges(s.db, { patients: [{ ...s.db.patients.find((p) => p.dni === t.dni), alg: 'Penicilina' }] });
    rechaza(() => finishConsult(s.db, s.ctx('m.consulta'), t.id, { ...form, meds: [amoxi] }), /Alergia registrada \(Penicilina\)/);
    const r = finishConsult(s.db, s.ctx('m.consulta'), t.id, { ...form, meds: [amoxi], allergyOverride: true });
    expect(r.changes.audit.map((a) => a.a)).toContain('ALERGIA_CONFIRMADA');
    expect(r.changes.turns[0].consult.rec).toMatch(/^REC-2026-\d{6}$/);
  });
});

describe('Historias y usuarios', () => {
  it('el acceso a una historia ajena exige un motivo de la lista', () => {
    const s = escenario();
    rechaza(() => accesoJustificado(s.db, s.ctx('m.cardio'), '70000001', 'Curiosidad'), /motivo del acceso/);
    rechaza(() => accesoJustificado(s.db, s.ctx('m.cardio'), '79999999', 'Auditoría médica autorizada'), /Paciente no encontrado/);
    expect(accesoJustificado(s.db, s.ctx('m.cardio'), '70000001', 'Auditoría médica autorizada').changes.audit[0].a).toBe('HC_CONSULTADA');
  });

  it('las cuentas nuevas validan el formato del usuario y de la colegiatura', () => {
    const s = escenario();
    const c = s.ctx('j.jefatura');
    rechaza(() => createUser(s.db, c, { u: 'e.Ana Gil', n: 'Ana Gil', role: 'enf', col: '' }), /4 a 20 caracteres/);
    rechaza(() => createUser(s.db, c, { u: 'e.gil', n: '  ', role: 'enf', col: '' }), /nombre completo/);
    rechaza(() => createUser(s.db, c, { u: 'e.gil', n: 'Ana Gil', role: 'enf', col: 'CEP-12' }), /CEP-00000/);
    rechaza(() => createUser(s.db, c, { u: 'a.admision', n: 'Otra persona', role: 'adm', col: '' }), /ya existe/);
    expect(createUser(s.db, c, { u: 'e.gil', n: 'Ana Gil', role: 'enf', col: 'CEP-12345' }).result.u).toBe('e.gil');
  });
});
