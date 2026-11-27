import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

import { Browser, Page } from '@playwright/test';

import { codificarGif } from './gif';

/**
 * Arma la evidencia animada con el mismo Chrome de la prueba, sin
 * programas externos: el GIF a partir de las capturas (ya tapadas) y el
 * video WebM a partir de los cuadros del screencast (MediaRecorder).
 */

const ANCHO = 960;
const ALTO = 900;
const FRANJA = 52;
const AZUL = '#0B2545';

/** Un GIF con una lámina por evidencia (captura o texto), con el paso en la franja superior. */
export async function crearGif(browser: Browser, cp: string, archivos: string[], destino: string): Promise<void> {
  const pagina = await lienzo(browser);
  try {
    const cuadros = [];
    for (const [i, ruta] of archivos.entries()) {
      const titulo = `${cp} · ${i + 1}/${archivos.length} · ${descripcion(ruta)}`;
      const esTexto = ruta.endsWith('.txt');
      const contenido = esTexto
        ? readFileSync(ruta, 'utf8')
        : `data:image/png;base64,${readFileSync(ruta).toString('base64')}`;
      const pixeles = await pagina.evaluate(dibujarLamina, { ancho: ANCHO, alto: ALTO, franja: FRANJA, azul: AZUL, titulo, esTexto, contenido });
      cuadros.push({ pixeles: Buffer.from(pixeles, 'base64'), ancho: ANCHO, alto: ALTO, demoraMs: esTexto ? 4000 : 2500 });
    }
    writeFileSync(destino, codificarGif(cuadros));
  } finally {
    await pagina.context().close();
  }
}

export interface CuadroVideo {
  /** JPEG en base64, tal como lo entrega el screencast. */
  jpeg: string;
  /** Segundos. */
  instante: number;
}

/**
 * Video WebM con los cuadros del screencast a su ritmo real, salvo las
 * esperas largas (red, Firebase), que se acortan a `pausaMaxima`.
 */
export async function crearVideo(browser: Browser, titulo: string, cuadros: CuadroVideo[], destino: string, pausaMaxima = 1.2): Promise<void> {
  if (cuadros.length === 0) return;
  const pagina = await lienzo(browser);
  try {
    const duraciones = cuadros.map((c, i) => {
      const siguiente = cuadros[i + 1]?.instante;
      if (siguiente === undefined) return 2500; // el último cuadro queda a la vista
      return Math.round(Math.min(Math.max(siguiente - c.instante, 0.04), pausaMaxima) * 1000);
    });
    // Los cuadros entran a la página por partes para no armar un argumento enorme.
    await pagina.evaluate(() => ((window as unknown as { cuadros: string[] }).cuadros = []));
    for (let i = 0; i < cuadros.length; i += 40) {
      const parte = cuadros.slice(i, i + 40).map((c) => c.jpeg);
      await pagina.evaluate((p) => (window as unknown as { cuadros: string[] }).cuadros.push(...p), parte);
    }
    const webm = await pagina.evaluate(grabarVideo, { titulo, duraciones, azul: AZUL });
    writeFileSync(destino, Buffer.from(webm, 'base64'));
  } finally {
    await pagina.context().close();
  }
}

async function lienzo(browser: Browser): Promise<Page> {
  const contexto = await browser.newContext({ viewport: { width: 1300, height: 960 } });
  const pagina = await contexto.newPage();
  await pagina.setContent('<!doctype html><meta charset="utf-8"><body style="margin:0"><canvas id="c"></canvas></body>');
  return pagina;
}

function descripcion(ruta: string): string {
  return basename(ruta).replace(/\.(png|txt)$/, '').replace(/^CP-\d+_\d+_/, '').replace(/-/g, ' ');
}

// Las dos funciones siguientes corren dentro de la página (no usan nada de Node).

