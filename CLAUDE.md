# O-stores

Plataforma multitienda: un administrador desde el que se crean y gestionan tiendas online independientes. Primeras tiendas: cartas Yu-Gi-Oh/TCG y poleras personalizadas. Proyecto personal que podría venderse a tiendas pequeñas y medianas. Mercado: Bolivia (precios en bolivianos, ejemplos de dominio `.com.bo`).

Ecosistema con Ota (asistente de WhatsApp, repo `../whatsapp-assistant`): cómo se conectan, despliegue conjunto y hoja de ruta en el archivo compartido @docs/ECOSISTEMA.md (actualizarlo al cambiar algo que toque a los dos).

## Cómo trabajar con Oscar

- Responder en español.
- Modo learning: al crear o cambiar algo, explicar en una o dos frases qué es y por qué, sin frenar el avance. Oscar tiene algo de experiencia en desarrollo web.
- Ahorro de tokens: seguir la skill `token-saver`.
- Antes de crear o rediseñar interfaz: cargar las skills `ui-design` (encargo de Oscar) y `frontend-design` (método, oficial de Anthropic). Modo oscuro por defecto.
- Al terminar la sesión o tras un push a `main`: ejecutar la skill `session-close`.
- Pedir confirmación antes de acciones externas (push, crear repos, tocar el proyecto Supabase).
- Git: cada cambio se hace en su propia rama (`feat/...`, `fix/...`, `docs/...`) y nunca directamente en `main`. Al terminar se sube la rama, se espera a que el CI salga en verde (pestaña Actions; sin sesión de `gh`, se consulta con `https://api.github.com/repos/OscarMarin-M/o-store/actions/runs?head_sha=<sha>`), se fusiona en `main` y se hace push (con confirmación).

## Dónde está cada cosa

Este archivo se carga entero en cada sesión: aquí solo va lo que hace falta siempre. Las decisiones viven en `docs/decisiones/`, por tema. **Antes de tocar un tema, leer su archivo**: explica por qué las cosas son así.

| Si vas a tocar… | Lee |
|---|---|
| Tiendas, dominios, roles, permisos, sesión, límites por IP, equipo, Ota para el dueño | `docs/decisiones/plataforma.md` |
| Productos, categorías, precios, dólar, ofertas, fotos, módulos (ropa, cartas), lo oculto por ahora | `docs/decisiones/catalogo.md` |
| Emblemas, identidad de O-store, diseños del cliente | `docs/decisiones/emblemas.md` |
| Pedidos, stock de un pedido, pago con QR, comprobante, entregas, encomiendas, clientes | `docs/decisiones/pedidos.md` |
| Vender, inventario, compras por lote, ganancia, Inicio, Reportes, bitácora | `docs/decisiones/inventario.md` |
| Listas, errores, menú, avisos o iconos del admin | `docs/decisiones/admin.md` |
| Cualquier `apps/store-*` o `libs/storefront`, SEO, carrito | `docs/decisiones/tienda.md` |
| Algo que viaje entre O-stores y Ota | `docs/ECOSISTEMA.md` (ya cargado) |
| Un fallo del equipo, Playwright a mano, comandos `--seed-…` y similares | `docs/entorno.md` |
| Cómo se llegó hasta aquí | `docs/HISTORIAL.md` |

Una decisión nueva se anota en su tema, con fecha y motivo, no aquí.

## Reglas que no se rompen

- Lo que Ota y O-stores comparten se cambia **solo en O-stores** (`contracts/src/assistant.ts`, `order-limits.ts`) y se copia con `npm run ota:sync`. Un tope o regla de la tienda nunca se escribe en el motor.
- En las tiendas públicas, ningún valor se importa del índice `@o-stores/contracts` (arrastra zod): de su archivo, p. ej. `@o-stores/contracts/errors`.
- Todo cambio de stock se anota en `stock_movements` en la misma transacción (`recordStock`), con su origen: de ahí sale la ganancia.
- Los productos no se borran, se archivan. El dinero se calcula en centavos y se cobra en BOB.
- Toda respuesta de error es un `ApiError`; un error de campo nunca queda sin mostrarse.
- Una tarea sin esperar (`void …`) captura sus errores, o Node cierra el proceso.
- No borrar las tiendas ni cuentas de prueba: las usan las e2e.

## Stack

- Node 26.13.1 (ver `.nvmrc`; en este equipo `nvm use 26.13.1`), npm 11.
- Angular 21.2.27 en todos los paquetes del framework (`@angular/ssr` y `platform-server` lo exigen alineado); si npm se atasca con peers al subir un parche, alinear todos a la vez con `--legacy-peer-deps` y comprobar que luego un `npm install` normal pasa.
- Monorepo Nx 22.7. No subir a Nx 24 ni Angular 22 sin acordarlo: Oscar pidió Angular 21.
- `apps/admin`: Angular 21.2, SPA, standalone, zoneless, SCSS, prefijo de selectores `os`, pruebas con Vitest.
- `apps/api`: NestJS 11 (webpack).
- Supabase: Postgres, Auth y Storage. Sin Docker: se usa un proyecto Supabase en la nube para desarrollo.

