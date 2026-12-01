import { describe, it, expect } from 'vitest';
import { DEMO_USERS, STAFF, generateHistory, medico, rng } from '../seedHistory.js';

// Historia simulada de semanas anteriores: alimenta el tablero de Jefatura y el entrenamiento del modelo de ML
const NOW = new Date(2026, 9, 12, 9, 10).getTime();

describe('historia simulada para indicadores y aprendizaje automático', () => {
  it('el generador aleatorio es repetible con la misma semilla', () => {
    const a = rng(2026); const b = rng(2026); const c = rng(7);
    const sa = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(sa);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(sa);
    const r = rng(1);
    for (let i = 0; i < 50; i++) {
      const x = r.between(10, 20, 1);
      expect(x).toBeGreaterThanOrEqual(10);
      expect(x).toBeLessThanOrEqual(20);
    }
    expect(['a', 'b']).toContain(r.pick(['a', 'b']));
    expect(r.weighted([['x', 0], ['y', 1]])).toBe('y');
    sa.forEach((x) => { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(1); });
  });

  it('genera atenciones solo en el pasado y con las etapas en orden', () => {
    const h = generateHistory({ now: NOW, days: 14, todayUntil: NOW });
    const turns = h.turns ?? h;
    expect(turns.length).toBeGreaterThan(50);
    turns.forEach((t) => {
      expect(t.t0).toBeLessThanOrEqual(NOW);
      if (t.tPago) expect(t.tPago).toBeGreaterThanOrEqual(t.t0);
      if (t.tTriSave && t.tPago) expect(t.tTriSave).toBeGreaterThanOrEqual(t.tPago);
    });
  });

  it('la misma semilla produce la misma historia', () => {
    const a = generateHistory({ now: NOW, days: 7, todayUntil: NOW, seed: 11 });
    const b = generateHistory({ now: NOW, days: 7, todayUntil: NOW, seed: 11 });
    const ids = (h) => (h.turns ?? h).map((t) => `${t.id}:${t.t0}:${t.state}`);
    expect(ids(a)).toEqual(ids(b));
  });

  it('el personal de la historia existe entre los usuarios de demostración', () => {
    const us = new Set(DEMO_USERS.map((u) => u.u));
    STAFF.forEach((u) => expect(us.has(u), u).toBe(true));
    const m = medico('m.consulta');
    expect(m?.u ?? m?.n).toBeTruthy();
  });
});
