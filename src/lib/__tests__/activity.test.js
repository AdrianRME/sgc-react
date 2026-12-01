import { describe, it, expect } from 'vitest';
import { diffEvents } from '../activity.js';

// Avisos del centro de notificaciones: salen de comparar dos cargas de datos seguidas
const T0 = new Date(2026, 9, 12, 9, 0).getTime();
const base = { id: 'TR-005', t0: T0, dni: '70000005', adm: 'a.admision' };
const db = (...turns) => ({ turns, thresholds: [] });
const yo = (u, role) => ({ u, role });

describe('avisos por rol', () => {
  it('Caja se entera del turno nuevo por cobrar, pero no del que ella misma generó', () => {
    const antes = db();
    const despues = db({ ...base, state: 'PENDIENTE_PAGO' });
    expect(diffEvents(antes, despues, yo('c.caja', 'caj')).map((e) => e.k)).toEqual(['cobro']);
    expect(diffEvents(antes, despues, yo('a.admision', 'caj'))).toEqual([]);
    expect(diffEvents(antes, despues, yo('m.consulta', 'med'))).toEqual([]);
  });

  it('un triaje crítico avisa a Admisión para la cita y a Jefatura como crítico', () => {
    const antes = db({ ...base, state: 'EN_TRIAJE' });
    const despues = db({ ...base, state: 'PENDIENTE_CITA', prio: 'CRITICA', enf: 'e.triaje' });
    const adm = diffEvents(antes, despues, yo('a.admision2', 'adm'));
    expect(adm).toHaveLength(1);
    expect(adm[0]).toMatchObject({ k: 'cita', tone: 'crit' });
    expect(adm[0].text).toMatch(/prioridad crítica/);
    expect(diffEvents(antes, despues, yo('j.jefatura', 'jef')).map((e) => e.k)).toEqual(['critico']);
  });

  it('el aviso de consulta solo le llega al médico de la cita', () => {
    const cita = { med: 'm.consulta', at: T0 + 30 * 60_000, by: 'a.admision' };
    const antes = db({ ...base, state: 'CITADO', cita });
    const despues = db({ ...base, state: 'EN_ESPERA_CONSULTA', cita, prio: 'NORMAL' });
    expect(diffEvents(antes, despues, yo('m.consulta', 'med')).map((e) => e.k)).toEqual(['consulta']);
    expect(diffEvents(antes, despues, yo('m.cardio', 'med'))).toEqual([]);
  });

  it('avisa a Enfermería y Consulta cuando Jefatura cambia los umbrales', () => {
    const antes = { turns: [], thresholds: [{ since: T0 - 1000, vals: {} }] };
    const despues = { turns: [], thresholds: [{ since: T0 - 1000, vals: {} }, { since: T0, vals: {} }] };
    expect(diffEvents(antes, despues, yo('e.triaje', 'enf')).map((e) => e.k)).toEqual(['umbrales']);
    expect(diffEvents(antes, despues, yo('c.caja', 'caj'))).toEqual([]);
  });

  it('sin datos previos o sin usuario no inventa avisos', () => {
    expect(diffEvents(null, db(), yo('c.caja', 'caj'))).toEqual([]);
    expect(diffEvents(db(), db(), null)).toEqual([]);
  });
});
