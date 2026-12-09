import { InjectionToken } from '@angular/core';
import { Observable, of, switchMap, timer } from 'rxjs';

/** Reintentos de una lectura que todavía no refleja el cambio recién guardado. */
export const REINTENTOS_LECTURA_DESACTUALIZADA = 2;

/**
 * Espera (ms) antes de repetir una lectura desactualizada. Es un token para
 * que las pruebas lo dejen en 0 sin temporizadores falsos.
 */
export const ESPERA_REINTENTO_LECTURA = new InjectionToken<number>('ESPERA_REINTENTO_LECTURA', {
  providedIn: 'root',
  factory: () => 600,
});

/**
 * Lectura posterior a una escritura: pide con `pedir()` y, mientras la
 * respuesta todavía no refleje el cambio (`refleja` devuelve false), espera
 * `esperaMs` y vuelve a pedir, hasta `reintentos` veces más. Emite la
 * primera respuesta que lo refleje o, si se agotan los reintentos, la
 * última recibida: quien llama vuelve a evaluar `refleja` para decidir qué
 * mostrar. Un error de cualquier intento se propaga tal cual.
 *
 * Existe porque en producción el detalle de la tarea y la lista de
 * integrantes llegaron a mostrar datos anteriores al cambio recién
 * confirmado por la API (ver CORRECCIONES-WEB-2026-12-09).
 */
export function pedirHastaQueRefleje<T>(
  pedir: () => Observable<T>,
  refleja: (datos: T) => boolean,
  esperaMs: number,
  reintentos = REINTENTOS_LECTURA_DESACTUALIZADA,
): Observable<T> {
  return pedir().pipe(
    switchMap((datos) =>
      refleja(datos) || reintentos <= 0
        ? of(datos)
        : timer(esperaMs).pipe(
            switchMap(() => pedirHastaQueRefleje(pedir, refleja, esperaMs, reintentos - 1)),
          ),
    ),
  );
}
