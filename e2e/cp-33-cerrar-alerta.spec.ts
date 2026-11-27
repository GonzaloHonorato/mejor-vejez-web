import { APIRequestContext, expect, test } from '@playwright/test';

import { requerida, selloDeTiempo } from './apoyo/entorno';
import { Evidencia } from './apoyo/evidencia';
import { Grabacion } from './apoyo/grabacion';
import { ingresar } from './apoyo/sesion';

const MENSAJE_OBLIGATORIA = 'La observación es obligatoria para cerrar la alerta.';

/**
 * CP-33 (HU-09) — Cierre de alerta con observación obligatoria. Usa la
 * primera alerta abierta del grupo activo de la cuenta (debe ser su
 * coordinador); si no hay ninguna, la prueba se omite con el motivo.
 *
 * Primero intenta cerrarla sin observación de las dos formas posibles:
 * en pantalla (pulsando "Cerrar alerta" aunque esté deshabilitado) y contra
 * la API publicada con la misma sesión (observación vacía y solo espacios,
 * que responde 422). La alerta debe seguir abierta. Después la cierra con
 * observación y comprueba quién la cerró, cuándo y el historial.
 *
 * Además de las capturas deja `CP-33_animacion.gif` y, con `--video`,
 * `CP-33_video.webm` (grabado después del ingreso).
 */
