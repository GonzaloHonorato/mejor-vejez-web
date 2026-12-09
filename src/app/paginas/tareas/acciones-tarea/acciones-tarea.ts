import {
  Component,
  ElementRef,
  Injector,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

import { AccionMenu, BotonDividido } from '../../../compartido/boton-dividido/boton-dividido';

import {
  CodigoEstadoTarea,
  ETIQUETA_ACCION,
  QuienConfirma,
  accionesDisponibles,
  requiereObservacion,
} from '../../../nucleo/tareas/estados-tarea';
import { RespuestaEstadoCatalogo } from '../../../nucleo/catalogos/servicio-catalogos';
import { formatearHora } from '../../../nucleo/fechas';
import { mensajeDeCampo, mensajeDeError } from '../../../nucleo/http/mensaje-de-error';
import { RespuestaTarea } from '../../../nucleo/tareas/modelos-tareas';
import { ServicioTareas } from '../../../nucleo/tareas/servicio-tareas';
import {
  devolverFoco,
  enfocarPrimerCampoInvalido,
  mostrarAviso,
  mostrarSeccion,
  primeroQueExista,
  rescatarFoco,
} from '../../../nucleo/foco';

/** Límite de caracteres del motivo de cancelación. */
const LARGO_MAXIMO_MOTIVO = 200;
/** Límite de caracteres de la observación de cierre (NO_REALIZADA y el resto). */
const LARGO_MAXIMO_OBSERVACION = 1000;

/** Ítem del menú que completa la tarea con una observación opcional. */
export const ETIQUETA_COMPLETAR_CON_OBSERVACION = 'Completar con observación';

/** Siguiente paso natural de una tarea: se muestra como la única acción principal. */
const ACCIONES_PRINCIPALES: CodigoEstadoTarea[] = ['EN_CURSO', 'COMPLETADA'];

/**
 * Botones de acción de una tarea de cuidado (`PENDIENTE`/`EN_CURSO` → su
 * próximo estado), compartidos por la agenda (`Tareas`) y el detalle de la
 * tarea. Las acciones permitidas se calculan con `accionesDisponibles`:
 * nunca ofrece una transición que `quien` no pueda ejecutar. Se ve una sola
 * acción principal (Iniciar si está pendiente, Completar si está en curso);
 * el resto va al menú del botón combinado (Cancelar, en color de peligro).
 *
 * `NO_REALIZADA` y `CANCELADA` exigen una observación: el botón
 * no llama a la API de inmediato, abre un `<textarea>` en línea con
 * "Confirmar"/"Volver" (mismo patrón que "Desactivar" un contacto principal
 * en `ContactosAdulto`), y solo "Confirmar" con texto no vacío dispara
 * `ServicioTareas.cambiarEstado`.
 *
 * Completar admite una observación OPCIONAL: el botón principal
 * "Completar" sigue siendo de un clic, y el ítem "Completar con
 * observación" del menú abre el mismo `<textarea>` sin exigir texto.
 */
@Component({
  selector: 'app-acciones-tarea',
  imports: [ReactiveFormsModule, BotonDividido],
  templateUrl: './acciones-tarea.html',
  styleUrl: './acciones-tarea.scss',
})
export class AccionesTarea {
  private readonly servicioTareas = inject(ServicioTareas);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly tarea = input.required<RespuestaTarea>();
  readonly idGrupo = input.required<number>();
  readonly estados = input.required<RespuestaEstadoCatalogo[]>();
  readonly quien = input.required<QuienConfirma>();
  readonly actualizada = output<RespuestaTarea>();

  protected readonly etiquetaAccion = ETIQUETA_ACCION;
  protected readonly requiereObservacion = requiereObservacion;

  protected readonly enviando = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Acción con el campo de observación abierto (`NO_REALIZADA`/`CANCELADA`, o `COMPLETADA` opcional); null si ninguna. */
  protected readonly accionPidiendoObservacion = signal<CodigoEstadoTarea | null>(null);
  /** Observación/motivo de la acción en curso; validadores (`required`/`maxLength`) se fijan al abrirla. */
  protected readonly controlObservacion = this.fb.control('', Validators.required);

  /** Código de estado actual de la tarea, resuelto contra el catálogo recibido. */
  protected readonly codigoActual = computed<CodigoEstadoTarea | null>(() => {
    const idEstado = this.tarea().idEstado;
    const estado = this.estados().find((candidato) => candidato.idEstado === idEstado);
    return (estado?.codigo as CodigoEstadoTarea | undefined) ?? null;
  });

  /** Acciones que `quien` puede ejecutar sobre la tarea actual. */
  protected readonly acciones = computed<CodigoEstadoTarea[]>(() => {
    const codigo = this.codigoActual();
    if (codigo === null) return [];
    return accionesDisponibles(codigo, this.tarea(), this.quien());
  });

  /** La acción destacada: el siguiente estado natural, o la primera disponible. */
  protected readonly principal = computed<CodigoEstadoTarea | null>(() => {
    const acciones = this.acciones();
    return acciones.find((accion) => ACCIONES_PRINCIPALES.includes(accion)) ?? acciones[0] ?? null;
  });

  /** Las demás acciones, en el orden de `accionesDisponibles`. */
  protected readonly secundarias = computed(() =>
    this.acciones().filter((accion) => accion !== this.principal()),
  );

  /**
   * Ítems del menú del botón combinado; cancelar es destructiva. Completar
   * siempre aparece como "Completar con observación" (primero), también
   * cuando "Completar" es la acción principal de un clic.
   */
  protected readonly menu = computed<AccionMenu[]>(() => {
    const puedeCompletar = this.acciones().includes('COMPLETADA');
    const completar: AccionMenu[] = puedeCompletar
      ? [{ id: 'COMPLETADA', etiqueta: ETIQUETA_COMPLETAR_CON_OBSERVACION }]
      : [];
    const resto = this.secundarias()
      .filter((accion) => accion !== 'COMPLETADA')
      .map((accion) => ({
        id: accion,
        etiqueta: this.etiquetaAccion[accion],
        peligro: accion === 'CANCELADA',
      }));
    return [...completar, ...resto];
  });

  /** Nombre accesible del segmento que abre el menú, con el mismo título y hora. */
  protected ariaLabelMenu(): string {
    return `Más acciones para ${this.descripcionTarea()}`;
  }

  /**
   * Título, adulto mayor y hora de la tarea: distingue dos tareas con el mismo
   * título en la agenda. Da el nombre del principal ("Iniciar: Losartán 50 mg,
   * Rosa González, 08:00") y del segmento.
   */
  protected descripcionTarea(): string {
    const tarea = this.tarea();
    return `${tarea.titulo}, ${tarea.nombreAdulto}, ${formatearHora(tarea.fechaHorario)}`;
  }

  protected etiquetaObservacion(accion: CodigoEstadoTarea): string {
    if (accion === 'CANCELADA') return 'Motivo';
    return requiereObservacion(accion) ? 'Observación' : 'Observación (opcional)';
  }

  protected largoMaximoObservacion(accion: CodigoEstadoTarea): number {
    return accion === 'CANCELADA' ? LARGO_MAXIMO_MOTIVO : LARGO_MAXIMO_OBSERVACION;
  }

  /** Mensaje de "campo requerido" vía el helper compartido; solo una vez tocado el control (evita ruido). */
  protected mensajeCampoObservacion(accion: CodigoEstadoTarea): string | null {
    return mensajeDeCampo(
      this.controlObservacion,
      {},
      'observacion',
      accion === 'CANCELADA' ? 'Ingresa el motivo de la cancelación' : 'Ingresa la observación',
    );
  }

  /** Click en un botón de acción: si exige observación, abre el textarea; si no, llama a la API. */
  protected elegir(accion: CodigoEstadoTarea): void {
    this.error.set(null);
    if (requiereObservacion(accion)) {
      this.abrirObservacion(accion);
      return;
    }
    this.enviar(accion, null);
  }

  /**
   * Abre el `<textarea>` de observación de `accion`: obligatorio para
   * `NO_REALIZADA`/`CANCELADA`, opcional para el resto (Completar).
   */
  private abrirObservacion(accion: CodigoEstadoTarea): void {
    this.accionPidiendoObservacion.set(accion);
    const largoMaximo = Validators.maxLength(this.largoMaximoObservacion(accion));
    this.controlObservacion.setValidators(
      requiereObservacion(accion) ? [Validators.required, largoMaximo] : [largoMaximo],
    );
    this.controlObservacion.reset('');
    // El botón que se pulsó desaparece: el campo nuevo se trae a la vista y
    // recibe el foco.
    const host = this.elemento.nativeElement;
    mostrarSeccion(() => host.querySelector('.mv-campo'), this.injector);
  }

  /**
   * "Confirmar" del textarea de observación: nunca llama a la API con el
   * campo inválido (vacío cuando es obligatoria, o muy largo). Una
   * observación opcional en blanco se envía como `null`.
   */
  protected confirmar(): void {
    const accion = this.accionPidiendoObservacion();
    if (!accion) return;

    if (this.controlObservacion.invalid) {
      this.controlObservacion.markAsTouched();
      enfocarPrimerCampoInvalido(() => this.elemento.nativeElement, this.injector);
      return;
    }

    const observacion = this.controlObservacion.value.trim();
    this.enviar(accion, observacion === '' ? null : observacion);
  }

  /**
   * Ítem elegido en el menú del botón combinado (su `id` es el código de
   * estado). Completar desde el menú abre la observación opcional.
   */
  protected elegirDelMenu(id: string): void {
    const accion = id as CodigoEstadoTarea;
    if (accion === 'COMPLETADA') {
      this.error.set(null);
      this.abrirObservacion(accion);
      return;
    }
    this.elegir(accion);
  }

  /** "Volver" del textarea de observación: descarta lo escrito y vuelve a los botones. */
  protected volver(): void {
    this.accionPidiendoObservacion.set(null);
    this.controlObservacion.reset('');
    devolverFoco(() => this.elemento.nativeElement.querySelector('.mv-boton-dividido__segmento'), this.injector);
  }

  private enviar(accion: CodigoEstadoTarea, observacion: string | null): void {
    const estado = this.estados().find((candidato) => candidato.codigo === accion);
    if (!estado) {
      this.error.set('No encontramos el estado de destino en el catálogo.');
      return;
    }

    this.enviando.set(true);
    this.servicioTareas
      .cambiarEstado(this.idGrupo(), this.tarea().idTarea, { idEstado: estado.idEstado, observacion })
      .subscribe({
        next: (tarea) => {
          this.enviando.set(false);
          this.accionPidiendoObservacion.set(null);
          this.controlObservacion.reset('');
          this.actualizada.emit(tarea);
          // Si el textarea o el botón enfocado desaparecieron (p. ej. la tarea
          // quedó sin acciones), el foco va al botón propio que quede o al
          // enlace de la fila de la agenda; nunca a `body`.
          const host = this.elemento.nativeElement;
          rescatarFoco(
            primeroQueExista(
              () => host.querySelector('.mv-boton-dividido__principal'),
              () => host.closest('tr')?.querySelector('a[href]'),
            ),
            this.injector,
          );
        },
        error: (error: unknown) => {
          this.enviando.set(false);
          this.error.set(mensajeDeError(error));
          mostrarAviso(() => this.elemento.nativeElement.querySelector('.mv-aviso--error'), this.injector);
        },
      });
  }
}
