import { CDPSession, Page } from '@playwright/test';

import { CuadroVideo } from './montaje';

/**
 * Graba la pestaña con el screencast de Chrome (CDP), sin ffmpeg. Se activa
 * con `MEJOR_VEJEZ_E2E_VIDEO=1` (la CLI lo pone con `--video`) y se inicia
 * DESPUÉS de ingresar: así el video no muestra el correo ni la clave del
 * ingreso. No se usa en el CP-01, que muestra la contraseña temporal y la
 * lista de cuentas reales.
 */
export class Grabacion {
  readonly cuadros: CuadroVideo[] = [];
  private sesion?: CDPSession;

  static activa(): boolean {
    return process.env['MEJOR_VEJEZ_E2E_VIDEO'] === '1';
  }

  async iniciar(pagina: Page): Promise<void> {
    if (!Grabacion.activa() || this.sesion) return;
    const tamano = pagina.viewportSize() ?? { width: 1280, height: 860 };
    this.sesion = await pagina.context().newCDPSession(pagina);
    this.sesion.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      this.cuadros.push({ jpeg: data, instante: metadata.timestamp ?? Date.now() / 1000 });
      this.sesion?.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
    });
    await this.sesion.send('Page.startScreencast', {
      format: 'jpeg', quality: 80, maxWidth: tamano.width, maxHeight: tamano.height, everyNthFrame: 1,
    });
  }

  async detener(): Promise<void> {
    if (!this.sesion) return;
    await this.sesion.send('Page.stopScreencast').catch(() => undefined);
    await this.sesion.detach().catch(() => undefined);
    this.sesion = undefined;
  }
}
