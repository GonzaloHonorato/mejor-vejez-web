import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { configuracionEjecucion } from '../configuracion/configuracion-ejecucion';

export type EstadoComponente = 'DISPONIBLE' | 'NO_DISPONIBLE';

/**
 * Respuesta de `GET /api/salud`. La versión pública nueva de la API responde
 * solo `{ estado, baseDatos: { estado } }` (sin servicio, versión, hora ni
 * latencia); todo lo demás es opcional para aceptar también la respuesta
 * completa antigua (y `{ estado }` a secas) mientras convivan versiones. `estado` es `DISPONIBLE` exactamente cuando la
 * base de datos está disponible (si no, `DEGRADADO`).
 */
export interface RespuestaSalud {
  estado: 'DISPONIBLE' | 'DEGRADADO';
  servicio?: string;
  version?: string;
  fechaHora?: string;
  baseDatos?: { estado: EstadoComponente; latenciaMs?: number | null };
}

/**
 * Estado de la base de datos: el detallado si la API lo manda; si no, el
 * que implica `estado` (`DISPONIBLE` ⇔ base de datos disponible).
 */
export function estadoBaseDatos(salud: RespuestaSalud): EstadoComponente {
  if (salud.baseDatos) return salud.baseDatos.estado;
  return salud.estado === 'DISPONIBLE' ? 'DISPONIBLE' : 'NO_DISPONIBLE';
}

/** `SaludApi` es el mismo contrato que expone `GET /api/salud`. */
export type SaludApi = RespuestaSalud;

@Injectable({ providedIn: 'root' })
export class ServicioSalud {
  private readonly http = inject(HttpClient);

  consultar(): Observable<SaludApi> {
    return this.http.get<SaludApi>(`${configuracionEjecucion.urlApi}/api/salud`);
  }
}
