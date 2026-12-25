# Ecosistema O-stores + Ota

Archivo compartido por los dos proyectos. Lo importan los `CLAUDE.md` de `O-stores` y de `whatsapp-assistant`, así que cada sesión, abra la carpeta que abra, empieza sabiendo cómo encajan. Vive versionado en O-stores (`docs/ECOSISTEMA.md`).

**Regla:** quien cambie algo de esta página (una ruta de integración, un pase, un evento, un DTO compartido, el plan de despliegue o la hoja de ruta) la actualiza en el mismo cambio y anota una línea en «Registro». Lo propio de cada proyecto sigue en su `CLAUDE.md`; aquí solo va lo que toca a los dos.

## Los dos productos

| | O-stores | Ota (`whatsapp-assistant`) |
|---|---|---|
| Qué es | Plataforma multitienda: admin + tienda online por cliente | Asistente de WhatsApp: responde a clientes y al dueño con datos reales |
| Repo | `O-stores` (Nx: admin Angular, API NestJS, tiendas SSR) | `whatsapp-assistant` (NestJS) |
| Puertos en desarrollo | API 3000, admin 4200, tienda 4300 | 3100 |
| Base | Supabase (`platform` + `tenant_<slug>`) | Propia: PGlite en `.data/` en desarrollo; Supabase aparte en producción |
| Panel | Admin de O-stores | No tiene: su panel es el bloque «WhatsApp» del admin (`apps/admin/src/app/store/whatsapp/`) |

Objetivo común: vender a pymes de Bolivia la tienda online, Ota o los dos juntos. Piloto: **O-store** (poleras con emblemas). Ota se vende como opción de la tienda: `assistant` (WhatsApp con Ota: bandeja, sugerencias, avisos) y `assistant_owner` (Ota para el dueño, se cobra aparte). Precio orientativo de Ota: Bs 400–800/mes según volumen.

Principios que no se negocian en ninguno de los dos: sin base ni código compartidos (solo HTTP firmado; lo único común es el contrato, que se copia con un comando); cada uno sigue funcionando si el otro cae; solo la WhatsApp Cloud API oficial; la IA solo responde con datos de sus herramientas; secretos solo en `.env`.

## Cómo se conectan

Todo va con JWT HS256 firmados con un secreto compartido: `ASSISTANT_SHARED_SECRET` en O-stores = `OSTORES_SHARED_SECRET` en el motor. O-stores apunta al motor con `ASSISTANT_URL` (y `ASSISTANT_PUBLIC_URL` para el navegador); el motor apunta a O-stores con `OSTORES_API_URL`.

| Qué | Dirección | Ruta | Pase | Dónde está el código |
|---|---|---|---|---|
| Pase del admin (15 min) | admin → O-stores → admin | `POST /api/stores/:id/assistant/pass` | emite `typ: admin` (tienda, usuario, rol) | O-stores `api/src/assistant/assistant-pass.ts` |
| Panel (bandeja, Ota, conexión, Ota para ti) | admin → motor | `/api/business/...` | `typ: admin` | motor `src/businesses/business.controller.ts` |
| Datos de la tienda, pedidos por teléfono, enlace de carrito | motor → O-stores | `GET info`, `GET orders`, `POST cart-link` en `/api/integrations/stores/:id/` | firmado por el motor (`iss: whatsapp-assistant`) | O-stores `api/src/assistant/assistant.controller.ts`; motor `src/data-sources/ostores.source.ts` |
| Consultas del dueño (solo lectura) | motor → O-stores | `/api/integrations/stores/:id/owner/{access,overview,sales,orders,orders/:number,stock}` | `typ: owner`, `sub` = usuario de O-stores | O-stores `api/src/assistant/owner/`; motor `src/data-sources/ostores-owner.ts` |
| Aviso de cambio de pedido | O-stores → motor | `POST /api/events/ostores` (idempotente) | `typ: event` | O-stores `assistant-notifier.service.ts`; motor `src/webhooks/webhooks.controller.ts` |
| Catálogo, ficha, entregas | motor → O-stores | API pública `/api/public/stores/...` | sin pase | motor `ostores.source.ts` |
| Mensajes de WhatsApp | Meta → motor | `GET/POST /api/webhooks/whatsapp` | firma de Meta (`WHATSAPP_APP_SECRET`) | motor `src/webhooks/` |

