# O-stores

Plataforma multitienda: un administrador desde el que se crean y gestionan tiendas online independientes. Primeras tiendas: cartas Yu-Gi-Oh/TCG y poleras personalizadas. Proyecto personal que podría venderse a tiendas pequeñas y medianas. Mercado: Bolivia (precios en bolivianos, ejemplos de dominio `.com.bo`).

## Cómo trabajar con Oscar

- Responder en español.
- Modo learning: al crear o cambiar algo, explicar en una o dos frases qué es y por qué, sin frenar el avance. Oscar tiene algo de experiencia en desarrollo web.
- Ahorro de tokens: seguir la skill `token-saver`.
- Antes de crear o rediseñar interfaz: cargar las skills `ui-design` (encargo de Oscar) y `frontend-design` (método, oficial de Anthropic). Modo oscuro por defecto.
- Al terminar la sesión o tras un push a `main`: ejecutar la skill `session-close`.
- Pedir confirmación antes de acciones externas (push, crear repos, tocar el proyecto Supabase).
- Git: cada cambio se hace en su propia rama (`feat/...`, `fix/...`, `docs/...`) y nunca directamente en `main`. Al terminar y comprobar que funciona, se fusiona en `main` y se hace push (con confirmación).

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
- `npx nx test admin` / `npx nx test api` — pruebas (Vitest). Las de la API incluyen integración con Postgres en memoria (PGlite, `apps/api/src/testing/pglite.ts`): aplican las migraciones reales.
- `npx eslint apps/api/src libs/shared/contracts/src` — lint de la API y los contratos (no tienen objetivo `lint` en Nx; el admin sí: `npx nx lint admin`).
- `npx nx run api:migrate` — compila y aplica migraciones pendientes a `platform` y a cada tienda (toca Supabase: pedir confirmación).
- `node dist/apps/api/main.js --grant-super-admin <correo>` — da `super_admin` a una cuenta ya creada en Supabase Auth.
- `node dist/apps/api/main.js --seed-demo <slug>` — productos de prueba (fotos en `tools/demo/poleras`), categorías, guías de tallas y formas de entrega en una tienda con el módulo de ropa. Se puede repetir sin duplicar.
- `node tools/emblems/<colección>.mjs` — regenera los SVG dibujados por Claude Code en `emblemas/<colección>/` (ayudas de trazo en `tools/emblems/ink.mjs`).
- `node dist/apps/api/main.js --seed-ostore <slug>` — convierte una tienda de ropa en O-store: nombre, lema, colores, logo, icono, redes y colección de emblemas (archiva DEMO-01…08). Se puede repetir.
- `node tools/sql-pendiente.mjs <esquema>:<base|módulo>:<archivo> ...` — junta migraciones de tienda en `db/sql-editor/pendiente.sql` para el SQL Editor.
- `npx nx g @nx/angular:library --directory=libs/<ruta>` — nueva librería.

## Arquitectura acordada

```
apps/admin            panel del administrador
apps/api              única puerta a la base de datos
apps/store-<nombre>   una app Angular SSR por tienda (store-poleras hecha)
libs/shared/contracts tipos y DTOs compartidos front/API (pendiente)
libs/storefront/core  capa común de tiendas: StoreContext, CatalogApi, Cart, MyOrders, formatBs
libs/ui               componentes compartidos (pendiente)
db/migrations/platform | tenant/base | tenant/modules/<modulo>   (pendiente)
```

Reglas de datos:

- Un esquema Postgres por tienda (`tenant_<slug>`) más el esquema `platform` (tiendas, dominios, membresías).
- Columnas normales para todo lo conocido; JSONB (`attributes`) solo para lo variable. Un atributo que se estabiliza se promueve a columna con una migración.
- Las funciones propias de una tienda son módulos: migraciones extra que solo se aplican a las tiendas que los activan.
- Los front nunca consultan tablas: usan Supabase solo para sesión y subida de imágenes. Todo dato pasa por la API, que usa Kysely con `withSchema` por petición.
- `platform.stores.db_url` opcional permite mover una tienda grande a su propio proyecto.

Roles: `super_admin`, `store_owner`, `store_staff` (en `platform.memberships`) y `customer` (ficha en `tenant_<slug>.customers`; debe iniciar sesión para comprar, con Google o correo).

## Entorno

