import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTIVE_STATES } from '../constants.js';
import { turnKey } from '../clinical.js';
import { toFacts } from '../analytics.js';
import { startOfDay } from '../format.js';
import { modeloEspera } from '../ml.js';
import { buildSeed } from '../seed.js';
import { applyChanges } from '../../data/merge.js';
import { DIAS_ATRAS, cargaMLHecha, cargarPacientesML, marcarCargaML, ultimaCargaML } from '../cargaML.js';

// Un martes a media mañana: hay pacientes de hoy y semanas de historia
const NOW = new Date(2026, 9, 27, 10, 30).getTime();
const db = buildSeed(NOW);
const ctx = { user: db.users.find((u) => u.u === 'j.jefatura'), now: NOW, ip: '' };
const num = (id) => +id.slice(3);

describe('carga de pacientes para mostrar el ML (modo visita)', () => {
  const r = cargarPacientesML(db, ctx, { lote: 1 });
  const { patients, turns } = r.changes;
  const despues = applyChanges(db, r.changes);

  it('agrega pacientes de hoy, algunos todavía en espera, y una parte de los días anteriores', () => {
    expect(r.result.hoy).toBeGreaterThan(5);
    expect(r.result.esperando).toBeGreaterThan(0);
    expect(r.result.antes).toBeGreaterThan(20);
    expect(r.result.total).toBe(turns.length);
    const hoy = startOfDay(NOW);
    turns.forEach((t) => {
      expect(t.t0).toBeLessThanOrEqual(NOW);
      expect(t.t0).toBeGreaterThanOrEqual(startOfDay(NOW - (DIAS_ATRAS + 1) * 86_400_000));
      // En los días pasados solo entran turnos ya cerrados
      if (t.t0 < hoy) expect(ACTIVE_STATES).not.toContain(t.state);
    });
    expect(r.changes.audit).toEqual([expect.objectContaining({ a: 'CARGA_ML', u: 'j.jefatura' })]);
    expect(r.toast[1]).toMatch(/Predicción con ML/);
  });

  it('no repite pacientes, historias, turnos, boletas ni recetas', () => {
    const dnis = new Set(db.patients.map((p) => p.dni));
    patients.forEach((p) => {
      expect(dnis.has(p.dni), p.dni).toBe(false);
      expect(p.dni).toMatch(/^72\d{6}$/);
    });
    const hcs = despues.patients.map((p) => p.hc);
    expect(new Set(hcs).size).toBe(hcs.length);
    expect(despues.turns.length).toBe(db.turns.length + turns.length);
    expect(new Set(despues.turns.map(turnKey)).size).toBe(despues.turns.length);
    const comps = despues.turns.map((t) => t.pago?.comp).filter(Boolean);
    expect(new Set(comps).size).toBe(comps.length);
    const recs = despues.turns.map((t) => t.consult?.rec).filter(Boolean);
    expect(new Set(recs).size).toBe(recs.length);
    // Cada turno nuevo apunta a un paciente que existe
    const todos = new Set(despues.patients.map((p) => p.dni));
    turns.forEach((t) => expect(todos.has(t.dni)).toBe(true));
  });

  it('los turnos de hoy siguen la numeración del día y los pasados usan el bloque de la carga', () => {
    const hoy = startOfDay(NOW);
    const maxPrevio = Math.max(...db.turns.filter((t) => t.t0 >= hoy || ACTIVE_STATES.includes(t.state)).map((t) => num(t.id)));
    const deHoy = turns.filter((t) => t.t0 >= hoy).map((t) => num(t.id));
    expect(Math.min(...deHoy)).toBe(maxPrevio + 1);
    expect(new Set(deHoy).size).toBe(deHoy.length);
    turns.filter((t) => t.t0 < hoy).forEach((t) => expect(num(t.id)).toBeGreaterThan(500));
    // La segunda carga usa otro bloque
    const r2 = cargarPacientesML(despues, { ...ctx, now: NOW + 86_400_000 }, { lote: 2 });
    r2.changes.turns.filter((t) => t.t0 < startOfDay(NOW + 86_400_000)).forEach((t) => expect(num(t.id)).toBeGreaterThan(600));
  });

  it('el modelo de espera se vuelve a entrenar con más datos', () => {
    const antes = modeloEspera(toFacts(db.turns, db.patients), NOW);
    const ahora = modeloEspera(toFacts(despues.turns, despues.patients), NOW);
    expect(ahora.n.train + ahora.n.test).toBeGreaterThan(antes.n.train + antes.n.test);
    expect(ahora.mae).toBeGreaterThan(0);
  });
});

describe('límite de una carga al día', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('recuerda el día de la última carga y vuelve a permitirla al día siguiente', () => {
    const datos = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => datos.get(k) ?? null, setItem: (k, v) => datos.set(k, String(v)) });
    expect(ultimaCargaML()).toBeNull();
    expect(cargaMLHecha(null, '2026-12-02')).toBe(false);
    marcarCargaML({ dia: '2026-12-02', lote: 1, total: 80 });
    expect(ultimaCargaML()).toMatchObject({ dia: '2026-12-02', lote: 1 });
    expect(cargaMLHecha(ultimaCargaML(), '2026-12-02')).toBe(true);
    expect(cargaMLHecha(ultimaCargaML(), '2026-12-03')).toBe(false);
  });

  it('sin almacenamiento no se cae', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('bloqueado'); }, setItem: () => { throw new Error('bloqueado'); } });
    expect(ultimaCargaML()).toBeNull();
    expect(() => marcarCargaML({ dia: '2026-12-02' })).not.toThrow();
  });
});
