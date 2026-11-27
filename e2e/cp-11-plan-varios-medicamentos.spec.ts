import { Locator, Page, expect, test } from '@playwright/test';

import { fechaEnDias, requerida, selloDeTiempo } from './apoyo/entorno';
import { Evidencia } from './apoyo/evidencia';
import { Grabacion } from './apoyo/grabacion';
import { ingresar } from './apoyo/sesion';

/**
 * CP-11 (HU-04) — Plan con varios medicamentos. El coordinador crea un plan
 * para el primer adulto mayor activo del grupo activo, le agrega dos
 * medicamentos con dosis, días, horario y vigencia propios, lo consulta,
 * modifica el horario de uno y comprueba que el otro no cambió.
 *
 * Las fechas van en el futuro (desde dentro de 30 días): la generación diaria
 * crea tareas para los próximos 7 días, así que el plan de prueba no genera
 * tareas ni alertas en producción. Al final se elimina el plan; si la
 * eliminación falla, se desactiva y queda constancia en la evidencia.
 *
 * Además de las capturas deja `CP-11_animacion.gif` y, con `--video`,
 * `CP-11_video.webm` (grabado después del ingreso).
 */

interface Medicamento {
  buscar: string;
  concentracion: string;
  presentacion: string;
  unidad: string;
  primeraToma: string;
  cada: string;
  durante: string;
  desde: string;
}

const MEDICAMENTO_A: Medicamento = {
  buscar: 'Losartán',
  concentracion: '50 mg',
  presentacion: 'Comprimidos',
  unidad: 'Comprimido',
  primeraToma: '08:00',
  cada: '12 horas',
  durante: '20',
  desde: fechaEnDias(30),
};

const MEDICAMENTO_B: Medicamento = {
  buscar: 'Metformina',
  concentracion: '850 mg',
  presentacion: 'Comprimidos',
  unidad: 'Comprimido',
  primeraToma: '13:00',
  cada: '24 horas',
  durante: '10',
  desde: fechaEnDias(35),
};

const UNIDAD_POR_PRESENTACION: Record<string, string> = {
  Comprimidos: 'Comprimido',
  'Cápsulas': 'Cápsula',
  Gotas: 'Gota',
  Jarabe: 'Mililitro (ml)',
  'Solución oral': 'Mililitro (ml)',
  Inyectable: 'Mililitro (ml)',
};

