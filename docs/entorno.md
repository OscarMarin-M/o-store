# Entorno de desarrollo

Problemas de este equipo ya resueltos y comandos de uso puntual. Leer cuando algo del entorno falle, antes de usar Playwright a mano o de escribir pruebas.

## Equipo y servidores

- La carpeta está dentro de OneDrive. Si `npm install` falla por archivos bloqueados, pausar OneDrive y reintentar.
- nvm-windows 1.1.10 no puede descargar versiones nuevas de Node; se instalan copiando el zip oficial a `%APPDATA%\nvm\v<versión>`.
- La terminal de VS Code es PowerShell y su política de ejecución bloqueaba `npx.ps1`; se arregla con `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (o usar `npx.cmd`).
- npm 11 no ejecuta scripts de instalación de dependencias sin aprobarlos (`npm install-scripts`); hasta ahora no ha hecho falta.
- Git no traía gestor de credenciales configurado; este repo usa `credential.helper=manager` (config local), con lo que Claude puede hacer push desde su shell. Sigue pidiendo confirmación antes.
- `DATABASE_URL` debe ser la del Session pooler (`...pooler.supabase.com`, usuario `postgres.<ref>`); la conexión directa `db.<ref>.supabase.co` es solo IPv6 y no resuelve desde este equipo.
- `PORT` en `.env` es el puerto de la API (3000, al que apunta el proxy del admin), no el de Postgres.
- Con `NX_DAEMON=false`, `serve admin` arranca la API pero no la recompila al cambiar archivos: usarlo solo si el daemon falla, y reiniciar tras cambios de la API.
- `TaskStop` de un `nx serve` deja procesos huérfanos ocupando los puertos: cerrarlos por PID (`taskkill /T /F /PID <pid>`), solo los míos.
- Si una página de la tienda no refleja un cambio tras un error de compilación, reiniciar `serve store-poleras`: el recompilado incremental puede dejar una página con la versión vieja.
- La API ya no se cierra al perder la red (2026-12-22: `createPool` escucha los errores del pool y de cada conexión, y `OrdersExpiryJob` captura los suyos). Toda tarea sin esperar (`void …`) debe capturar sus errores, o Node cierra el proceso. Si aun así Nx la deja cerrada «esperando cambios», tocar un archivo de `apps/api` (`touch apps/api/src/main.ts`) la vuelve a arrancar.
- Si se crea el archivo de una página después de añadir su ruta, `serve admin` falla («Cannot find module») y no reintenta solo: tocar `app.routes.ts`.

## Pruebas y Playwright

- Revisar interfaz sin navegador integrado: `playwright-core` (en el scratchpad, sin descargar navegadores) con el Edge del sistema (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`); capturas a 390 px y 1366 px, y comprobar desborde horizontal y errores de consola. En Git Bash, `MSYS_NO_PATHCONV=1` para pasar rutas que empiezan por `/`. El tema claro de la tienda se activa con `data-theme="light"` en `<html>` (no con `colorScheme` de Playwright).
- Entrar al admin en Playwright sin contraseña: generar la sesión de una cuenta de prueba con `auth.admin.generateLink({ type: 'magiclink' })` y `verifyOtp({ token_hash })` (clave de servicio de `.env`) y ponerla en localStorage (`sb-<ref>-auth-token`) con `addInitScript`. Para ver pantallas con datos sin tocar la base, interceptar la API con `page.route`.
- En pruebas con Playwright, una subida interceptada de un archivo elegido del disco llega sin cuerpo (`postDataBuffer` null); no es un fallo del admin.
- E2E: Node no resuelve `<slug>.localhost` (Edge sí): sin navegador se pide a `localhost:4300` con cabecera `Host` (`storeFetch`). La tienda llega pintada del servidor y no responde hasta hidratar: reintentar el clic o esperar el efecto (carrito, localStorage). Estado publicado de producto = `active`.
- Vitest de la API no compila la sintaxis `@decorador`: en los spec se aplican como funciones (`Post('x')(proto, key, desc)`, ver `common/rate-limit.spec.ts`). Un spec suelto se ejecuta desde `apps/api` (`npx vitest run src/...`). Si todos los spec fallan con «Cannot read properties of undefined (reading 'config')», la terminal está en `c:\…` con minúscula: entrar con `cd "C:/…"`.

## Ver algo sin tocar Supabase ni la base de Ota

- **Bandeja de WhatsApp con datos inventados:** las tiendas de prueba no tienen activada la opción `assistant`. Se copia `../whatsapp-assistant/.data/pglite` a una carpeta temporal y se arranca `node dist/main.js` con `PGLITE_DIR` en la copia y un `OSTORES_SHARED_SECRET` inventado. En una prueba temporal de Playwright, `page.route` añade la opción en la respuesta de `/api/stores` y devuelve un pase firmado con esa clave en `/assistant/pass`. Así también se prueba una migración del motor antes de que toque la base local.
- **Por qué falló el CI, sin sesión de `gh`:** `/actions/runs/<id>/jobs` dice qué paso falló y `/check-runs/<id del trabajo>/annotations` trae el mensaje de la prueba. Los registros completos sí piden sesión. Sin sesión hay 60 consultas por hora.

## Comandos de uso puntual

- `node tools/ci/arranque.mjs` — tras compilar, arranca la API y la tienda con datos de mentira (puertos 3990 y 3991) y comprueba que responden: detecta errores que la compilación no ve (dependencias de Nest).
- `node dist/apps/api/main.js --grant-super-admin <correo>` — da `super_admin` a una cuenta ya creada en Supabase Auth.
- `node dist/apps/api/main.js --seed-demo <slug>` — productos de prueba (fotos en `tools/demo/poleras`), categorías, guías de tallas y formas de entrega en una tienda con el módulo de ropa. Se puede repetir sin duplicar.
- `node tools/emblems/<colección>.mjs` — regenera los SVG dibujados por Claude Code en `emblemas/<colección>/` (ayudas de trazo en `tools/emblems/ink.mjs`).
- `node dist/apps/api/main.js --seed-ostore <slug>` — convierte una tienda de ropa en O-store: nombre, lema, colores, logo, icono, redes y colección de emblemas (archiva DEMO-01…08). Se puede repetir.
- `node dist/apps/api/main.js --refresh-slugs <slug>` — pone a cada producto de la tienda la dirección de su nombre actual (toca Supabase: pedir confirmación).
- `node dist/apps/api/main.js --prepare-photos <slug>` — crea las versiones pequeñas de las fotos de producto que no las tienen y cambia su ruta (toca Supabase: pedir confirmación). Se puede repetir; hace falta tras `--seed-demo` y `--seed-ostore`.
- `npx nx g @nx/angular:library --directory=libs/<ruta>` — nueva librería.