async function dibujarLamina(o: {
  ancho: number; alto: number; franja: number; azul: string; titulo: string; esTexto: boolean; contenido: string;
}): Promise<string> {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  canvas.width = o.ancho;
  canvas.height = o.alto;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#F4F6F8';
  g.fillRect(0, 0, o.ancho, o.alto);
  g.fillStyle = o.azul;
  g.fillRect(0, 0, o.ancho, o.franja);
  g.fillStyle = '#FFFFFF';
  g.font = '600 20px -apple-system, "Segoe UI", Roboto, sans-serif';
  g.textBaseline = 'middle';
  g.fillText(o.titulo, 18, o.franja / 2, o.ancho - 36);
  const area = { x: 12, y: o.franja + 12, ancho: o.ancho - 24, alto: o.alto - o.franja - 24 };

  if (o.esTexto) {
    g.fillStyle = '#10182B';
    g.fillRect(area.x, area.y, area.ancho, area.alto);
    g.fillStyle = '#E6EDF3';
    g.font = '15px Menlo, Consolas, monospace';
    g.textBaseline = 'top';
    const maximo = Math.floor((area.ancho - 32) / g.measureText('M').width);
    let y = area.y + 16;
    for (const linea of o.contenido.split('\n')) {
      for (let i = 0; i < Math.max(linea.length, 1); i += maximo) {
        if (y > area.y + area.alto - 24) break;
        g.fillText(linea.slice(i, i + maximo), area.x + 16, y);
        y += 21;
      }
    }
  } else {
    const imagen = new Image();
    imagen.src = o.contenido;
    await imagen.decode();
    const escala = Math.min(area.ancho / imagen.width, area.alto / imagen.height);
    const w = imagen.width * escala, h = imagen.height * escala;
    const x = area.x + (area.ancho - w) / 2;
    g.imageSmoothingQuality = 'high';
    g.drawImage(imagen, x, area.y, w, h);
    g.strokeStyle = '#C9D1DA';
    g.strokeRect(x - 0.5, area.y - 0.5, w + 1, h + 1);
  }

  const datos = g.getImageData(0, 0, o.ancho, o.alto).data;
  let binario = '';
  for (let i = 0; i < datos.length; i += 0x8000) binario += String.fromCharCode(...datos.subarray(i, i + 0x8000));
  return btoa(binario);
}

async function grabarVideo(o: { titulo: string; duraciones: number[]; azul: string }): Promise<string> {
  const cuadros = (window as unknown as { cuadros: string[] }).cuadros;
  const primero = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${cuadros[0]}`)).blob());
  const franja = 36;
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  canvas.width = primero.width - (primero.width % 2);
  canvas.height = primero.height + franja - ((primero.height + franja) % 2);
  const g = canvas.getContext('2d')!;
  const tipo = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t))!;
  const grabadora = new MediaRecorder(canvas.captureStream(30), { mimeType: tipo, videoBitsPerSecond: 4_000_000 });
  const trozos: Blob[] = [];
  grabadora.ondataavailable = (e) => e.data.size > 0 && trozos.push(e.data);
  const terminado = new Promise((listo) => (grabadora.onstop = listo));

  const dibujar = (imagen: ImageBitmap, segundos: number) => {
    g.fillStyle = o.azul;
    g.fillRect(0, 0, canvas.width, franja);
    g.fillStyle = '#FFFFFF';
    g.font = '600 16px -apple-system, "Segoe UI", Roboto, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(o.titulo, 14, franja / 2);
    const reloj = `${Math.floor(segundos / 60)}:${String(Math.floor(segundos % 60)).padStart(2, '0')}`;
    g.fillText(reloj, canvas.width - 14 - g.measureText(reloj).width, franja / 2);
    g.drawImage(imagen, 0, franja);
  };

  grabadora.start(1000);
  let transcurrido = 0;
  let imagen = primero;
  for (let i = 0; i < cuadros.length; i++) {
    if (i > 0) imagen = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${cuadros[i]}`)).blob());
    dibujar(imagen, transcurrido / 1000);
    await new Promise((r) => setTimeout(r, o.duraciones[i]));
    transcurrido += o.duraciones[i];
    imagen.close();
  }
  grabadora.stop();
  await terminado;
  const datos = new Uint8Array(await new Blob(trozos, { type: tipo }).arrayBuffer());
  let binario = '';
  for (let i = 0; i < datos.length; i += 0x8000) binario += String.fromCharCode(...datos.subarray(i, i + 0x8000));
  return btoa(binario);
}