**Un solo sitio para cambiar lo común** (2026-12-22): se escribe en O-stores y Ota lo recibe. Dos vías, según qué sea:

- **Reglas con valores** (hoy, el tope de unidades por producto): viajan en la respuesta de `GET info` (`limits`). Se cambian en O-stores (`order-limits.ts`) y Ota las aplica sola en unos 10 minutos, sin tocar ni desplegar el motor. Toda regla nueva de la tienda que Ota deba respetar va por aquí, nunca escrita en el motor.
- **Forma de los datos** (tipos y validaciones): `libs/shared/contracts/src/assistant.ts` de O-stores, que solo puede importar zod. `npm run ota:sync` (en O-stores) lo copia a `src/contracts/ostores/` del motor, donde no se edita. Lo vigilan tres pruebas: la de la API de O-stores falla si la copia está vieja, la del motor falla si alguien la editó a mano, y O-stores no compila si el catálogo o las entregas dejan de tener lo que Ota lee (`OtaProductCardDto`, `OtaProductDto`, `OtaDeliveryMethodDto`). Tras sincronizar: `npm run typecheck` y `npm test` en el motor, y commit en los dos.
- Al desplegar por separado, quitar o renombrar un campo se hace en dos pasos (primero se añade el nuevo en los dos, después se quita el viejo): durante un rato conviven versiones distintas.

Datos que cruzan y deben coincidir:

- **Enlace de carrito:** `https://<tienda>/?carrito=<base64url>`. La tienda lo aplica, abre el carrito y recuerda 7 días que la compra vino de Ota (`o-stores:cart-origin:<storeId>`); el pedido sale con canal `whatsapp` («WhatsApp (Ota)») y así se ve en Reportes y en la bitácora del día. Tope: el de la tienda (`limits.unitsPerProduct`, hoy 10, sumando tallas y colores); Ota lo sabe de antemano y, si el cliente pide más, no lo recorta: `cart-link` responde `ok: false` con el motivo y lo pasa a una persona. El pedido vence como cualquier otro de la tienda si no se paga.
- **Origen de cada acción** en O-stores (`ACTION_ORIGINS`: online, whatsapp, admin, counter, system). Cuando Ota haga acciones del dueño (cerrar venta, cambiar estado, stock), deben quedar con origen `whatsapp` y el usuario vinculado como autor.
- **Opciones de tienda:** `assistant` y `assistant_owner` en `platform.stores.features`; solo las activa el super_admin. `OwnerPassGuard` las comprueba en cada consulta del dueño.
- **Promociones (pendiente en Ota):** la tienda descuenta sola los precios por cantidad y los combos, también en el carrito que arma Ota, pero Ota cotiza sin ellos: puede decir un total más alto que el que se cobra. Al resolverlo, las promociones deben viajar desde O-stores; el motor no las calcula por su cuenta.
- **Cambios y devoluciones:** las ventas que Ota da al dueño salen de Reportes, así que ya los incluyen el día en que se hacen, sin desglosarlos.
- **Teléfonos:** los pedidos por teléfono se buscan por los últimos 8 dígitos.
- **Quién escribe** (decisión de Oscar 2026-12-23): quien activa un nombre de usuario en WhatsApp puede ocultar su número. Meta manda entonces solo un id propio de la empresa (BSUID, `from_user_id`), y `phone` puede ser null en la bandeja y en los vínculos del dueño (`ConversationContactDto`, `OwnerLinkDto`). Para ver un pedido, Ota responde con el botón oficial de WhatsApp para compartir el número: solo se busca con un teléfono que WhatsApp confirme, nunca con uno escrito en el chat ni con un contacto suelto, que podría ser de otra persona. Si ese número ya tenía conversación, se unen en una. Un número que pasa a otra persona no hereda ni el historial ni el vínculo de dueño, y quien cambia de número tiene que volver a vincularse. Código: motor `src/assistant/contacts.service.ts`.
- **Números de WhatsApp (decisión de Oscar 2026-12-10):** cada tienda tiene su propio número, sus accesos y su disponibilidad de Ota (conexión por negocio en el motor). El personal de Oscar, +591 72097731 (también el WhatsApp provisional de O-store en el admin), queda solo como destinatario de pruebas. Desde el 2026-12-20 Oscar tiene un chip Entel nuevo para probar Ota desde cero: **+591 74023540** (SIM 2 de su celular; registrado a su nombre, sin crédito todavía: hace falta una recarga pequeña para recibir el SMS de verificación). Recomendado: conectarlo directo a la Cloud API sin instalar WhatsApp en ese chip (un número en la Cloud API deja de usarse en la app, salvo con «coexistencia», que pide Embedded Signup y app WhatsApp Business ≥ 2.24.17, sin confirmar para +591). Mientras tanto, las pruebas usan el número de prueba de Meta con el celular de Oscar como destinatario.

