# Pruebas de extremo a extremo

Playwright con el Edge del sistema. Dos maneras:

## En local, sin Supabase (la de todos los días)

`npm run e2e:local` compila las tres aplicaciones, levanta una base en memoria (PGlite) con todas las migraciones del repositorio, simula las cuentas y Storage de Supabase, carga las tiendas de prueba y pasa **todas** las pruebas, también las que escriben. Tarda cerca de un minuto, empieza de cero cada vez y no toca nada de fuera; usa los puertos 3900 a 3904, así que convive con los servidores abiertos. También corre en el CI.

- `npm run e2e:local -- promociones`: solo un archivo (lo que sigue a `--` va a Playwright).
- `npm run e2e:local -- --abrir`: lo deja abierto para probar a mano algo cuya migración aún no está en Supabase. Se entra al admin (http://localhost:3901) con cualquier contraseña.
- Registros de la API y la tienda en `tmp/e2e/local`. Piezas en `e2e/local/`: `postgres.mjs`, `supabase.mjs` y `arrancar.mjs`.

## Contra el entorno de desarrollo (Supabase en la nube)

1. Abrir los servidores: `npx nx serve admin` y `npx nx serve store-poleras`.
2. `npm run e2e`: solo lectura (tienda pública de O-store, permisos, secciones del admin y emblemas, a 1366 y 390 px). Los emblemas se prueban sin escribir: `prueba` no tiene el módulo de ropa, así que se le añade solo en el navegador y la prueba responde a las llamadas que guardarían algo.
3. `npm run e2e:escribir`: además el flujo de compra en la tienda `prueba`. **Escribe en Supabase**: crea un producto «Polera E2E-…» (se archiva al final), la forma de entrega «E2E Recojo» (se reutiliza) y dos pedidos (no se borran). Y la gestión del dueño (`gestion.spec.ts`): registrar una compra, vender en el mostrador, pedido a mano, encomienda con guía y foto, y ganancia del lote. Crea un producto «Gorra E2E-…» (se archiva), una compra, tres pedidos y la forma de entrega «E2E Encomienda» (se reutiliza). También escriben `pedidos-por-vencer`, `cambios`, `promociones`, `gastos`, `importar` y `planes` (este último necesita `E2E_SUPER_ADMIN`): al terminar archivan sus productos y borran sus promociones, gastos, categoría y plan; los pedidos quedan.

Informe en `tmp/e2e/report` (`npx playwright show-report tmp/e2e/report`); capturas y trazas de los fallos en `tmp/e2e/results`.

Las sesiones salen de las cuentas de prueba (`env.ts`) con un enlace mágico generado con la clave de servicio, sin contraseñas ni correos. Para las pruebas de Plataforma, poner `E2E_SUPER_ADMIN=<correo del super_admin>` en `.env`.

Cualquier `console.error` o excepción del navegador hace fallar la prueba.
