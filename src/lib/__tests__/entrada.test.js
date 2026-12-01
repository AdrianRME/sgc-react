import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PIN_CENTRO, enVisita, esPersonal, marcarPersonal } from '../entrada.js';

// Almacenamiento del navegador simulado para probar la portada fuera del navegador
const memoria = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

describe('portada «¿Quién ingresa?» y modo visita', () => {
  beforeEach(() => {
    vi.stubGlobal('sessionStorage', memoria());
    vi.stubGlobal('localStorage', memoria());
    vi.stubGlobal('window', {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it('el PIN de demostración es de 4 dígitos', () => {
    expect(PIN_CENTRO).toMatch(/^\d{4}$/);
  });

  it('recuerda en la pestaña que la persona confirmó ser personal, y lo olvida al salir', () => {
    expect(esPersonal()).toBe(false);
    marcarPersonal();
    expect(esPersonal()).toBe(true);
    marcarPersonal(false);
    expect(esPersonal()).toBe(false);
  });

  it('el modo visita se lee del almacenamiento del navegador', () => {
    expect(enVisita()).toBe(false);
    localStorage.setItem('sgc-modo', 'visita');
    expect(enVisita()).toBe(true);
  });

  it('si el navegador bloquea el almacenamiento, la portada sigue funcionando', () => {
    const roto = { getItem: () => { throw new Error('bloqueado'); }, setItem: () => { throw new Error('bloqueado'); }, removeItem: () => { throw new Error('bloqueado'); } };
    vi.stubGlobal('sessionStorage', roto);
    vi.stubGlobal('localStorage', roto);
    expect(() => marcarPersonal()).not.toThrow();
    expect(esPersonal()).toBe(false);
    expect(enVisita()).toBe(false);
  });
});