## Despliegue conjunto (borrador; decide Oscar)

Detalle de O-stores en `C:\Users\oscar\.claude\plans\o-stores-despliegue.md`. Lo que afecta a los dos:

- Región: costa este de EE. UU. (Supabase de desarrollo está en `us-east-1`; la API hace varias consultas por petición).
- Hosting sin decidir: Railway (~USD 5/mes) o un VPS barato con Caddy (preferido a medio plazo por los dominios propios con on-demand TLS). En un VPS, el motor es un servicio más (`systemd`, puerto 3100) detrás del mismo Caddy, con su subdominio (p. ej. `ota.<plataforma>`) para el webhook de Meta.
- Dominio: uno genérico de la plataforma con subdominios (`admin.`, `<slug>.`, `ota.`); `.com` o `.com.bo` sin decidir.
- Bases: Supabase de producción de O-stores en proyecto aparte (gratuito con `pg_dump` propio hasta pasar a Pro) y otra base para el motor (proyecto propio, decisión pendiente).
- Orden: O-stores primero (el enlace de carrito lleva a la tienda), luego el motor, luego el webhook de Meta con la URL pública. En producción, secretos nuevos en ambos `.env` (el compartido y `ENCRYPTION_KEY` del motor) y `CORS_ORIGINS` del motor con la URL real del admin.
- Antes de clientes reales: la API de O-stores es de una sola instancia (límites y vencimientos en memoria); el motor también.

## Hoja de ruta conjunta

1. **Pruebas al 100 %**: hechas (2026-12-23), también con la segunda cuenta de Google. Las e2e cubren además emblemas, encomienda con guía, pedido manual, mostrador y compra por lote.
2. **Meta, fase 0** (Oscar, sin código; siguiente paso): portafolio comercial, app de desarrollador con el número de prueba, token permanente de usuario de sistema y luego el chip 74023540. Después, túnel hacia el 3100 (cloudflared) y webhook verificado.
   Comprobar entonces con un WhatsApp de verdad lo de los clientes sin número (ver «Quién escribe»): está hecho según la documentación de Meta y probado con avisos simulados, no contra Meta.
3. **Despliegue** de los dos (ver arriba).
4. **Ota para el dueño con acciones** con confirmación (cerrar venta, cambiar estado, movimientos de stock), anotadas con origen `whatsapp` y autor.
5. **Ota crea pedidos** para negocios sin tienda web.
6. Más adelante: pasarela de pago QR (CUCU, PagosYa o Libélula) y facturación del SIN, ambas como proveedores intercambiables.

## Alternativas revisadas (2026-12-23, recomendación de Claude; decide Oscar)