## Comandos

- `npx nx serve admin` — admin en http://localhost:4200 (proxy de `/api` hacia la API). Arranca también la API; no lanzar `serve api` aparte o choca en el puerto 3000. Tras cambiar `project.json` hay que reiniciarlo. Si se cae el daemon de Nx (p. ej. al instalar paquetes con el servidor abierto) la API se cierra sola: arrancar con `NX_DAEMON=false`.
- `npx nx serve api` — API en http://localhost:3000/api.
- `npx nx serve store-poleras` — tienda pública en http://localhost:4300 (o http://poleras.localhost:4300). Necesita la API: arrancar antes `serve admin`. La tienda se elige por el dominio; con localhost usa `fallbackHost` (`app.config.ts`).
- `npx nx run-many -t build` — compilar todo.
- Ota (motor, en `../whatsapp-assistant`): `npm run build` y `npm start` (puerto 3100; aplica sus migraciones al arrancar). No usar `node dist/main.js` a secas: no lee `.env`, usa un secreto de desarrollo y todo pase da «Pase inválido o vencido». Variables `ASSISTANT_*` en `.env` de O-stores y `.env` propio del motor, ambos configurados en este equipo (2026-12-10; secreto compartido igual en los dos). Orden: motor, `serve admin` (lee el `.env` al arrancar: reiniciarlo si cambia) y `serve store-poleras`.
- `npx nx test admin` / `npx nx test api` — pruebas (Vitest). Las de la API incluyen integración con Postgres en memoria (PGlite, `apps/api/src/testing/pglite.ts`): aplican las migraciones reales.
- `npm run e2e:local` — todas las pruebas de extremo a extremo en un entorno propio que se crea y se borra solo (Postgres en memoria, puertos 3900 a 3904): sin Supabase, sin servidores abiertos y sin pedir permiso. Es la de siempre; con `-- <nombre>` corre solo esas y con `-- --abrir` deja el entorno abierto para mirarlo. Ver `e2e/README.md`.
- `npm run e2e` — las de solo lectura contra desarrollo (Playwright con Edge, servidores abiertos); `npm run e2e:escribir` añade la compra completa en la tienda `prueba` (escribe en Supabase: pedir confirmación).
- `npx eslint apps/api/src libs` — lint de la API y los contratos (no tienen objetivo `lint` en Nx; el admin sí: `npx nx lint admin`).
- CI (`.github/workflows/ci.yml`, GitHub Actions): en cada push, en cualquier rama, cuatro trabajos en Linux: lint y tipos, pruebas, compilar y arrancar, y extremo a extremo (el entorno local). Sin claves ni Supabase. El lint de Nx va antes que `npx eslint` (crea el mapa del proyecto; sin él se salta la regla de límites entre módulos). El CD irá como otro trabajo con `needs: comprobar`, solo en `main`, cuando se elija hosting; sus claves, en los secretos de GitHub. El repositorio es público.
- `npx nx run api:migrate` — compila y aplica migraciones pendientes a `platform` y a cada tienda (toca Supabase: pedir confirmación).
- `node tools/sql-pendiente.mjs <esquema>:<base|módulo>:<archivo> ...` — junta migraciones de tienda en `db/sql-editor/pendiente.sql` para el SQL Editor.
- `npm run ota:sync` — copia al motor de Ota los contratos compartidos; `npm run ota:check` solo comprueba (también lo hace `nx test api`). Después: `npm run typecheck` y `npm test` en el motor, y commit en los dos.

## Arquitectura acordada

```
apps/admin            panel del administrador
apps/api              única puerta a la base de datos
apps/store-<nombre>   una app Angular SSR por tienda (store-poleras hecha)
libs/shared/contracts tipos y DTOs compartidos front/API
libs/storefront/core  capa común de tiendas: StoreContext, CatalogApi, Cart, MyOrders, formatBs
libs/ui               componentes compartidos (pendiente)
db/migrations/platform | tenant/base | tenant/modules/<modulo>
```

Reglas de datos:

- Un esquema Postgres por tienda (`tenant_<slug>`) más el esquema `platform` (tiendas, dominios, membresías).
- Columnas normales para todo lo conocido; JSONB (`attributes`) solo para lo variable. Un atributo que se estabiliza se promueve a columna con una migración.
- Las funciones propias de una tienda son módulos: migraciones extra que solo se aplican a las tiendas que los activan.
- Los front nunca consultan tablas: usan Supabase solo para sesión y subida de imágenes. Todo dato pasa por la API, que usa Kysely con `withSchema` por petición.
- `platform.stores.db_url` opcional permite mover una tienda grande a su propio proyecto.

Roles: `super_admin`, `store_owner`, `store_staff` (en `platform.memberships`) y `customer` (ficha en `tenant_<slug>.customers`; compra como invitado, sin cuenta).

