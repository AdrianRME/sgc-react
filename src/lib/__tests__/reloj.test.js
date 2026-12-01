import { describe, it, expect, afterEach, vi } from 'vitest';
import { EVENTO_RELOJ, ahoraReal, fijarReloj } from '../reloj.js';

describe('reloj de la simulación en vivo', () => {
  afterEach(() => {
    if (globalThis.window) fijarReloj(null);
    vi.unstubAllGlobals();
  });

  it('mueve la hora que ven las pantallas, avisa y vuelve a la hora real', () => {
    const eventos = [];
    vi.stubGlobal('window', { dispatchEvent: (e) => eventos.push(e.type) });
    const caso = new Date(2026, 9, 12, 8, 0).getTime();
    fijarReloj(caso);
    expect(Math.abs(Date.now() - caso)).toBeLessThan(1000);
    // La hora real del equipo no se mueve
    expect(Math.abs(ahoraReal() - new Date().getTime())).toBeLessThan(1000);
    fijarReloj(null);
    expect(Math.abs(Date.now() - ahoraReal())).toBeLessThan(50);
    expect(eventos).toEqual([EVENTO_RELOJ, EVENTO_RELOJ]);
  });

  it('el reloj simulado sigue avanzando desde la hora fijada', async () => {
    vi.stubGlobal('window', { dispatchEvent: () => {} });
    const caso = new Date(2026, 9, 12, 8, 0).getTime();
    fijarReloj(caso);
    const a = Date.now();
    await new Promise((r) => setTimeout(r, 30));
    expect(Date.now()).toBeGreaterThan(a);
  });
});
