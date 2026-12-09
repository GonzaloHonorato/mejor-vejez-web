import { estadoBaseDatos } from './servicio-salud';

describe('estadoBaseDatos', () => {
  it('usaElDetalleDeLaBaseDeDatosSiLaApiLoManda', () => {
    expect(
      estadoBaseDatos({ estado: 'DISPONIBLE', baseDatos: { estado: 'DISPONIBLE', latenciaMs: 3 } }),
    ).toBe('DISPONIBLE');
    expect(
      estadoBaseDatos({
        estado: 'DEGRADADO',
        baseDatos: { estado: 'NO_DISPONIBLE', latenciaMs: null },
      }),
    ).toBe('NO_DISPONIBLE');
  });

  it('conSoloEstadoLaDeduceDelEstadoGeneral', () => {
    expect(estadoBaseDatos({ estado: 'DISPONIBLE' })).toBe('DISPONIBLE');
    expect(estadoBaseDatos({ estado: 'DEGRADADO' })).toBe('NO_DISPONIBLE');
  });

  it('conLaRespuestaPublicaNuevaUsaElEstadoDeLaBaseSinLatencia', () => {
    expect(estadoBaseDatos({ estado: 'DISPONIBLE', baseDatos: { estado: 'DISPONIBLE' } })).toBe(
      'DISPONIBLE',
    );
    expect(estadoBaseDatos({ estado: 'DEGRADADO', baseDatos: { estado: 'NO_DISPONIBLE' } })).toBe(
      'NO_DISPONIBLE',
    );
  });
});