- **WhatsappAgentKit** (`soyenriquerocha/whatsapp-agentkit`, MIT): instrucciones para que Claude Code genere un bot en Python para un solo negocio. No se recomienda: Ota ya hace lo mismo y además tiene bandeja, catálogo, pedidos y modo dueño. No se encontró nada malicioso en lo revisado (no se leyó entero).
- **Zernio** (empresa española, antes Late): intermediario sobre la Cloud API oficial. No hace falta para O-store, que va directo con Meta. Puede servir como segundo canal del motor para clientes que quieran seguir usando WhatsApp en su celular (coexistencia), porque Meta solo la da a socios o proveedores de tecnología. Precio: 2 cuentas gratis, luego USD 6 por cuenta al mes; los mensajes de Meta van aparte.
- **Cobro de Meta** (confirmado en su documentación): desde el 2026-10-01 cada respuesta se cobra a partir de la 1.001 del mes por número. Sin método de pago, Meta deja de entregarlas al agotar las gratuitas.

## Registro

- 2026-12-09: integración fusionada en `main` de ambos (pase del admin, rutas de integración, eventos de pedido, enlace de carrito). Ota para el dueño, solo lectura (`typ: owner`, rutas `owner/*`, opción `assistant_owner`).
- 2026-12-10: decisión de números por tienda y requisito de coexistencia (ver «Números de WhatsApp»). `.env` del motor y `ASSISTANT_*` de O-stores configurados en desarrollo.
- 2026-12-10: canal de pedido `whatsapp` para compras con el enlace de carrito de Ota y origen por acción en O-stores (migración `tenant/base/0013_activity_origin.sql`). El motor no cambia.
- 2026-12-10: arrancar el motor con `npm start` (lee `.env`); `node dist/main.js` a secas usa un secreto de desarrollo y todo pase da «Pase inválido o vencido». En O-stores, una encomienda «Enviada» cuenta como terminada (`isCarrierDispatch`): las consultas del dueño por la vista «por entregar» ya no la incluyen. El admin explica Ota con una conversación simulada (WhatsApp › Ota). El motor no cambia.
- 2026-12-22: chip de pruebas de Ota (Entel 74023540) y hoja de ruta al día. En O-stores, los avisos del detalle de pedido distinguen «Gratis» (tu WhatsApp) de «Ota (premium)», y el pago con QR pide n.º de transacción. El motor no cambia.
- 2026-12-22: los pedidos con enlace de Ota (canal `whatsapp`) ahora vencen si no se pagan (antes apartaban stock para siempre) y `cart-link` rechaza más de 10 unidades por producto. El motor no cambia: su herramienta aún permite pedir hasta 20 y recibe el aviso como error.
- 2026-12-22: contrato único. Todo lo que viaja entre los dos se define en O-stores y se copia al motor con `npm run ota:sync`; el tope por producto viaja en `GET info` (`limits`) y el motor deja de tener su propio 20. Al unificarlo apareció una diferencia: los envíos son `delivery` en O-stores y el motor esperaba `shipping` (sin efecto para los clientes; corregido).
- 2026-12-23: contrato único fusionado en `main` de los dos. Revisados WhatsappAgentKit y Zernio (ver «Alternativas revisadas») y detectado que el motor no acepta mensajes sin teléfono. Sin cambios de código.
- 2026-12-23: Ota atiende a clientes que ocultan su número (BSUID, botón para compartirlo, conversaciones unidas). Contrato: `phone` puede ser null y se añaden `username` y `requestContact`. Motor: migración `0004_whatsapp_ids.sql`, que se aplica sola al arrancar.
- 2026-12-24: Ota ignora las reacciones (un 👍 a un mensaje ya no llega a la bandeja ni gasta una respuesta). O-stores queda listo para ir detrás de un proxy: el mismo `TRUST_PROXY` en la API y en la tienda. El contrato no cambia.
- 2026-12-24: O-stores suma promociones, cambios y devoluciones, gastos, importar productos, rescate de pedidos por vencer y planes de las tiendas. Contrato y motor no cambian; queda pendiente que Ota cotice con promociones (ver «Datos que cruzan»).