- La carpeta está dentro de OneDrive. Si `npm install` falla por archivos bloqueados, pausar OneDrive y reintentar.
- nvm-windows 1.1.10 no puede descargar versiones nuevas de Node; se instalan copiando el zip oficial a `%APPDATA%\nvm\v<versión>`.
- La terminal de VS Code es PowerShell y su política de ejecución bloqueaba `npx.ps1`; se arregla con `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (o usar `npx.cmd`).
- npm 11 no ejecuta scripts de instalación de dependencias sin aprobarlos (`npm install-scripts`); hasta ahora no ha hecho falta.
- Git no traía gestor de credenciales configurado; este repo usa `credential.helper=manager` (config local), con lo que Claude puede hacer push desde su shell. Sigue pidiendo confirmación antes.
- `DATABASE_URL` debe ser la del Session pooler (`...pooler.supabase.com`, usuario `postgres.<ref>`); la conexión directa `db.<ref>.supabase.co` es solo IPv6 y no resuelve desde este equipo.
- Oscar ejecuta él mismo en el SQL Editor los cambios de estructura (de `platform` y de las tiendas), todos juntos en un solo archivo: `db/sql-editor/pendiente.sql` (ignorado por git). Las migraciones de tienda se generan con `tools/sql-pendiente.mjs` (aplica con `search_path` y registra en `<esquema>.schema_migrations`); las de `platform` se añaden a mano con su registro en `platform.schema_migrations`. Ojo: una migración nueva de un módulo que la tienda ya tiene activo no se aplica sola; sin aplicarla, la API da "relation does not exist".
- `PORT` en `.env` es el puerto de la API (3000, al que apunta el proxy del admin), no el de Postgres.
- Secretos en `.env` (ignorado por git). Nunca escribir claves en archivos versionados.
- Revisar interfaz sin navegador integrado: `playwright-core` (en el scratchpad, sin descargar navegadores) con el Edge del sistema (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`); capturas a 390 px y 1366 px, y comprobar desborde horizontal y errores de consola. En Git Bash, `MSYS_NO_PATHCONV=1` para pasar rutas que empiezan por `/`.
- En pruebas con Playwright, una subida interceptada de un archivo elegido del disco llega sin cuerpo (`postDataBuffer` null); no es un fallo del admin.
- Con `NX_DAEMON=false`, `serve admin` arranca la API pero no la recompila al cambiar archivos: usarlo solo si el daemon falla, y reiniciar tras cambios de la API.
- `TaskStop` de un `nx serve` deja procesos huérfanos ocupando los puertos: cerrarlos por PID (`taskkill /T /F /PID <pid>`), solo los míos.
- Si una página de la tienda no refleja un cambio tras un error de compilación, reiniciar `serve store-poleras`: el recompilado incremental puede dejar una página con la versión vieja.
- `curl` debe llevar `--limit-rate` (un hook lo exige: conexión compartida).

## Estado

