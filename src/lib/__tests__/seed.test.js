import { describe, it, expect } from 'vitest';
import { buildSeed } from '../seed.js';
import { ROLES, STATE, roleFromUsername } from '../constants.js';
import { turnKey } from '../clinical.js';

// Los datos de demostración son los que usan el modo visita y las pruebas con usuarios: deben ser coherentes
const NOW = new Date(2026, 9, 12, 9, 10).getTime();
const db = buildSeed(NOW);

describe('integridad de los datos de demostración', () => {
  it('los DNI son ficticios, de 8 dígitos y sin repetir', () => {
    const dnis = db.patients.map((p) => p.dni);
    expect(new Set(dnis).size).toBe(dnis.length);
    dnis.forEach((d) => expect(d).toMatch(/^7[01]\d{6}$/));
  });

  it('cada historia clínica es única', () => {
    const hcs = db.patients.map((p) => p.hc);
    expect(new Set(hcs).size).toBe(hcs.length);
    hcs.forEach((h) => expect(h).toMatch(/^HC-\d{6}$/));
  });

  it('cada usuario tiene el prefijo de su rol y no se repite', () => {
    const us = db.users.map((u) => u.u);
    expect(new Set(us).size).toBe(us.length);
    db.users.forEach((u) => {
      expect(ROLES[u.role], u.u).toBeTruthy();
      expect(roleFromUsername(u.u)).toBe(u.role);
    });
    expect(db.users.some((u) => u.role === 'jef' && u.on)).toBe(true);
  });

  it('cada turno apunta a un paciente existente y está en un estado válido', () => {
    const dnis = new Set(db.patients.map((p) => p.dni));
    db.turns.forEach((t) => {
      expect(dnis.has(t.dni), `${t.id} sin paciente`).toBe(true);
      expect(STATE[t.state], `${t.id}: ${t.state}`).toBeTruthy();
    });
    const claves = db.turns.map(turnKey);
    expect(new Set(claves).size).toBe(claves.length);
  });

  it('las citas son de médicos que existen y las atenciones cerradas tienen receta y diagnóstico', () => {
    const meds = new Set(db.users.filter((u) => u.role === 'med').map((u) => u.u));
    db.turns.filter((t) => t.cita).forEach((t) => expect(meds.has(t.cita.med), `${t.id}`).toBe(true));
    db.turns.filter((t) => t.state === 'ATENDIDO').forEach((t) => {
      expect(t.consult?.rec, t.id).toMatch(/^REC-\d{4}-\d{6}$/);
      expect(t.consult.dx.length, t.id).toBeGreaterThan(0);
    });
  });

  it('no hay pagos con montos negativos ni boletas repetidas', () => {
    const comps = db.turns.map((t) => t.pago?.comp).filter(Boolean);
    expect(new Set(comps).size).toBe(comps.length);
    db.turns.filter((t) => t.pago).forEach((t) => expect(t.pago.monto).toBeGreaterThanOrEqual(0));
  });

  it('se construye igual para la misma hora', () => {
    const otra = buildSeed(NOW);
    expect(otra.turns.map((t) => `${t.id}:${t.state}`)).toEqual(db.turns.map((t) => `${t.id}:${t.state}`));
  });
});