test.describe('CP-11 Plan con varios medicamentos', () => {
  test('coordinadorCreaPlanConDosMedicamentosIndependientes', async ({ page }, info) => {
    test.setTimeout(240_000);
    const correo = requerida('MEJOR_VEJEZ_ADMIN_CORREO');
    const clave = requerida('MEJOR_VEJEZ_ADMIN_CLAVE');
    const nombrePlan = `Prueba CP-11 ${selloDeTiempo()}`;
    const evidencia = new Evidencia('CP-11', info);
    const grabacion = new Grabacion();
    info.annotations.push({ type: 'plan', description: nombrePlan });

    await test.step('Ingresa y abre Medicamentos', async () => {
      await ingresar(page, correo, clave);
      // El video parte después del ingreso: no muestra el correo ni la clave.
      await grabacion.iniciar(page);
      await page.goto('/planes');
      await expect(page.getByRole('heading', { level: 1, name: 'Medicamentos' })).toBeVisible();
    });

    let planCreado = false;
    try {
      await test.step('1-2. Accede al adulto mayor y crea el plan', async () => {
        await page.getByRole('button', { name: 'Nuevo plan' }).click();
        const adulto = page.locator('#plan-adulto');
        await expect(adulto.locator('option').nth(1).or(page.locator('#planes-alta-error'))).toBeAttached();
        test.skip((await adulto.locator('option').count()) < 2, 'El grupo activo no tiene adultos mayores activos.');
        await adulto.selectOption({ index: 1 });
        await page.locator('#plan-nombre').fill(nombrePlan);
        await page.locator('#plan-vigente-desde').fill(fechaEnDias(30));
        await page.locator('#plan-vigente-hasta').fill(fechaEnDias(60));
        await evidencia.capturar(page, 'nuevo-plan');
        await page.getByRole('button', { name: 'Crear plan' }).click();
        await page.waitForURL(/\/planes\/\d+$/);
        planCreado = true;
        await expect(page.getByRole('heading', { level: 1, name: nombrePlan })).toBeVisible();
      });

      await test.step('3-4. Agrega el medicamento A con su dosis, días, horario y vigencia', async () => {
        await agregarMedicamento(page, MEDICAMENTO_A);
        await evidencia.capturar(page, 'medicamento-a-configurado');
        await guardarMedicamento(page);
      });

      await test.step('5-6. Agrega el medicamento B con datos distintos', async () => {
        await agregarMedicamento(page, MEDICAMENTO_B);
        await evidencia.capturar(page, 'medicamento-b-configurado');
        await guardarMedicamento(page);
      });

      const filaA = filaDe(page, MEDICAMENTO_A);
      const filaB = filaDe(page, MEDICAMENTO_B);
      let horarioB = '';
      await test.step('7-8. Guarda y consulta el plan: conserva ambos medicamentos con sus propios datos', async () => {
        await expect(page.locator('tr.medicamento')).toHaveCount(2);
        await expect(filaA.locator('[data-etiqueta="Horario"]')).toHaveText('Cada 12 h: 08:00 y 20:00');
        await expect(filaB.locator('[data-etiqueta="Horario"]')).toHaveText('13:00');
        await expect(filaA.locator('[data-etiqueta="Dosis"]')).toContainText('1 ');
        await expect(filaA.locator('[data-etiqueta="Estado"]')).toHaveText('Activo');
        await expect(filaB.locator('[data-etiqueta="Estado"]')).toHaveText('Activo');
        await expect(filaA.locator('[data-etiqueta="Vigencia"]')).not.toHaveText(
          (await filaB.locator('[data-etiqueta="Vigencia"]').innerText()).trim(),
        );
        horarioB = (await filaB.locator('[data-etiqueta="Horario"]').innerText()).trim();
        await evidencia.capturar(page, 'plan-con-dos-medicamentos');
      });

      await test.step('La modificación de un medicamento no modifica el otro', async () => {
        await filaA.getByRole('button', { name: /^Editar / }).click();
        await expect(page.getByRole('heading', { name: 'Editar medicamento' })).toBeVisible();
        await page.locator('#detalle-cada').selectOption({ label: '8 horas' });
        await evidencia.capturar(page, 'medicamento-a-editado');
        await guardarMedicamento(page);
        await expect(filaA.locator('[data-etiqueta="Horario"]')).toContainText('Cada 8 h');
        await expect(filaB.locator('[data-etiqueta="Horario"]')).toHaveText(horarioB);
        await expect(page.locator('tr.medicamento')).toHaveCount(2);
        await evidencia.capturar(page, 'solo-cambio-el-medicamento-a');
      });
    } finally {
      if (planCreado) {
        await test.step('Limpieza: eliminar el plan de prueba (o desactivarlo si no se puede)', async () => {
          if (!/\/planes\/\d+$/.test(page.url())) return;
          const menu = page.getByRole('button', { name: `Más acciones para el plan ${nombrePlan}` });
          const respuesta = page.waitForResponse((r) => r.request().method() === 'DELETE');
          page.once('dialog', (dialogo) => dialogo.accept());
          await menu.click();
          await page.getByRole('menuitem', { name: 'Eliminar' }).click();
          const eliminado = await respuesta;
          if (eliminado.ok()) {
            await page.waitForURL(/\/planes$/);
            await expect(page.getByRole('link', { name: new RegExp(`^${nombrePlan},`) })).toHaveCount(0);
            await evidencia.capturar(page, 'limpieza-plan-eliminado');
            return;
          }
          // Hallazgo del 21-11-2026: en producción, eliminar un plan con medicamentos responde 500.
          // Se deja constancia y se desactiva: con fechas futuras no genera tareas ni alertas.
          info.annotations.push({ type: 'limpieza', description: `Eliminar respondió ${eliminado.status()}; se desactivó el plan` });
          await evidencia.guardarTexto(
            'limpieza-eliminar-fallo',
            `DELETE ${new URL(eliminado.url()).pathname}\nHTTP ${eliminado.status()}\n${await eliminado.text()}`,
          );
          await menu.click();
          await page.getByRole('menuitem', { name: 'Desactivar plan' }).click();
          await expect(page.getByText('Este plan está inactivo.')).toBeVisible();
          await evidencia.capturar(page, 'limpieza-plan-desactivado');
        });
      }
      await evidencia.cerrar(page.context().browser(), grabacion);
    }
  });
});

