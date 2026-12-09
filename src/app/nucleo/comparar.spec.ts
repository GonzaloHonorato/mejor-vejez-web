import { compararTexto } from './comparar';

describe('compararTexto', () => {
  it('ordenaIgualQueSortSinArgumentos', () => {
    const textos = ['b', 'B', 'a', 'Z', '_x', 'hora_fin', 'Hora', 'á', '10', '9', ''];

    expect([...textos].sort(compararTexto)).toEqual([...textos].sort());
  });

  it('ordenaHorasHHmmCronologicamente', () => {
    expect(['16:00', '00:00', '08:00', '23:59', '08:30'].sort(compararTexto)).toEqual([
      '00:00',
      '08:00',
      '08:30',
      '16:00',
      '23:59',
    ]);
  });

  it('devuelveCeroSoloSiSonIguales', () => {
    expect(compararTexto('08:00', '08:00')).toBe(0);
    expect(compararTexto('08:00', '16:00')).toBeLessThan(0);
    expect(compararTexto('16:00', '08:00')).toBeGreaterThan(0);
  });
});
