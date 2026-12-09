/**
 * Comparación de textos por unidades de código UTF-16: el mismo orden que
 * `Array.prototype.sort()` sin argumentos y que `String.compareTo` de Java
 * (la API ordena igual los atributos no permitidos de HORARIO_JSON). Se usa
 * explícita en vez de `sort()` a secas (regla typescript:S2871) y no
 * `localeCompare`, que depende del idioma del navegador y puede ordenar
 * distinto mayúsculas, minúsculas o símbolos.
 *
 * Para horas "HH:mm" válidas (siempre con dos dígitos) coincide con el orden
 * cronológico.
 */
export function compararTexto(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