test.describe('CP-33 Cierre con observación obligatoria', () => {
  test('coordinadorCierraAlertaConObservacion', async ({ page }, info) => {
    const correo = requerida('MEJOR_VEJEZ_ADMIN_CORREO');
    const clave = requerida('MEJOR_VEJEZ_ADMIN_CLAVE');
    const observacion = `Revisada en la prueba automática CP-33 (${selloDeTiempo()}).`;
    const evidencia = new Evidencia('CP-33', info);
    const grabacion = new Grabacion();

    try {
      await test.step('Ingresa y abre la bandeja de alertas abiertas', async () => {
        await ingresar(page, correo, clave);
        // El video parte después del ingreso: no muestra el correo ni la clave.
        await grabacion.iniciar(page);
        await page.goto('/alertas');
        await expect(page.getByRole('button', { name: /Abiertas/ })).toHaveAttribute('aria-pressed', 'true');
      });

      const filas = page.locator('tr.fila-alerta');
      await expect(filas.first().or(page.locator('.mv-vacio'))).toBeVisible();
      test.skip((await filas.count()) === 0, 'No hay alertas abiertas en el grupo activo.');
      await evidencia.capturar(page, 'alertas-abiertas');

      // La petición del detalle trae la URL de la API, el grupo y la sesión.
      let urlAlerta = '';
      let autorizacion = '';
      let idAlerta = '';
      await test.step('1. Consulta una alerta abierta', async () => {
        const detalle = page.waitForRequest(
          (r) => r.method() === 'GET' && /\/api\/grupos\/\d+\/alertas\/\d+$/.test(new URL(r.url()).pathname),
        );
        await filas.first().locator('a.mv-fila__enlace').click();
        const peticion = await detalle;
        urlAlerta = peticion.url().split('?')[0];
        autorizacion = (await peticion.allHeaders())['authorization'] ?? '';
        idAlerta = urlAlerta.split('/').pop() ?? '';
        info.annotations.push({ type: 'alerta', description: idAlerta });
        await expect(page.locator('[data-prueba="estado-alerta"]')).toHaveText('Abierta');
      });

      const campo = page.getByLabel('Observación');
      const botonCerrar = page.getByRole('button', { name: 'Cerrar alerta' });

      await test.step('2-3. En pantalla: sin observación (o con solo espacios) no se cierra', async () => {
        await expect(campo).toHaveValue('');
        await expect(botonCerrar).toBeDisabled();
        // Se pulsa igual: un botón deshabilitado no envía nada y la alerta sigue abierta.
        await botonCerrar.click({ force: true });
        await expect(page.locator('[data-prueba="estado-alerta"]')).toHaveText('Abierta');
        await expect(page.getByText('Alerta cerrada.')).toHaveCount(0);
        await evidencia.capturar(page, 'intento-cerrar-sin-observacion');

        await campo.fill('   ');
        await expect(botonCerrar).toBeDisabled();
        await botonCerrar.click({ force: true });
        await expect(page.locator('[data-prueba="estado-alerta"]')).toHaveText('Abierta');
        await evidencia.capturar(page, 'intento-cerrar-solo-espacios');
      });

      await test.step('2-3. Contra la API publicada: el cierre sin observación se rechaza (422)', async () => {
        expect(autorizacion, 'la sesión del navegador debe enviar su token').toMatch(/^Bearer /);
        const registro: string[] = [];
        for (const valor of ['', '   ']) {
          const respuesta = await cerrarPorApi(page.request, urlAlerta, autorizacion, valor);
          registro.push(respuesta.texto);
          expect(respuesta.estado).toBe(422);
          expect(respuesta.cuerpo).toContain(MENSAJE_OBLIGATORIA);
        }
        await evidencia.guardarTexto('api-cierre-sin-observacion', registro.join('\n\n'));

        await page.reload();
        await expect(page.locator('[data-prueba="estado-alerta"]')).toHaveText('Abierta');
        await evidencia.capturar(page, 'sigue-abierta-tras-los-rechazos');
      });

      await test.step('4-5. Con observación se cierra y queda en estado Cerrada', async () => {
        await campo.fill(observacion);
        await expect(botonCerrar).toBeEnabled();
        await evidencia.capturar(page, 'observacion-ingresada');
        await botonCerrar.click();
        await expect(page.getByRole('status').filter({ hasText: 'Alerta cerrada.' })).toBeVisible();
        await expect(page.locator('[data-prueba="estado-alerta"]')).toHaveText('Cerrada');
      });

      await test.step('6. Registra quién la cerró, cuándo y la observación', async () => {
        const revision = page.locator('section', { has: page.getByRole('heading', { name: 'Alerta cerrada' }) });
        await expect(revision).toContainText(observacion);
        // "Nombre · dd-mm-aaaa hh:mm": el actor y la fecha y hora del cierre.
        await expect(revision.locator('p.texto-libre').first()).toHaveText(/\S.*·.*\d{1,2}:\d{2}/);
        await evidencia.capturar(page, 'alerta-cerrada-con-revisor');
      });

      await test.step('La alerta queda disponible en el historial de cerradas', async () => {
        await page.goto('/alertas');
        await page.getByRole('button', { name: /Cerradas/ }).click();
        const fila = page.locator('tr.fila-alerta', { has: page.locator(`a[href="/alertas/${idAlerta}"]`) });
        await expect(fila).toHaveCount(1);
        await expect(fila).toContainText('Cerrada');
        await evidencia.capturar(page, 'historial-cerradas');
      });
    } finally {
      await evidencia.cerrar(page.context().browser(), grabacion);
    }
  });
});

/**
 * POST del cierre con la sesión del navegador. Devuelve el estado, el cuerpo
 * y un registro tipo `curl -i` para la evidencia, con el token tapado.
 */
async function cerrarPorApi(solicitud: APIRequestContext, urlAlerta: string, autorizacion: string, observacion: string) {
  const url = `${urlAlerta}/cierre`;
  const cuerpoEnviado = JSON.stringify({ observacion });
  const respuesta = await solicitud.post(url, {
    headers: { Authorization: autorizacion, 'Content-Type': 'application/json' },
    data: cuerpoEnviado,
  });
  const cuerpo = await respuesta.text();
  const texto = [
    `$ curl -i -X POST "${url}" -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" -d '${cuerpoEnviado}'`,
    `HTTP ${respuesta.status()} ${respuesta.statusText()}`,
    cuerpo,
  ].join('\n');
  return { estado: respuesta.status(), cuerpo, texto: texto.split(autorizacion.replace(/^Bearer /, '')).join('<TOKEN>') };
}