## Entorno

- Oscar ejecuta él mismo en el SQL Editor los cambios de estructura (de `platform` y de las tiendas), todos juntos en un solo archivo: `db/sql-editor/pendiente.sql` (ignorado por git). Las migraciones de tienda se generan con `tools/sql-pendiente.mjs` (aplica con `search_path` y registra en `<esquema>.schema_migrations`); las de `platform` se añaden a mano con su registro en `platform.schema_migrations`. Ojo: una migración nueva de un módulo que la tienda ya tiene activo no se aplica sola; sin aplicarla, la API da "relation does not exist". La API comprueba al arrancar qué falta en `platform` y en cada tienda (`MigrationStatus`, solo lee) y lo avisa en la terminal con el comando de `sql-pendiente.mjs` ya armado; Plataforma › Tiendas muestra lo mismo al super_admin (`GET /api/platform/migrations/pending`).
- Secretos en `.env` (ignorado por git). Nunca escribir claves en archivos versionados.
- `curl` debe llevar `--limit-rate` (un hook lo exige: conexión compartida).
- Lo demás (OneDrive, Node, servidores que se quedan colgados, Playwright, Vitest) está en `docs/entorno.md`.

## Estado (2026-12-24)

Hecho y en uso en desarrollo: API, admin completo, tienda O-store (`store-poleras`), pago con QR manual, encomiendas, compras por lote con ganancia, emblemas, integración con Ota (solo lectura para el dueño), CI y pruebas e2e. En la base de desarrollo están las tiendas `poleras` (O-store), `tcg` y `prueba`. Nada desplegado todavía.

Nuevo el 2026-12-24 (elegido por Oscar): rescate de pedidos por vencer, cambios y devoluciones, promociones (por cantidad y combos), gastos, importar productos desde Excel, y planes y cobros de las tiendas. Sus migraciones (tienda 0016 a 0019 y platform 0007) ya están aplicadas en Supabase en las tres tiendas (Oscar, 2026-12-24) y las e2e de solo lectura pasan contra esa base.

Probado por Oscar: flujo de pedido, QR real, merma, Ota para ti, segunda cuenta de Google y Registrar compra con un lote ficticio (115 sudaderas). Lo nuevo, todavía no.

Por dónde seguimos: guiar a Oscar paso a paso por las pantallas de Meta (fase 0) y, con el token, conectar Ota al número de prueba.

Pendiente de Oscar:

- Probar lo nuevo a mano.
- Poner `PLATFORM_WHATSAPP` en `.env` (el botón del aviso «Tu plan venció») y decidir los precios de los planes.
- Meta, fase 0: portafolio comercial, app con número de prueba y token permanente; recarga del chip 74023540 (ver «Números de WhatsApp» en `docs/ECOSISTEMA.md`).
- Decidir hosting (Railway o VPS), dominio (`.com` o `.com.bo`), si el repositorio pasa a privado y si se añade el «monto único» con centavos por pedido.
- Elegir la siguiente función. Quedan, por orden de utilidad (ninguna aprobada): avisos de pedidos en el celular (app instalable, se termina de probar con `https`), «avísame cuando haya», cupones, medir visitas, catálogo para Meta, etiquetas y nota de venta, relacionados, preventas y compra de cartas (TCG), reseñas, favoritos.

Pendiente de Claude:

- Que Ota conozca las promociones (hoy cotiza sin ellas; el carrito sí las aplica).
- Activar RLS en `stock_movements` de cada tienda (es la única tabla de datos sin él; el esquema no está expuesto) antes de publicar.
- Tienda: que un toque dado mientras la página termina de cargar no se pierda (hoy la ficha del servidor se borra y se redibuja; ver `docs/decisiones/tienda.md`).
- Cuando Meta esté listo: túnel al puerto 3100 (cloudflared, sin instalar) y webhook verificado; después, el despliegue y el CD.
- Al desplegar: `TRUST_PROXY` en la API y en la tienda (el código ya está listo para ir detrás de un proxy, ver «Seguridad» en `docs/decisiones/plataforma.md`), cabeceras del admin en quien sirva sus archivos y URL real del admin en Supabase y en Google.
- Menor: borrar el negocio de prueba «x» del PGlite del motor (con el motor parado).

Plan completo: `C:\Users\oscar\.claude\plans\hola-quiero-iniciar-un-refactored-pancake.md`.
Plan de despliegue (borrador, pendiente de decisiones de Oscar): `C:\Users\oscar\.claude\plans\o-stores-despliegue.md`. Supabase de desarrollo está en `us-east-1`: la API debe ir cerca (costa este de EE. UU.). Acordado: un dominio genérico con subdominios al inicio; hosting entre Railway y un VPS barato (sin decidir, el VPS no se descarta); Supabase prod en proyecto aparte, plan gratuito con copia propia hasta pasar a Pro; falta elegir dominio (`.com` o `.com.bo`).
