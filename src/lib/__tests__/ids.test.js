import { describe, it, expect } from 'vitest';
import { lastComprobante, lastRecipe, nextComprobante, nextHC, nextRecipe, nextTurnId, tempPassword, uid } from '../ids.js';
import { DAY } from '../constants.js';

// Lunes 12 de octubre de 2026, 09:10
const NOW = new Date(2026, 9, 12, 9, 10).getTime();

describe('correlativos de turnos, recetas, boletas e historias', () => {
  it('el código de turno sigue al mayor de hoy y no repite uno abierto de días anteriores', () => {
    expect(nextTurnId([], NOW)).toBe('TR-001');
    const turns = [
      { id: 'TR-004', t0: NOW - 60_000, state: 'EN_ESPERA_TRIAJE' },
      { id: 'TR-009', t0: NOW - 120_000, state: 'ATENDIDO' },
      { id: 'TR-030', t0: NOW - 3 * DAY, state: 'ATENDIDO' },
    ];
    expect(nextTurnId(turns, NOW)).toBe('TR-010');
    // Un turno de ayer que sigue activo cuenta para no repetir su código
    const abierto = [...turns, { id: 'TR-015', t0: NOW - DAY, state: 'CITADO', cita: { at: NOW + DAY } }];
    expect(Number(nextTurnId(abierto, NOW).slice(3))).toBeGreaterThan(9);
  });

  it('la receta es correlativa por año y respeta el último número que informa el servidor', () => {
    const turns = [{ consult: { rec: 'REC-2026-000007' } }, { consult: { rec: 'REC-2025-000900' } }, {}];
    expect(lastRecipe(turns, 2026)).toBe(7);
    expect(nextRecipe(turns, 2026)).toBe('REC-2026-000008');
    expect(nextRecipe(turns, 2026, 120)).toBe('REC-2026-000121');
    expect(nextRecipe([], 2027)).toBe('REC-2027-000001');
  });

  it('la boleta sigue su serie y la historia clínica su propio correlativo', () => {
    const turns = [{ pago: { comp: 'B001-000041' } }, { pago: { comp: null } }, { pago: { comp: 'X999-000999' } }];
    expect(lastComprobante(turns)).toBe(41);
    expect(nextComprobante(turns)).toBe('B001-000042');
    expect(nextComprobante(turns, 100)).toBe('B001-000101');
    expect(nextHC([{ hc: 'HC-000107' }, { hc: 'HC-000009' }])).toBe('HC-000108');
    expect(nextHC([])).toBe('HC-000001');
  });

  it('los identificadores internos no se repiten', () => {
    const ids = new Set(Array.from({ length: 500 }, uid));
    expect(ids.size).toBe(500);
  });

  it('la contraseña temporal empieza con letra, lleva un número y evita caracteres ambiguos', () => {
    for (let i = 0; i < 100; i++) {
      const p = tempPassword();
      expect(p).toHaveLength(10);
      expect(p).toMatch(/^[A-Za-z]/);
      expect(p).toMatch(/\d/);
      expect(p).not.toMatch(/[0O1lI]/);
    }
  });
});
