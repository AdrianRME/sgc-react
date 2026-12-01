import { describe, it, expect } from 'vitest';
import {
  CIE, DESTINOS, GUIDE, MEDS, METODOS_PAGO, MOTIVOS_ACCESO_HC, PRIO, ROLES, SIGNOS_ALARMA, TARIFA_CONSULTA,
  TH_DEFAULT, TRIAGE_MODULES, WAIT_TARGET, moduloTriaje, modulosTriaje, roleFromUsername,
} from '../constants.js';
import { validateThresholds } from '../clinical.js';

describe('catálogos y reglas fijas del sistema', () => {
  it('cada rol tiene prefijo único, guía y al menos una sección', () => {
    const prefijos = Object.values(ROLES).map((r) => r.prefix);
    expect(new Set(prefijos).size).toBe(prefijos.length);
    for (const [k, r] of Object.entries(ROLES)) {
      expect(r.sections.length).toBeGreaterThan(0);
      expect(GUIDE[k], `guía del rol ${k}`).toBeTruthy();
      expect(roleFromUsername(`${r.prefix}prueba`)).toBe(k);
    }
  });

  it('el catálogo CIE-10 y los medicamentos no tienen duplicados', () => {
    const codigos = CIE.map((c) => c[0]);
    expect(new Set(codigos).size).toBe(codigos.length);
    codigos.forEach((c) => expect(c).toMatch(/^[A-Z]\d{2}(\.\d{1,2})?$/));
    const meds = MEDS.map((m) => m.n);
    expect(new Set(meds).size).toBe(meds.length);
  });

  it('los tiempos objetivo van de la prioridad más urgente a la menos urgente', () => {
    expect(Object.keys(PRIO)).toEqual(['CRITICA', 'PRIORITARIA', 'NORMAL']);
    expect(WAIT_TARGET.CRITICA).toBeLessThan(WAIT_TARGET.PRIORITARIA);
    expect(WAIT_TARGET.PRIORITARIA).toBeLessThan(WAIT_TARGET.NORMAL);
  });

  it('los umbrales clínicos de fábrica son coherentes', () => {
    expect(validateThresholds(TH_DEFAULT)).toEqual([]);
  });

  it('cobro, destinos y motivos están completos', () => {
    expect(TARIFA_CONSULTA).toBeGreaterThan(0);
    expect(Object.keys(METODOS_PAGO)).toEqual(expect.arrayContaining(['EFECTIVO', 'TARJETA', 'BILLETERA', 'SIS']));
    expect(DESTINOS).toEqual(['Alta', 'Reposo médico', 'Derivación a hospital']);
    expect(MOTIVOS_ACCESO_HC.length).toBeGreaterThanOrEqual(3);
    expect(SIGNOS_ALARMA.length).toBeGreaterThanOrEqual(5);
  });

  it('reparte a las enfermeras en módulos de triaje', () => {
    const users = [{ u: 'e.b', role: 'enf', on: true }, { u: 'e.a', role: 'enf', on: true }, { u: 'e.c', role: 'enf', on: false }];
    expect(moduloTriaje(users, 'e.a')).toBe(TRIAGE_MODULES[0]);
    expect(moduloTriaje(users, 'e.b')).toBe(TRIAGE_MODULES[1]);
    expect(moduloTriaje(users, 'e.b', TRIAGE_MODULES[3])).toBe(TRIAGE_MODULES[3]);
    expect(modulosTriaje(users)).toBe(2);
    expect(modulosTriaje([])).toBe(1);
  });
});