/** Abre "Agregar medicamento", lo busca (o lo agrega al catálogo si no existe) y llena el formulario. */
async function agregarMedicamento(page: Page, m: Medicamento): Promise<void> {
  await page.getByRole('button', { name: 'Agregar medicamento' }).click();
  await expect(page.getByRole('heading', { name: 'Agregar medicamento' })).toBeVisible();

  await page.locator('#buscador-medicamento-texto').fill(m.buscar);
  const resultado = page.locator('#buscador-medicamento-resultados .resultado', { hasText: m.buscar }).first();
  const agregarAlCatalogo = page.getByRole('button', { name: `Agregar «${m.buscar}» al catálogo` });
  // Tras buscar aparecen los resultados y, siempre, la opción de agregarlo al catálogo.
  await expect(agregarAlCatalogo).toBeVisible();
  if ((await resultado.count()) > 0) {
    // Del catálogo: trae su presentación y concentración, que se conservan.
    await resultado.click();
  } else {
    await agregarAlCatalogo.click();
    await page.locator('#medicamento-nuevo-nombre').fill(m.buscar);
    await page.locator('#medicamento-nuevo-presentacion').selectOption({ label: m.presentacion });
    await page.locator('#medicamento-nuevo-concentracion').fill(m.concentracion);
    await page.getByRole('button', { name: 'Agregar al catálogo' }).click();
  }
  await expect(page.locator('.elegido__nombre')).toContainText(m.buscar);

  const presentacion = page.locator('#detalle-presentacion');
  if ((await presentacion.inputValue()) === '' || (await presentacion.locator('option:checked').innerText()).startsWith('Selecciona')) {
    await presentacion.selectOption({ label: m.presentacion });
  }
  const concentracion = page.locator('#detalle-concentracion');
  if ((await concentracion.inputValue()).trim() === '') await concentracion.fill(m.concentracion);
  await page.locator('#detalle-dosis').fill('1');
  // La unidad de la dosis sigue a la presentación elegida (cápsulas → cápsula).
  const elegida = (await presentacion.locator('option:checked').innerText()).trim();
  await page.locator('#detalle-unidad').selectOption({ label: UNIDAD_POR_PRESENTACION[elegida] ?? m.unidad });
  await page.locator('#detalle-primera-toma').fill(m.primeraToma);
  await page.locator('#detalle-cada').selectOption({ label: m.cada });
  await page.locator('#detalle-durante').fill(m.durante);
  await page.locator('#detalle-desde').fill(m.desde);
}

/** Guarda el formulario y espera que se cierre (el medicamento queda en la grilla). */
async function guardarMedicamento(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Guardar medicamento' }).click();
  await expect(page.locator('app-formulario-detalle')).toHaveCount(0, { timeout: 60_000 });
}

function filaDe(page: Page, m: Medicamento): Locator {
  return page.locator('tr.medicamento', { has: page.locator('.mv-grilla__titulo', { hasText: m.buscar }) });
}
