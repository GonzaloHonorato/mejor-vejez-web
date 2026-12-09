import { firstValueFrom, of, throwError } from 'rxjs';

import { pedirHastaQueRefleje } from './pedir-hasta-que-refleje';

describe('pedirHastaQueRefleje', () => {
  it('emiteLaPrimeraRespuestaSiYaReflejaElCambio', async () => {
    const pedir = vi.fn(() => of(5));

    const valor = await firstValueFrom(pedirHastaQueRefleje(pedir, (n) => n === 5, 0));

    expect(valor).toBe(5);
    expect(pedir).toHaveBeenCalledTimes(1);
  });

  it('repiteLaLecturaMientrasNoReflejeElCambio', async () => {
    const pedir = vi
      .fn()
      .mockReturnValueOnce(of(1))
      .mockReturnValueOnce(of(1))
      .mockReturnValueOnce(of(5));

    const valor = await firstValueFrom(pedirHastaQueRefleje(pedir, (n: number) => n === 5, 0));

    expect(valor).toBe(5);
    expect(pedir).toHaveBeenCalledTimes(3);
  });

  it('conLosReintentosAgotadosEmiteLaUltimaRespuesta', async () => {
    const pedir = vi.fn(() => of(1));

    const valor = await firstValueFrom(pedirHastaQueRefleje(pedir, (n) => n === 5, 0, 2));

    expect(valor).toBe(1);
    expect(pedir).toHaveBeenCalledTimes(3);
  });

  it('propagaElError', async () => {
    const pedir = vi.fn(() => throwError(() => new Error('caída')));

    await expect(firstValueFrom(pedirHastaQueRefleje(pedir, () => true, 0))).rejects.toThrow(
      'caída',
    );
  });
});
