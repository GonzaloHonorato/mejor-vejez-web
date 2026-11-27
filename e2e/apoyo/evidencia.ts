import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Browser, Locator, Page, TestInfo } from '@playwright/test';

import { Grabacion } from './grabacion';
import { crearGif, crearVideo } from './montaje';

/**
 * Capturas numeradas de un caso (`CP-01_01_descripcion.png`) y evidencia en texto, en la carpeta
 * que indique la CLI (`MEJOR_VEJEZ_E2E_EVIDENCIA`) y adjuntas al informe de
 * Playwright. `tapar` cubre elementos sensibles (la contraseña temporal).
 * Al final, `cerrar` arma `CP-XX_animacion.gif` con esas mismas capturas
 * (ya tapadas) y, si hubo grabación, `CP-XX_video.webm`.
 */
export class Evidencia {
  private numero = 0;
  private readonly carpeta: string;
  private readonly archivos: string[] = [];

  constructor(
    private readonly cp: string,
    private readonly info: TestInfo,
  ) {
    this.carpeta = process.env['MEJOR_VEJEZ_E2E_EVIDENCIA'] ?? join('e2e', 'resultados', 'evidencia');
    mkdirSync(this.carpeta, { recursive: true });
  }

  /**
   * Captura de la página completa o, con `elemento`, solo de ese elemento (un
   * diálogo): las máscaras se pintan encima de todo, así que tapar lo que hay
   * detrás de un diálogo también taparía el diálogo.
   */
  async capturar(pagina: Page, descripcion: string, tapar: Locator[] = [], elemento?: Locator): Promise<void> {
    this.numero += 1;
    const nombre = `${this.cp}_${String(this.numero).padStart(2, '0')}_${descripcion}.png`;
    const ruta = join(this.carpeta, nombre);
    // Arriba antes de la captura completa: si no, la barra lateral fija sale corrida.
    await pagina.evaluate(() => window.scrollTo(0, 0));
    if (elemento) await elemento.screenshot({ path: ruta, mask: tapar, maskColor: '#0B2545' });
    else await pagina.screenshot({ path: ruta, fullPage: true, mask: tapar, maskColor: '#0B2545' });
    this.archivos.push(ruta);
    await this.info.attach(nombre, { path: ruta, contentType: 'image/png' });
  }

  /**
   * Evidencia en texto (`CP-33_03_api-cierre-sin-observacion.txt`), numerada
   * junto con las capturas. Quien llama tapa el token antes de pasarlo.
   */
  async guardarTexto(descripcion: string, contenido: string): Promise<void> {
    this.numero += 1;
    const nombre = `${this.cp}_${String(this.numero).padStart(2, '0')}_${descripcion}.txt`;
    const ruta = join(this.carpeta, nombre);
    writeFileSync(ruta, contenido, 'utf8');
    this.archivos.push(ruta);
    await this.info.attach(nombre, { path: ruta, contentType: 'text/plain' });
  }

  /**
   * Arma la evidencia animada. Va en el `finally` de la prueba: también
   * sirve cuando falla, porque muestra hasta dónde llegó.
   */
  async cerrar(browser: Browser | null, grabacion?: Grabacion): Promise<void> {
    if (!browser) return;
    // El video se arma a ritmo real: se le da tiempo aparte del de la prueba.
    this.info.setTimeout(this.info.timeout + 240_000);
    await grabacion?.detener();
    if (this.archivos.length > 0) {
      const gif = join(this.carpeta, `${this.cp}_animacion.gif`);
      await crearGif(browser, this.cp, this.archivos, gif);
      await this.info.attach(`${this.cp}_animacion.gif`, { path: gif, contentType: 'image/gif' });
    }
    if (grabacion && grabacion.cuadros.length > 0) {
      const video = join(this.carpeta, `${this.cp}_video.webm`);
      await crearVideo(browser, `${this.cp} · ${this.info.title}`, grabacion.cuadros, video);
      await this.info.attach(`${this.cp}_video.webm`, { path: video, contentType: 'video/webm' });
    }
  }
}