- Fase 0: monorepo creado, `admin` y `api` compilan. Remoto `origin` = https://github.com/OscarMarin-M/o-store.git. `main` subido y con seguimiento de `origin/main`. Proyecto Supabase creado y `.env` completo.
- Fase 0.5: `CLAUDE.md`, skills y hook de cierre creados. Los planes de tokens visuales (admin y cada tienda) se definen al empezar su interfaz y se anotan en `ui-design`.
- Fase 1 (API base): código escrito, compila, lint limpio y 16 pruebas unitarias pasan (guards y ejecutor de migraciones). Incluye `libs/shared/contracts` (zod), migraciones en `db/migrations`, guards de sesión y roles, módulos `stores` y `memberships`, y `GET /api/public/stores/resolve?host=`. Probada contra Supabase con un flujo completo (crear tiendas, tema, dominios, `resolve`, roles y 403 entre tiendas). En la base de desarrollo existen `platform`, las tiendas `tcg` y `poleras` (`tenant_tcg`, `tenant_poleras`), el dominio verificado `tcg.localhost` y el `super_admin` de Oscar. Fase 1 terminada.
- Fase 2 (administrador): en curso. Dirección visual aprobada (ver `ui-design`). Hecho y subido: tokens y tema de Material, inicio de sesión con correo (Supabase iniciado con `GET /api/public/config`), guards por rol, layout con franja del color de la tienda activa y menú por rol (`apps/admin/src/app/store/store-sections.ts`), Plataforma > Tiendas (listar, crear, habilitar) y las secciones "Logo y colores" (subida a Storage con URL firmada, avisos de contraste) y "Dominios", y un diálogo de confirmación propio (`ConfirmService`). El resto de secciones de tienda muestran un aviso de pendiente; se conectan en `SECTION_PAGES` de `app.routes.ts`. Productos: lista con búsqueda y filtros (estado y categoría, `?categoria=`), formulario con fotos (varias, reordenables), precio en Bs o USD con equivalente, variantes y archivar; sección Ajustes (moneda y prefijo de código). Categorías: dos niveles, ordenar, editar, borrar (API `stores/:id/categories`, sin migración nueva). Piezas genéricas del admin en `apps/admin/src/app/ui` (`OS_UI`: formularios, avisos, etiquetas de estado `os-badge`, vacíos `os-empty`, color, subida, iconos Material Symbols); reglas en la skill `ui-design`. La tarjeta o ficha genérica se hace con el detalle de pedido. Listas paginadas genéricas (`ui/list`, `paginate`, `contracts/lists.ts`) hechas y aplicadas a Productos; migración `tenant/base/0003_search.sql` aplicada en `tcg` y `poleras`. Formato único de errores hecho (ver decisiones). Módulos de tienda hechos (ver decisiones): `apparel` con guías de tallas y `tcg` lista para más adelante; Plataforma › Tiendas permite cambiar los módulos. Pedidos hechos (migración `tenant/base/0004_orders.sql`): lista con vistas, detalle con recorrido e historial, pedido manual, productos "bajo pedido". Clientes hechos: lista, ficha con pedidos, formulario. Entregas hecho (migración `tenant/base/0005_delivery.sql`): formas de entrega con zonas y envío gratis, plazo de pago en Ajustes. API pública lista: compra como invitado (`POST /public/stores/:id/checkout`), pedido por enlace privado, catálogo por cursor, ficha y categorías. Tienda de poleras hecha (`apps/store-poleras`, SSR, plan visual en `ui-design`): inicio, catálogo por cursor con filtros de ropa, ficha con tallas como etiquetas tejidas y guía de tallas, carrito lateral, pago en una página y seguimiento por enlace privado. Subida del diseño del cliente hecha (bucket privado `order-files`, migraciones `platform/0004` y `tenant/base/0007`), oculta por ahora. La tienda poleras es ahora **O-store** (rediseño e identidad configurable, migración `platform/0005_store_identity.sql` aplicada; lema y redes provisionales `@o.store`; WhatsApp provisional +591 72097731, se cambia en admin › Logo y colores). Emblemas hechos (admin › Emblemas, módulo `apparel`, subida de PNG; ver decisiones). Pago con QR manual hecho (migración `tenant/base/0008_payment_qr.sql` aplicada en `tcg` y `poleras`; ver decisiones); falta que Oscar suba su QR real en admin › Pagos. WhatsApp de la tienda hecho: enlaces con mensaje ya escrito (`whatsappLink` en `contracts/contact.ts`) en la ficha de producto y en la página del pedido según su estado. "Mis pedidos" del invitado hecho (ver decisiones). Siguiente: Equipo. Cuando Oscar suba su QR, cambiar los textos de la tienda que dicen "pagas con QR cuando confirmamos por WhatsApp". Pendiente: entrar con Google; poder volver a dejar el subdominio como principal; paginación por cursor cuando se hagan las tiendas públicas.

Decisiones de la Fase 2:

