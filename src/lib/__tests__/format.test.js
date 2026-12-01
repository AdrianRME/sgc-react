import { describe, it, expect } from 'vitest';
import {
  ageAt, cap, dowName, enLetras, fmtAgo, fmtCitaDia, fmtMin, fmtPct, fmtSoles, fullName, iniciales, initials, isoDay, maskDni,
  saludo, solesEnLetras, startOfDay, tonoDia,
} from '../format.js';
import { DAY, MIN } from '../constants.js';

// Lunes 12 de octubre de 2026, 09:10
const NOW = new Date(2026, 9, 12, 9, 10).getTime();

describe('formatos que ve el personal y el paciente', () => {
  it('minutos y tiempo transcurrido en palabras', () => {
    expect(fmtMin(45)).toBe('45 min');
    expect(fmtMin(65)).toBe('1 h 05 min');
    expect(fmtMin(null)).toBe('—');
    expect(fmtMin(Number.NaN)).toBe('—');
    expect(fmtAgo(NOW - 20_000, NOW)).toBe('ahora');
    expect(fmtAgo(NOW - 3 * MIN, NOW)).toBe('hace 3 min');
    expect(fmtAgo(NOW - 120 * MIN, NOW)).toBe('hace 2 h');
  });

  it('día de la cita relativo a hoy', () => {
    expect(fmtCitaDia(NOW + 2 * 60 * MIN, NOW)).toBe('hoy');
    expect(fmtCitaDia(NOW + DAY, NOW)).toBe('mañana');
    expect(fmtCitaDia(NOW + 3 * DAY, NOW)).toMatch(/^jueves,? 15 oct/);
    expect(tonoDia(NOW - DAY, NOW)).toBe('pasado');
    expect(tonoDia(NOW, NOW)).toBe('hoy');
    expect(tonoDia(NOW + DAY, NOW)).toBe('futuro');
  });

  it('fechas sin saltos por la zona horaria', () => {
    expect(isoDay(NOW)).toBe('2026-10-12');
    expect(new Date(startOfDay(NOW)).getHours()).toBe(0);
    expect(isoDay(startOfDay(NOW))).toBe('2026-10-12');
    expect(ageAt('2000-10-13', NOW)).toBe(25);
    // El día del cumpleaños ya cuenta el año nuevo, igual que age() de PostgreSQL en la base (defecto INC-07)
    expect(ageAt('2000-10-12', NOW)).toBe(26);
    expect(ageAt('1966-10-12', NOW)).toBe(60);
    expect(ageAt('1966-10-13', NOW)).toBe(59);
    expect(ageAt('2004-02-29', new Date(2026, 1, 28, 12).getTime())).toBe(21);
    expect(ageAt('2004-02-29', new Date(2026, 2, 1, 12).getTime())).toBe(22);
    expect(dowName(1)).toBe('Lunes');
    expect(dowName(3, true)).toBe('Mié');
  });

  it('datos del paciente: nombre, iniciales y DNI enmascarado para la pantalla pública', () => {
    const p = { nom: 'Rosa ', ape: 'Quispe Mamani', dni: '70000001' };
    expect(fullName(p)).toBe('Rosa  Quispe Mamani');
    expect(fullName(null)).toBe('—');
    expect(iniciales(p)).toBe('RQ');
    expect(maskDni('70000001')).toBe('700•••••');
    expect(maskDni(70000001)).not.toContain('00001');
    expect(initials('Dra. Elena Ríos (demo)')).toBe('ER');
    expect(cap('admisión')).toBe('Admisión');
  });

  it('saludo según la hora', () => {
    expect(saludo(new Date(2026, 9, 12, 8).getTime())).toBe('Buenos días');
    expect(saludo(new Date(2026, 9, 12, 15).getTime())).toBe('Buenas tardes');
    expect(saludo(new Date(2026, 9, 12, 20).getTime())).toBe('Buenas noches');
  });

  it('importes y porcentajes de la boleta y los indicadores', () => {
    expect(fmtSoles(20)).toMatch(/^S\/ 20[.,]00$/);
    expect(fmtSoles(undefined)).toMatch(/^S\/ 0[.,]00$/);
    expect(fmtPct(0.5)).toBe('50 %');
    expect(fmtPct(null)).toBe('—');
  });

  it('números en letras para la boleta', () => {
    expect(enLetras(0)).toBe('cero');
    expect(enLetras(21)).toBe('veintiún');
    expect(enLetras(100)).toBe('cien');
    expect(enLetras(1500)).toBe('mil quinientos');
    expect(enLetras(2345)).toBe('dos mil trescientos cuarenta y cinco');
    expect(solesEnLetras(20)).toBe('SON: VEINTE CON 00/100 SOLES');
    expect(solesEnLetras(21.5)).toBe('SON: VEINTIUNO CON 50/100 SOLES');
    expect(solesEnLetras(1)).toBe('SON: UNO CON 00/100 SOLES');
  });
});
