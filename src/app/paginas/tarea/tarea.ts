import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, Injector, OnInit, computed, effect, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';

import { AccionesTarea } from '../tareas/acciones-tarea/acciones-tarea';
import { Icono } from '../../compartido/icono/icono';
import { puedeAdministrarGrupo } from '../../nucleo/adultos/permisos-adultos';
import {
  RespuestaEstadoCatalogo,
  RespuestaOpcionCatalogo,
  ServicioCatalogos,
} from '../../nucleo/catalogos/servicio-catalogos';
import { fechaHoraLegible } from '../../nucleo/fecha-legible';
import { RespuestaIntegrante } from '../../nucleo/grupos/modelos-grupos';
import { ServicioGrupoActivo } from '../../nucleo/grupos/servicio-grupo-activo';
import { ServicioGrupos } from '../../nucleo/grupos/servicio-grupos';
import { erroresDeCampos, mensajeDeCampo, mensajeDeError } from '../../nucleo/http/mensaje-de-error';
import { ESPERA_REINTENTO_LECTURA, pedirHastaQueRefleje } from '../../nucleo/http/pedir-hasta-que-refleje';
import { CodigoEstadoTarea, QuienConfirma, TRANSICIONES } from '../../nucleo/tareas/estados-tarea';
import {
  RespuestaHistorialEstado,
  RespuestaTarea,
  RespuestaTareaDetallada,
  SolicitudAsignarTarea,
} from '../../nucleo/tareas/modelos-tareas';
import { ServicioTareas } from '../../nucleo/tareas/servicio-tareas';
import { ServicioYo } from '../../nucleo/usuarios/servicio-yo';
import {
  enfocarPrimerCampoInvalido,
  mostrarAviso,
  porId,
  porSelector,
  rescatarFoco,
} from '../../nucleo/foco';

const TONO_ESTADO: Partial<Record<CodigoEstadoTarea, string>> = {
  PENDIENTE: 'mv-chip--alerta',
  EN_CURSO: 'mv-chip--info',
  COMPLETADA: 'mv-chip--exito',
};

/** Mensaje cuando el cambio se guardó pero la lectura siguiente sigue mostrando el estado anterior. */
export const MENSAJE_DETALLE_DESACTUALIZADO =
  'El cambio se guardó, pero el detalle todavía no se actualiza. Reintenta en unos segundos.';

/** Opciones de `cargar()`: qué hacer al terminar y qué debe reflejar el detalle tras un cambio. */
interface OpcionesCarga {
  alTerminar?: () => void;
  /** Tras una escritura: la lectura se repite (ver `pedirHastaQueRefleje`) mientras devuelva false. */
  refleja?: (detalle: RespuestaTareaDetallada) => boolean;
}

/** Texto recortado, o `null` si queda en blanco (igual que en `NuevaTarea`). */
function textoONulo(valor: string): string | null {
  const recortado = valor.trim();
  return recortado === '' ? null : recortado;
}

/**
 * Página "Detalle de la tarea" (`/tareas/:idTarea`): datos de la tarea,
 * historial de estados, asignaciones, `AccionesTarea` y, para el
 * coordinador o el administrador, el formulario "Reasignar" cuando la tarea
 * todavía no es final.
 *
 * Sigue el mismo patrón de `paginas/ficha-adulto`: el `idTarea` viene fijo
 * de la URL (`ActivatedRoute.snapshot`), y un `effect()` con el `idGrupo`
 * del grupo activo en el momento de entrar carga el detalle; si el grupo
 * activo cambia de verdad mientras se está viendo, se vuelve a `/tareas`
 * (nunca se muestran datos del grupo anterior).
 */
@Component({
  selector: 'app-tarea',
  imports: [ReactiveFormsModule, RouterLink, AccionesTarea, Icono],
  templateUrl: './tarea.html',
  styleUrl: './tarea.scss',
})
export class Tarea implements OnInit {
  private readonly ruta = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly servicioTareas = inject(ServicioTareas);
  private readonly servicioGrupos = inject(ServicioGrupos);
  private readonly servicioCatalogos = inject(ServicioCatalogos);
  private readonly servicioYo = inject(ServicioYo);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly esperaReintento = inject(ESPERA_REINTENTO_LECTURA);

  protected readonly grupoActivo = inject(ServicioGrupoActivo);
  protected readonly activo = this.grupoActivo.activo;
  protected readonly fechaHoraLegible = fechaHoraLegible;

