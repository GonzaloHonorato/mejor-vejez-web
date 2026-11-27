/**
 * Codificador GIF animado mínimo (sin dependencias) para la evidencia de las
 * pruebas de navegador. Cada cuadro lleva su propia paleta de 256 colores,
 * con los colores más frecuentes del cuadro: las pantallas de la app tienen
 * pocos colores planos, así que el texto queda nítido sin tramado.
 */

export interface CuadroGif {
  /** RGBA, `ancho * alto * 4` bytes. */
  pixeles: Uint8Array;
  ancho: number;
  alto: number;
  demoraMs: number;
}

export function codificarGif(cuadros: CuadroGif[]): Buffer {
  if (cuadros.length === 0) throw new Error('Un GIF necesita al menos un cuadro.');
  const { ancho, alto } = cuadros[0];
  const partes: Buffer[] = [];
  const cabecera = Buffer.alloc(13);
  cabecera.write('GIF89a', 0, 'ascii');
  cabecera.writeUInt16LE(ancho, 6);
  cabecera.writeUInt16LE(alto, 8);
  cabecera[10] = 0; // sin paleta global: cada cuadro trae la suya
  partes.push(cabecera);
  // Repetir sin fin (extensión NETSCAPE2.0).
  partes.push(Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0', 'ascii'), 0x03, 0x01, 0x00, 0x00, 0x00]));

  for (const cuadro of cuadros) {
    if (cuadro.ancho !== ancho || cuadro.alto !== alto) throw new Error('Todos los cuadros deben medir lo mismo.');
    const { paleta, indices } = cuantizar(cuadro.pixeles, ancho * alto);
    const demora = Math.max(2, Math.round(cuadro.demoraMs / 10));
    partes.push(Buffer.from([0x21, 0xf9, 0x04, 0x00, demora & 0xff, demora >> 8, 0x00, 0x00]));
    const imagen = Buffer.alloc(10);
    imagen[0] = 0x2c;
    imagen.writeUInt16LE(ancho, 5);
    imagen.writeUInt16LE(alto, 7);
    imagen[9] = 0x80 | 0x07; // paleta local de 2^(7+1) = 256 colores
    partes.push(imagen, paleta, Buffer.from([8]), enBloques(lzw(indices)));
  }
  partes.push(Buffer.from([0x3b]));
  return Buffer.concat(partes);
}

/** Paleta con los 256 colores más frecuentes (a 5 bits por canal) y el índice más cercano de cada píxel. */
function cuantizar(rgba: Uint8Array, total: number): { paleta: Buffer; indices: Uint8Array } {
  const clave = (i: number) => ((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3);
  const frecuencia = new Uint32Array(32768);
  for (let p = 0; p < total; p++) frecuencia[clave(p * 4)]++;
  const usadas: number[] = [];
  for (let k = 0; k < 32768; k++) if (frecuencia[k] > 0) usadas.push(k);
  usadas.sort((a, b) => frecuencia[b] - frecuencia[a]);
  const elegidas = usadas.slice(0, 256);

  const paleta = Buffer.alloc(256 * 3);
  const colores = elegidas.map((k) => [((k >> 10) & 31) * 8 + 4, ((k >> 5) & 31) * 8 + 4, (k & 31) * 8 + 4]);
  colores.forEach(([r, g, b], i) => paleta.set([r, g, b], i * 3));

  const cercano = new Int16Array(32768).fill(-1);
  const indices = new Uint8Array(total);
  for (let p = 0; p < total; p++) {
    const k = clave(p * 4);
    if (cercano[k] < 0) {
      const r = ((k >> 10) & 31) * 8 + 4, g = ((k >> 5) & 31) * 8 + 4, b = (k & 31) * 8 + 4;
      let mejor = 0, distancia = Infinity;
      for (let i = 0; i < colores.length; i++) {
        const [cr, cg, cb] = colores[i];
        const d = (r - cr) ** 2 * 2 + (g - cg) ** 2 * 4 + (b - cb) ** 2 * 3;
        if (d < distancia) { distancia = d; mejor = i; }
      }
      cercano[k] = mejor;
    }
    indices[p] = cercano[k];
  }
  return { paleta, indices };
}

/** Compresión LZW del GIF con tamaño mínimo de código 8. */
function lzw(indices: Uint8Array): Buffer {
  const LIMPIAR = 256, FIN = 257;
  const salida: number[] = [];
  let acumulado = 0, bits = 0, tamano = 9, siguiente = 258;
  const emitir = (codigo: number) => {
    acumulado |= codigo << bits;
    bits += tamano;
    while (bits >= 8) { salida.push(acumulado & 0xff); acumulado >>>= 8; bits -= 8; }
  };
  let tabla = new Map<number, number>();
  emitir(LIMPIAR);
  let actual = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const llave = (actual << 8) | k;
    const existente = tabla.get(llave);
    if (existente !== undefined) { actual = existente; continue; }
    emitir(actual);
    if (siguiente < 4096) {
      tabla.set(llave, siguiente++);
      if (siguiente > 1 << tamano && tamano < 12) tamano++;
    } else {
      emitir(LIMPIAR);
      tabla = new Map();
      siguiente = 258;
      tamano = 9;
    }
    actual = k;
  }
  emitir(actual);
  emitir(FIN);
  if (bits > 0) salida.push(acumulado & 0xff);
  return Buffer.from(salida);
}

/** Subbloques de hasta 255 bytes y el terminador. */
function enBloques(datos: Buffer): Buffer {
  const partes: Buffer[] = [];
  for (let i = 0; i < datos.length; i += 255) {
    const trozo = datos.subarray(i, i + 255);
    partes.push(Buffer.from([trozo.length]), trozo);
  }
  partes.push(Buffer.from([0]));
  return Buffer.concat(partes);
}
