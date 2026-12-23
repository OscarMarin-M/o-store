# Pruebas de extremo a extremo

Playwright con el Edge del sistema, contra el entorno de desarrollo (Supabase en la nube).

1. Abrir los servidores: `npx nx serve admin` y `npx nx serve store-poleras`.
2. `npm run e2e`: solo lectura (tienda pública de O-store, permisos, secciones del admin y emblemas, a 1366 y 390 px). Los emblemas se prueban sin escribir: `prueba` no tiene el módulo de ropa, así que se le añade solo en el navegador y la prueba responde a las llamadas que guardarían algo.
3. `npm run e2e:escribir`: además el flujo de compra en la tienda `prueba`. **Escribe en Supabase**: crea un producto «Polera E2E-…» (se archiva al final), la forma de entrega «E2E Recojo» (se reutiliza) y dos pedidos (no se borran). Y la gestión del dueño (`gestion.spec.ts`): registrar una compra, vender en el mostrador, pedido a mano, encomienda con guía y foto, y ganancia del lote. Crea un producto «Gorra E2E-…» (se archiva), una compra, tres pedidos y la forma de entrega «E2E Encomienda» (se reutiliza).

Informe en `tmp/e2e/report` (`npx playwright show-report tmp/e2e/report`); capturas y trazas de los fallos en `tmp/e2e/results`.

Las sesiones salen de las cuentas de prueba (`env.ts`) con un enlace mágico generado con la clave de servicio, sin contraseñas ni correos. Para las pruebas de Plataforma, poner `E2E_SUPER_ADMIN=<correo del super_admin>` en `.env`.

Cualquier `console.error` o excepción del navegador hace fallar la prueba.