- Una sola app `admin`; el menú cambia según el rol. `super_admin` ve la sección Plataforma (tiendas, habilitar/deshabilitar, dominios, módulos, asignar dueños) y puede entrar a cualquier tienda. `store_owner` gestiona productos, pedidos, entregas, clientes y equipo de sus tiendas. `store_staff`: el día a día (productos, pedidos), sin equipo ni ajustes.
- Tema y logo: Oscar pone los iniciales; el dueño puede ajustar logo y colores desde el admin. Cambios de HTML/CSS que pida un cliente se hacen en el código de su app `apps/store-<nombre>`, por eso cada tienda es independiente.
- Dominios: el subdominio `<slug>.<PLATFORM_DOMAIN>` no se guarda en la base; `resolve` lo calcula desde el slug (en desarrollo `PLATFORM_DOMAIN=localhost`). Dominio propio: el dueño crea un TXT `_ostores.<dominio>` con un código HMAC del id del dominio (sin columna nueva) y la API lo comprueba en el DNS (`POST .../domains/:id/check`); `super_admin` puede forzar la verificación. Solo un dominio verificado puede ser principal; no se aceptan subdominios de la plataforma como dominio propio. `resolve` devuelve `primaryDomain` (dominio propio principal o subdominio) para que la tienda pública redirija con 301. HTTPS de dominios propios se decide en la fase de despliegue.
- Pendiente menor: validar el certificado de Supabase en la conexión Postgres (hoy cifra sin validar).
- Próxima sesión: seguir la Fase 2 (atributos de módulos, pedidos).
- Colores de tienda: dos parecidos, principal y secundario (`colorPrimary`, `colorAccent`), elegidos al crear la tienda; en el admin solo dan identidad. Ámbar, rojo y verde quedan reservados para componentes: `reservedColorIssue` (`libs/shared/contracts/src/colors.ts`) bloquea lo que se confunde, en el admin y en la API.
- Categorías: máximo dos niveles; la dirección (slug) no cambia al renombrar; no se borra una categoría con subcategorías; borrarla deja sus productos sin categoría.
- Catálogo (migración `tenant/base/0002_catalog.sql`): tabla `settings` de una fila por tienda (moneda, prefijo de código). Cada producto tiene un código público único `PREFIJO-0001` (secuencia `product_code_seq`, editable a mano) y sus variantes `PREFIJO-0001-M-NEGRO`; las reglas de códigos están en `libs/shared/contracts/src/codes.ts`. Variantes en `product_variants` (`option_names` en el producto, `option_values` en la variante, precio propio opcional). Precio en `BOB` o `USD` por producto.
- Tipo de cambio USD→BOB: `ExchangeRateService` con proveedores intercambiables y caché de 6 h; hoy solo el manual (`USD_BOB_RATE`). Falta el proveedor del Banco Central de Bolivia (confirmar su fuente de datos).
- Productos no se borran: se archivan, para que los pedidos antiguos conserven la referencia.
- Listas paginadas: contrato `listQuerySchema(sorts, defaults).extend({...})` y `Page<T>` en `contracts/lists.ts` (tamaños 25/50/100; orden declarado por lista, con desempate por `id`). En la API, `paginate()` (`common/paginate.ts`). En el admin, `injectListState` y `listData` (`ui/list`), con el estado en la URL. Por páginas en el admin; las tiendas públicas usarán cursor (scroll infinito). Búsqueda sin tildes con `search_text()` y un índice de trigramas (migración `tenant/base/0003_search.sql`; la expresión de la API y la del índice deben coincidir). Toda lista nueva (pedidos, clientes, atributos) usa este modelo.
- Errores: toda respuesta de error es un `ApiError` (`contracts/errors.ts`: `statusCode`, `code`, `message` en español sin punto final, `fields` por ruta `variants.0.price`, `requestId` en los 500). Lo produce el filtro global `ApiExceptionFilter` (`common/`); los servicios lanzan excepciones de Nest y, si el error es de un campo, `fieldError('campo', 'mensaje')`. En el admin: `apiMessage`, `apiFields(error, depth)` y `formErrors(fields, camposVisibles)` (`core/api-error.ts`); ningún error de campo puede quedar sin mostrarse.
- Dinero: los pedidos se cobran en BOB (el precio en USD de un producto se convierte y se congela en el pedido).
- Módulos de tienda: cada uno se declara una vez en `libs/shared/contracts/src/modules/<módulo>.ts` (campos con tipo, filtros con nombre en español para la URL, `when` para campos condicionados, opciones de variante sugeridas) y su migración en `db/migrations/tenant/modules/<módulo>/` crea `<módulo>_products` (una fila por producto, `product_id` como clave, columna = clave en snake_case; una prueba lo comprueba). La API lo resuelve todo con `store-modules/module-data.ts` y el admin con `os-module-fields`; un módulo nuevo no necesita código propio salvo sus secciones extra. Lo que no cabe en campos (guías de tallas) va en `apps/api/src/store-modules/<módulo>/` y como sección de menú con `module: '<módulo>'`. Campos de tipo `reference` eligen de otra lista de la tienda; sus fuentes se registran en `store/products/module-references.ts`. Todos los campos de módulo son opcionales.
- Ropa (`apparel`): el tipo de prenda es un campo del módulo y la categoría queda libre para temática o colección. Pendiente para pedidos y la tienda pública: precio extra por zona de estampado y muestras de color por variante.
- Pedidos: estados `pending_payment → paid → preparing → ready_for_pickup | shipped → delivered`, más `cancelled`; el mapa `ORDER_TRANSITIONS` (`contracts/orders.ts`) manda, con un paso atrás para corregir (pagado → pendiente). "Listo para recoger" solo con recojo y "enviado" solo con envío. Entregado y cancelado son finales.
- Stock: se descuenta al crear el pedido con `update … where stock >= cantidad` (dos ventas a la vez no lo dejan negativo) y vuelve al cancelar o al cambiar los productos. Los productos "bajo pedido" (`made_to_order`) no llevan stock. Los productos de un pedido solo se cambian mientras espera el pago.
- Edición simultánea: columna `version` (sube en cada cambio) en vez de comparar `updated_at` (Postgres guarda microsegundos y JS milisegundos). La API responde 409 "Otra persona cambió este pedido…" y el admin ofrece recargar.
- Importes de pedido en centavos enteros (`orders/order-money.ts`); precio unitario en BOB congelado en `order_items` junto al precio y moneda originales y el tipo de cambio del pedido. Contacto y factura se copian al pedido.
- Clientes: `customers.user_id` opcional (clientes creados por la tienda). Un pedido sin cliente elegido crea uno nuevo, o reusa el que tenga el mismo correo. Correo único sin distinguir mayúsculas. La sección Clientes es del dueño; el personal los busca desde el pedido.
- Canal principal de pedidos: la tienda pública, con compra como invitado (nombre y teléfono obligatorios, correo opcional); si luego crea su cuenta con ese correo, sus pedidos se enlazan. El pedido manual del admin es secundario (WhatsApp, en persona). En la tienda solo se venden productos publicados; desde el admin también borradores.
- Enlace privado del pedido: token aleatorio de 192 bits que se entrega una sola vez; la base guarda su sha256 (`orders.access_token_hash`).
- Pedidos online sin pagar: se cancelan solos pasado `settings.unpaid_order_hours` (24 por defecto, null = nunca) y devuelven su stock (`OrdersExpiryJob`, cada 10 min). Los del admin no vencen. Pendiente antes de producción: límite de peticiones por IP en checkout.
- Entregas por ahora (decisión de Oscar, 2026-12-02): solo recojo en tienda (La Paz) y encomienda a otros departamentos (`asks_carrier`: el cliente elige la empresa de transporte, el flete se paga al recoger, "por pagar", y la tienda cobra una comisión configurable, que es el precio de la forma). El envío a domicilio con zonas existe en el código pero se trabajará más adelante.
- Entregas: formas (`delivery_methods`) de tipo recojo o envío, con zonas de precio propio (`delivery_zones`), envío gratis desde un subtotal y "pide ciudad" para encomiendas. El costo lo calcula `deliveryCost()` (contracts) en la API y en las tiendas; en el admin se puede escribir otro. El pedido copia nombre de forma y zona.
- O-store (decisión de Oscar 2026-12-02): la tienda vende sobre todo poleras y sudaderas con emblemas pequeños y sutiles en el pecho izquierdo, que muestran un gusto sin la imagen directa del personaje (p. ej. una silueta o un objeto que lo evoca). El diseño propio del cliente vuelve más adelante. Nombre, lema, logo, icono, Instagram, TikTok y WhatsApp son configurables (admin › Logo y colores › Nombre, redes e icono; columnas en `platform.stores`).
- Emblemas (2026-12-03): Oscar sube sus emblemas como imagen, sobre todo **PNG con fondo transparente** (≥1100 px de lado para 9 cm; hasta 5 MB), desde admin › Emblemas › Subir emblemas; también WebP, JPG (avisa: sin transparencia) y SVG. Las imágenes se superponen con HTML sobre la prenda dibujada (`emblemBox` en `contracts/garments.ts`); al crear el producto se componen en lienzo las fotos de prenda y primer plano, y el archivo original va como última foto (para el taller). Los SVG se sanean con lista blanca (`contracts/emblem-svg.ts`): conservan colores hex; `currentColor` y el negro puro son la tinta. Dibujar emblemas a mano con Claude Code (`tools/emblems/`, `emblemas/`) se probó y no convenció a Oscar; queda como herramienta. El generador con Claude (`POST stores/:id/apparel/emblems/generate`) se activa con `ANTHROPIC_API_KEY`; Oscar no quiere pagar la API por ahora. `emblemas/referencias/` (imágenes de referencia) está en `.gitignore`. Tamaño en la prenda ~9 cm. "Usar" crea un producto borrador bajo pedido; probado con las subidas interceptadas, falta una prueba real.
- Diseños del cliente: bucket privado `order-files` (15 MB; PNG, JPG, WEBP o PDF), ruta `<store_id>/designs/<uuid>`; el navegador sube con URL firmada de la API (`POST /public/stores/:id/design-upload`) sin sesión, el pedido solo acepta rutas de su tienda y guarda `order_items.designs` (zona, ruta, nombre); se leen con URLs firmadas de una hora (admin y página del pedido). Pendiente: borrar diseños huérfanos (subidos y nunca pedidos) y límite de peticiones por IP.
- Paquete inicial de las tiendas: lo que `libs/storefront/core` importe del índice de `@o-stores/contracts` arrastra zod y todos los esquemas. Para valores en código de arranque, importar de un archivo sin zod con `@o-stores/contracts/<archivo>` (p. ej. `designs`, `contact`); los tipos (`import type`) no cuentan.
- Tiendas públicas: cada `apps/store-<nombre>` pone su aspecto sobre `libs/storefront/core` (`provideStorefront({ fallbackHost })`). Todo se pinta en el servidor (`RenderMode.Server`); en SSR, `/api` va directo a `API_URL` y en el navegador por proxy (desarrollo) o por el reenvío de `server.ts` (producción). El carrito y "mis pedidos" viven en localStorage por tienda. Colores de la tienda como `--sf-store-color`, `--sf-store-color-2` y `--sf-on-store-color` (texto legible calculado por contraste).
- Catálogo público: solo tiendas habilitadas y productos publicados; precios en BOB (dólares convertidos), disponibilidad sin stock exacto (aviso "quedan pocas" con 3 o menos), lista por cursor (`CursorPage`, orden con desempate por id).
- «Mis pedidos» del invitado (2026-12-03): `MyOrders` (storefront-core) guarda en localStorage los enlaces privados al comprar y al abrir un pedido (así sirve en otro celular); se lee con `load()` en `afterNextRender` para no romper la hidratación. `/mis-pedidos` pide los resúmenes con `POST public/stores/:id/orders/lookup` (hasta 20 enlaces en el cuerpo, no en la URL) y olvida los enlaces que ya no llevan a un pedido. Icono en la cabecera solo si hay pedidos guardados.
- Pago con QR manual (2026-12-03): admin › Pagos (solo dueño, `apps/api/src/payments/`) guarda la imagen del QR del banco (bucket público store-assets, `<store>/payments/`) e instrucciones en `settings`. La página del pedido muestra QR, total y pasos mientras espera el pago, y el cliente sube el comprobante (imagen o PDF) a order-files `<store>/proofs/<order_id>/` con `DesignUploader` (ticket `orders/<token>/proof-upload`) y `POST .../orders/:token/proof`; la API solo acepta rutas de la carpeta de ese pedido y se puede reemplazar mientras espera el pago. Un pedido con comprobante no vence. El admin lo marca en la lista («Comprobante»), lo muestra en el detalle y al confirmar propone «QR». Sin QR configurado, la página dice que la tienda escribirá por WhatsApp. La pasarela (CUCU, PagosYa o Libélula) irá en la misma sección tras una interfaz de proveedor.
- Servicios externos (capa genérica con proveedores intercambiables, como `ExchangeRateService`): pago con QR mediante una pasarela externa, y facturación electrónica del SIN mediante una API externa, opcional por tienda. La facturación se deja para más adelante, pero el pedido ya pide NIT o CI y razón social.

Decisiones de la Fase 1:

- El JWT se valida con las claves públicas del proyecto (JWKS, librería `jose`). Si el proyecto firmara con secreto compartido, definir `SUPABASE_JWT_SECRET`.
- Toda ruta exige sesión salvo las marcadas `@Public()`. `@Roles(...)` compara contra el parámetro `:storeId`; `super_admin` pasa siempre.
- El logo se sube con una URL firmada que emite la API (`POST /stores/:storeId/logo-upload`); no hay políticas de Storage para usuarios.
- `resolve` solo devuelve tiendas habilitadas con dominio `verified`; solo un `super_admin` puede marcar un dominio como verificado.
- La API usa TypeScript `strict` (Kysely lo necesita).

Plan completo: `C:\Users\oscar\.claude\plans\hola-quiero-iniciar-un-refactored-pancake.md`.