  private readonly idTarea = Number(this.ruta.snapshot.paramMap.get('idTarea'));

  protected readonly detalle = signal<RespuestaTareaDetallada | null>(null);
  protected readonly cargando = signal(false);
  protected readonly noEncontrado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly estados = signal<RespuestaEstadoCatalogo[]>([]);
  protected readonly estadosAsignacion = signal<RespuestaEstadoCatalogo[]>([]);
  protected readonly unidades = signal<RespuestaOpcionCatalogo[]>([]);

  protected readonly esAdministrador = signal(false);
  private readonly idUsuario = signal<number | null>(null);

  /** Integrantes del grupo tal cual los devuelve la API (todos los estados). */
  private readonly integrantesTodos = signal<RespuestaIntegrante[]>([]);
  /** idEstado de "ACTIVO" para INTEGRANTE_GRUPO; null hasta que llegue el catálogo. */
  private readonly idEstadoActivoIntegrante = signal<number | null>(null);

  /** Sin grupo activo no hay nada que administrar, aunque la persona sea admin. */
  protected readonly puedeAdministrar = computed(() =>
    puedeAdministrarGrupo(this.activo()?.miRol, this.esAdministrador()),
  );

  /** `quien` para `AccionesTarea`: el usuario autenticado y su rol en el grupo activo. */
  protected readonly quien = computed<QuienConfirma>(() => ({
    idUsuario: this.idUsuario() ?? -1,
    miRol: this.activo()?.miRol ?? null,
    esAdministrador: this.esAdministrador(),
  }));

  /** Código de estado actual de la tarea, resuelto contra el catálogo recibido. */
  protected readonly codigoActual = computed<CodigoEstadoTarea | null>(() => {
    const tarea = this.detalle()?.tarea;
    if (!tarea) return null;
    const estado = this.estados().find((candidato) => candidato.idEstado === tarea.idEstado);
    return (estado?.codigo as CodigoEstadoTarea | undefined) ?? null;
  });

  /** Tono del chip de estado; los estados finales sin tono propio quedan neutros. */
  protected readonly tonoEstado = computed(() => {
    const codigo = this.codigoActual();
    return (codigo && TONO_ESTADO[codigo]) ?? '';
  });

  /** Una tarea es final (`COMPLETADA`/`NO_REALIZADA`/`CANCELADA`) cuando no tiene transiciones. */
  protected readonly esFinal = computed(() => {
    const codigo = this.codigoActual();
    return codigo !== null && TRANSICIONES[codigo].length === 0;
  });

  /**
   * "Reasignar" sólo para quien administra el grupo y mientras la tarea no
   * sea final. Exige `codigoActual() !== null` (catálogo de estados ya
   * cargado): sin eso no se puede saber si la tarea es final, y mostrar el
   * formulario para ocultarlo enseguida es un parpadeo.
   */
  protected readonly puedeReasignar = computed(
    () =>
      this.puedeAdministrar() &&
      this.detalle() !== null &&
      this.codigoActual() !== null &&
      !this.esFinal(),
  );

  /** Integrantes ACTIVOS del grupo, sin el responsable actual (no tiene sentido reasignarle a sí mismo). */
  protected readonly integrantesParaReasignar = computed(() => {
    const idActivo = this.idEstadoActivoIntegrante();
    if (idActivo === null) return [];
    const idResponsableActual = this.detalle()?.tarea.responsable?.idUsuario ?? null;
    return this.integrantesTodos().filter(
      (integrante) =>
        integrante.idEstado === idActivo && integrante.idUsuario !== idResponsableActual,
    );
  });

  protected readonly formularioReasignar = this.fb.group({
    idUsuario: this.fb.control<number | null>(null, Validators.required),
    motivo: ['', Validators.maxLength(500)],
  });

  protected readonly reasignando = signal(false);
  protected readonly errorReasignar = signal<string | null>(null);
  protected readonly erroresReasignar = signal<Record<string, string>>({});
  protected readonly confirmacionReasignar = signal<string | null>(null);

