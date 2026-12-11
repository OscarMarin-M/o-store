import type { Role } from '@o-stores/contracts';

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Super admin',
  store_owner: 'Dueño',
  store_staff: 'Personal',
};

export const ROLE_ICONS: Record<Role, string> = {
  super_admin: 'admin_panel_settings',
  store_owner: 'storefront',
  store_staff: 'badge',
};

export interface RoleCapability {
  icon: string;
  title: string;
  detail: string;
}

/**
 * Qué hace cada rol, para la página «Roles y permisos». Debe coincidir con lo que
 * aplican la API (@Roles) y el menú (store-sections.ts); si cambia un permiso,
 * cambiar también aquí.
 */
export const ROLE_CAPABILITIES: Record<Role, { summary: string; can: RoleCapability[]; cannot: string[] }> = {
  super_admin: {
    summary: 'Administra la plataforma completa: crea y configura tiendas y puede entrar a cualquiera de ellas.',
    can: [
      { icon: 'add_business', title: 'Crear tiendas', detail: 'Con su nombre, dirección (slug), colores y módulos (ropa, cartas…).' },
      { icon: 'toggle_on', title: 'Habilitar o deshabilitar tiendas', detail: 'Una tienda deshabilitada deja de verse en internet; sus datos se conservan.' },
      { icon: 'extension', title: 'Módulos y opciones de cada tienda', detail: 'Ropa, cartas, Equipo, WhatsApp con Ota y Ota para el dueño.' },
      { icon: 'language', title: 'Nombre y dominios', detail: 'Cambia el nombre de la tienda, añade dominios propios y puede marcarlos como verificados.' },
      { icon: 'group_add', title: 'Asignar dueños y personal', detail: 'Desde Equipo de cada tienda, aunque la opción Equipo esté apagada para el dueño.' },
      { icon: 'login', title: 'Entrar a cualquier tienda', detail: 'Ve y hace todo lo que hace un dueño en cada una.' },
      { icon: 'database', title: 'Estado de la base', detail: 'Ve en Plataforma › Tiendas si falta aplicar alguna migración.' },
    ],
    cannot: ['Este rol no se da desde el admin: solo con un comando en el servidor (--grant-super-admin).'],
  },
  store_owner: {
    summary: 'Lleva su tienda completa, también el dinero y la identidad.',
    can: [
      { icon: 'inventory_2', title: 'Catálogo', detail: 'Productos, categorías, inventario, guías de tallas y emblemas.' },
      { icon: 'receipt_long', title: 'Ventas', detail: 'Pedidos, venta en mostrador, entregas, clientes y pagos con QR.' },
      { icon: 'monitoring', title: 'Dinero', detail: 'Ventas en Inicio, Reportes y la bitácora de cada día.' },
      { icon: 'palette', title: 'Identidad', detail: 'Logo, colores, lema, redes y WhatsApp de la tienda.' },
      { icon: 'settings', title: 'Ajustes', detail: 'Moneda, prefijo de códigos y plazo de pago.' },
      { icon: 'forum', title: 'WhatsApp con Ota', detail: 'Bandeja, configuración de Ota y conexión, si la tienda tiene la opción.' },
    ],
    cannot: ['No crea tiendas ni cambia su nombre, módulos o dominios: lo hace el super admin.', 'Gestiona su equipo solo si la tienda tiene la opción Equipo.'],
  },
  store_staff: {
    summary: 'El día a día de la tienda, sin dinero ni configuración.',
    can: [
      { icon: 'inventory_2', title: 'Productos y categorías', detail: 'Crear, editar, publicar y archivar.' },
      { icon: 'point_of_sale', title: 'Vender y atender pedidos', detail: 'Mostrador, pedidos, entregas e inventario.' },
      { icon: 'forum', title: 'Bandeja de WhatsApp', detail: 'Si la tienda tiene Ota.' },
    ],
    cannot: ['No ve ventas, reportes ni pagos.', 'Solo consulta clientes y ajustes (para pedidos y productos).', 'No cambia logo, colores ni equipo.'],
  },
};
