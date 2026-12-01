import { describe, expect, it } from 'vitest';
import { ESCENARIOS, GRUPOS, crearSandbox, ejecutar, relojInicial } from '../simulacion.js';
import { ageAt } from '../format.js';

// Un martes cualquiera, para que los resultados no dependan del día en que se corren las pruebas
const reloj = relojInicial(new Date('2026-10-27T10:00:00').getTime());
const base = crearSandbox(reloj);

describe('simulador del ciclo del paciente', () => {
  it('empieza un día de semana a las 8:00 sin turnos abiertos', () => {
    expect(new Date(reloj).getHours()).toBe(8);
    expect(relojInicial(new Date('2026-10-31T10:00:00').getTime())).toBe(new Date('2026-11-02T08:00:00').getTime());
    expect(base.turns.some((t) => t.t0 >= reloj - 8 * 3600_000)).toBe(false);
  });

  it.each(ESCENARIOS.map((e) => [e.titulo, e]))('%s corre de principio a fin con las reglas del sistema', (_, esc) => {
    const fotos = ejecutar(esc, base, reloj);
    expect(fotos).toHaveLength(esc.pasos.length);
    const fin = fotos.at(-1).turno;
    expect(['ATENDIDO', 'CANCELADO']).toContain(fin.state);
    // Los pasos que el sistema debe impedir o que fallan no cambian los datos
    fotos.forEach((f, i) => {
      if (f.paso.rechazo || f.paso.falla) {
        expect(f.error).toBeTruthy();
        expect(f.db).toBe(i ? fotos[i - 1].db : base);
      }
    });
    // No toca la copia base
    expect(base.turns.some((t) => t.dni === fin.dni && t.t0 >= reloj)).toBe(false);
  });

  // Los horarios cambian según el día (Cardiología solo martes y jueves, Pediatría lunes, miércoles y viernes)
  it.each(['2026-10-26', '2026-10-28', '2026-10-29', '2026-10-30'])('todos los casos funcionan el %s', (dia) => {
    const r = relojInicial(new Date(`${dia}T10:00:00`).getTime());
    const b = crearSandbox(r);
    ESCENARIOS.forEach((e) => expect(['ATENDIDO', 'CANCELADO']).toContain(ejecutar(e, b, r).at(-1).turno.state));
  });

  it('cada caso llega al resultado esperado', () => {
    const fin = (k) => ejecutar(ESCENARIOS.find((e) => e.k === k), base, reloj).at(-1).turno;
    expect(fin('nuevo-sis').pago.metodo).toBe('SIS');
    expect(fin('nuevo-sin-sis').pago.comp).toMatch(/^B001-\d{6}$/);
    expect(fin('critico')).toMatchObject({ prio: 'CRITICA', cita: { sobre: true }, consult: { dest: 'Derivación a hospital' } });
    expect(fin('historial').consult.meds.map((m) => m.n)).not.toContain('Amoxicilina 500 mg');
    expect(fin('no-se-presenta').cancel.motivo).toBe('No se presentó al llamado');
    expect(fin('sin-conexion').pago.metodo).toBe('TARJETA');
    expect(fin('prenatal').cita).toMatchObject({ esp: 'OBS', med: 'm.obstetra', area: 'Consultorio 6' });
  });

  it('cada caso pertenece a un grupo y ningún grupo queda vacío', () => {
    const claves = GRUPOS.map((g) => g.k);
    ESCENARIOS.forEach((e) => expect(claves, e.k).toContain(e.grupo));
    GRUPOS.forEach((g) => expect(ESCENARIOS.filter((e) => e.grupo === g.k).length, g.n).toBeGreaterThanOrEqual(3));
    expect(new Set(ESCENARIOS.map((e) => e.k)).size).toBe(ESCENARIOS.length);
  });

  it('los casos nuevos llegan al resultado esperado', () => {
    const correr = (k) => ejecutar(ESCENARIOS.find((e) => e.k === k), base, reloj);
    const fin = (k) => correr(k).at(-1).turno;
    // Cita web: llega con su cita reservada y la atiende el médico de esa cita
    const web = fin('cita-web');
    expect(web).toMatchObject({ state: 'ATENDIDO', cita: { esp: 'MG' } });
    expect(web.consult.medico.u).toBe(web.cita.med);
    // Urgencia: pasa a triaje sin pagar y paga después de la atención
    expect(fin('urgencia')).toMatchObject({ urg: 'Dolor intenso', state: 'ATENDIDO', pago: { metodo: 'EFECTIVO' } });
    expect(fin('urgencia').tPago).toBeGreaterThan(fin('urgencia').tTriSave);
    // Cumple 60 hoy: atención preferente de adulto mayor, calculada por calendario
    const c = correr('cumple-60').at(-1);
    expect(ageAt(c.paciente.nac, c.turno.t0)).toBe(60);
    expect(c.turno.pref).toBe('ADULTO_MAYOR');
    // CR-06: el consultorio no llama a otro paciente con la atención abierta
    expect(correr('atencion-abierta').find((f) => f.paso.rechazo).error).toMatch(/Termine o devuelva la atención/);
    // Datos mal ingresados: cada rechazo da un mensaje propio y sin texto técnico
    const errores = correr('datos-invalidos').filter((f) => f.paso.rechazo).map((f) => f.error);
    expect(errores).toHaveLength(6);
    errores.forEach((m) => expect(m).not.toMatch(/undefined|null|NaN|TypeError|Error:/));
    // Seguridad
    const hc = correr('historia-protegida');
    expect(hc.find((f) => f.paso.rechazo).error).toMatch(/solo su médico puede llamarlo/);
    expect(hc.flatMap((f) => f.audit).some((a) => a.a === 'HC_CONSULTADA')).toBe(true);
    const cobro = correr('cobro-protegido');
    expect(cobro.filter((f) => f.paso.rechazo).map((f) => f.error).at(-1)).toMatch(/no tiene un pago pendiente/);
    expect(cobro.at(-1).turno.pago).toMatchObject({ metodo: 'BILLETERA', comp: expect.stringMatching(/^B001-\d{6}$/) });
    const id = correr('identidad').filter((f) => f.paso.rechazo).map((f) => f.error);
    expect(id[0]).toMatch(/No encontramos un paciente/);
    expect(id[1]).toMatch(/una a la vez/);
    expect(id[2]).toMatch(/ya tiene el turno/);
  });
});