  /** idGrupo con el que ya se cargó (o se intentó cargar) el detalle; ver `FichaAdulto` para el razonamiento completo. */
  private idGrupoCargado: number | null = null;
  /** Carga en curso del detalle: una carga nueva la cancela, así una respuesta vieja nunca pisa a una nueva. */
  private suscripcionCarga: Subscription | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.suscripcionCarga?.unsubscribe());
    effect(() => {
      const grupo = this.activo();
      if (this.idGrupoCargado === null) {
        if (grupo) {
          this.idGrupoCargado = grupo.idGrupo;
          this.cargar(grupo.idGrupo);
          this.cargarIntegrantes(grupo.idGrupo);
        }
        // Sigue sin grupo activo (todavía cargando o no hay ninguno): se espera.
        return;
      }
      if (!grupo || grupo.idGrupo !== this.idGrupoCargado) {
        // El grupo activo cambió de verdad mientras se veía este detalle:
        // nunca se muestran datos del grupo anterior.
        this.router.navigateByUrl('/tareas');
      }
    });
  }

  ngOnInit(): void {
    this.servicioYo.obtener().subscribe({
      next: (yo) => {
        this.idUsuario.set(yo.idUsuario);
        this.esAdministrador.set(yo.esAdministrador);
      },
      // Defensivo: sin esto no se muestran acciones de coordinador/admin.
      error: () => undefined,
    });
    this.servicioCatalogos.estados('TAREA_CUIDADO', 'ESTADO').subscribe({
      next: (estados) => this.estados.set(estados),
      error: () => undefined,
    });
    this.servicioCatalogos.estados('ASIGNACION_TAREA', 'ESTADO').subscribe({
      next: (estados) => this.estadosAsignacion.set(estados),
      error: () => undefined,
    });
    this.servicioCatalogos.estados('INTEGRANTE_GRUPO', 'ESTADO').subscribe({
      next: (estados) => {
        const activo = estados.find((estado) => estado.codigo === 'ACTIVO');
        this.idEstadoActivoIntegrante.set(activo?.idEstado ?? null);
      },
      error: () => undefined,
    });
    this.servicioCatalogos.opciones('UNIDAD_DOSIS').subscribe({
      next: (opciones) => this.unidades.set(opciones),
      error: () => undefined,
    });
  }

  protected descripcionEstado(idEstado: number): string {
    return this.estados().find((estado) => estado.idEstado === idEstado)?.descripcion ?? '';
  }

  protected descripcionEstadoAsignacion(idEstado: number): string {
    return this.estadosAsignacion().find((estado) => estado.idEstado === idEstado)?.descripcion ?? '';
  }

  protected descripcionUnidad(idUnidadCantidad: number): string {
    return this.unidades().find((opcion) => opcion.idOpcion === idUnidadCantidad)?.descripcion ?? '';
  }

  /** "<anterior o Creada> → <nuevo>" de una fila del historial. */
  protected etiquetaTransicion(item: RespuestaHistorialEstado): string {
    const anterior =
      item.idEstadoAnterior === null ? 'Creada' : this.descripcionEstado(item.idEstadoAnterior);
    return `${anterior} → ${this.descripcionEstado(item.idEstadoNuevo)}`;
  }

  protected mensajeReasignar(): string | null {
    return mensajeDeCampo(
      this.formularioReasignar.controls.idUsuario,
      this.erroresReasignar(),
      'idUsuario',
      'Elige un integrante',
    );
  }

  /**
   * Recarga el detalle completo (historial y asignaciones incluidos): al
   * reintentar o tras `actualizada` de `AccionesTarea`. En ese caso la
   * tarea que devolvió la API se aplica de inmediato (estado, confirmación)
   * y la lectura se repite mientras siga mostrando el estado anterior.
   */
  protected recargar(tareaActualizada?: RespuestaTarea): void {
    const grupo = this.activo();
    if (!grupo) return;
    if (tareaActualizada) {
      this.aplicarTarea(tareaActualizada);
    }
    this.cargar(grupo.idGrupo, {
      // Si la tarea quedó cerrada, sus acciones desaparecen: el foco va al
      // título "Datos de la tarea" en vez de perderse en `body`.
      alTerminar: () => rescatarFoco(porId('tarea-datos-titulo'), this.injector),
      refleja: tareaActualizada
        ? (detalle) => detalle.tarea.idEstado === tareaActualizada.idEstado
        : undefined,
    });
  }

  protected reasignar(): void {
    const grupo = this.activo();
    if (!grupo || this.reasignando()) return;
    this.formularioReasignar.markAllAsTouched();
    if (this.formularioReasignar.invalid) {
      this.enfocarPrimerInvalidoDeReasignar();
      return;
    }

    const { idUsuario, motivo } = this.formularioReasignar.getRawValue();
    const solicitud: SolicitudAsignarTarea = { idUsuario: idUsuario!, motivo: textoONulo(motivo) };

    this.errorReasignar.set(null);
    this.erroresReasignar.set({});
    this.confirmacionReasignar.set(null);
    this.reasignando.set(true);
    this.servicioTareas.asignar(grupo.idGrupo, this.idTarea, solicitud).subscribe({
      next: (tareaActualizada) => {
        this.reasignando.set(false);
        this.formularioReasignar.reset({ idUsuario: null, motivo: '' });
        this.confirmacionReasignar.set('Responsable actualizado.');
        // "Responsable" cambia de inmediato con la tarea que devuelve
        // `asignar()`; el historial de asignaciones exige el detalle completo,
        // que se vuelve a pedir hasta que muestre la asignación nueva ACTIVA.
        this.aplicarTarea(tareaActualizada);
        this.cargar(grupo.idGrupo, {
          refleja: (detalle) =>
            detalle.tarea.responsable?.idUsuario === solicitud.idUsuario &&
            detalle.asignaciones.some(
              (asignacion) =>
                asignacion.idUsuarioAsignado === solicitud.idUsuario && asignacion.fechaTermino === null,
            ),
        });
      },
      error: (error: unknown) => {
        this.reasignando.set(false);
        const campos = erroresDeCampos(error);
        this.erroresReasignar.set(campos);
        if (Object.keys(campos).length === 0) {
          this.errorReasignar.set(mensajeDeError(error));
          mostrarAviso(porSelector('#tarea-reasignar .mv-aviso--error'), this.injector);
        } else {
          this.enfocarPrimerInvalidoDeReasignar();
        }
      },
    });
  }

  private enfocarPrimerInvalidoDeReasignar(): void {
    enfocarPrimerCampoInvalido(porSelector('#tarea-reasignar form'), this.injector);
  }

  /** Reemplaza la tarea del detalle por la que devolvió una escritura, sin esperar la recarga. */
  private aplicarTarea(tarea: RespuestaTarea): void {
    this.detalle.update((actual) => (actual ? { ...actual, tarea } : actual));
  }

  /**
   * Pide el detalle. Cancela la carga anterior que siga en curso (su
   * respuesta ya no sirve). Con `refleja` (tras una escritura) repite la
   * lectura mientras no muestre el cambio; si nunca lo muestra, conserva lo
   * que hay en pantalla y avisa, en vez de volver a pintar el estado viejo.
   */
  private cargar(idGrupo: number, opciones: OpcionesCarga = {}): void {
    const { alTerminar, refleja } = opciones;
    this.suscripcionCarga?.unsubscribe();
    this.cargando.set(true);
    this.noEncontrado.set(false);
    this.error.set(null);
    const pedir = () => this.servicioTareas.obtener(idGrupo, this.idTarea);
    const lectura = refleja ? pedirHastaQueRefleje(pedir, refleja, this.esperaReintento) : pedir();
    this.suscripcionCarga = lectura.subscribe({
      next: (detalle) => {
        this.cargando.set(false);
        if (refleja && !refleja(detalle)) {
          this.mostrarErrorDeCarga(MENSAJE_DETALLE_DESACTUALIZADO);
          alTerminar?.();
          return;
        }
        this.detalle.set(detalle);
        alTerminar?.();
      },
      error: (error: unknown) => {
        this.cargando.set(false);
        if (error instanceof HttpErrorResponse && error.status === 404) {
          this.noEncontrado.set(true);
        } else if (refleja) {
          // Tras un cambio, el aviso queda arriba de la página: se trae a la vista.
          this.mostrarErrorDeCarga(mensajeDeError(error));
        } else {
          this.error.set(mensajeDeError(error));
        }
      },
    });
  }

  private mostrarErrorDeCarga(mensaje: string): void {
    this.error.set(mensaje);
    mostrarAviso(porId('tarea-error'), this.injector);
  }

  private cargarIntegrantes(idGrupo: number): void {
    this.servicioGrupos.integrantes(idGrupo).subscribe({
      next: (integrantes) => this.integrantesTodos.set(integrantes),
      // Defensivo: sin esto, "Reasignar" simplemente no ofrece opciones.
      error: () => undefined,
    });
  }
}
