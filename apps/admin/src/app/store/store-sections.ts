import type { Role, StoreFeature, StoreModule } from '@o-stores/contracts';

export interface StoreSection {
  path: string;
  label: string;
  /** Nombre de Material Symbols para el menú. */
  icon: string;
  /** Roles de tienda que la ven; super_admin ve todas. */
  roles: Role[];
  /** Solo en tiendas con este módulo activo (p. ej. guías de tallas → apparel). */
  module?: StoreModule;
  /** Bloque del menú. */
  group: StoreSectionGroup;
  /** Solo si la tienda tiene esta opción activada (el super_admin la ve siempre). */
  feature?: StoreFeature;
}

export const STORE_SECTION_GROUPS = ['Resumen', 'Catálogo', 'Ventas', 'WhatsApp', 'Tienda'] as const;
export type StoreSectionGroup = (typeof STORE_SECTION_GROUPS)[number];

const everyone: Role[] = ['store_owner', 'store_staff'];
const ownerOnly: Role[] = ['store_owner'];
/** Solo la plataforma (el super_admin pasa siempre; ningún rol de tienda). */
const platformOnly: Role[] = [];

/** Menú y rutas de una tienda salen de esta lista. La primera es la que se abre al entrar. */
export const STORE_SECTIONS: StoreSection[] = [
  { path: 'inicio', label: 'Inicio', icon: 'home', roles: everyone, group: 'Resumen' },
  { path: 'reportes', label: 'Reportes', icon: 'monitoring', roles: ownerOnly, group: 'Resumen' },
  { path: 'gastos', label: 'Gastos', icon: 'payments', roles: ownerOnly, group: 'Resumen' },
  { path: 'productos', label: 'Productos', icon: 'inventory_2', roles: everyone, group: 'Catálogo' },
  { path: 'inventario', label: 'Inventario', icon: 'swap_vert', roles: everyone, group: 'Catálogo' },
  { path: 'categorias', label: 'Categorías', icon: 'category', roles: everyone, group: 'Catálogo' },
  { path: 'promociones', label: 'Promociones', icon: 'sell', roles: ownerOnly, group: 'Catálogo' },
  { path: 'guias-de-tallas', label: 'Guías de tallas', icon: 'straighten', roles: everyone, module: 'apparel', group: 'Catálogo' },
  { path: 'emblemas', label: 'Emblemas', icon: 'draw', roles: everyone, module: 'apparel', group: 'Catálogo' },
  { path: 'vender', label: 'Vender', icon: 'point_of_sale', roles: everyone, group: 'Ventas' },
  { path: 'pedidos', label: 'Pedidos', icon: 'receipt_long', roles: everyone, group: 'Ventas' },
  { path: 'entregas', label: 'Entregas', icon: 'local_shipping', roles: everyone, group: 'Ventas' },
  { path: 'pagos', label: 'Pagos', icon: 'account_balance', roles: ownerOnly, group: 'Ventas' },
  { path: 'clientes', label: 'Clientes', icon: 'group', roles: ownerOnly, group: 'Ventas' },
  { path: 'whatsapp', label: 'Bandeja', icon: 'forum', roles: everyone, group: 'WhatsApp', feature: 'assistant' },
  { path: 'ota', label: 'Ota', icon: 'support_agent', roles: ownerOnly, group: 'WhatsApp', feature: 'assistant' },
  { path: 'ota-para-ti', label: 'Ota para ti', icon: 'mark_chat_read', roles: ownerOnly, group: 'WhatsApp', feature: 'assistant_owner' },
  { path: 'whatsapp-conexion', label: 'Conexión', icon: 'link', roles: ownerOnly, group: 'WhatsApp', feature: 'assistant' },
  { path: 'equipo', label: 'Equipo', icon: 'badge', roles: ownerOnly, group: 'Tienda', feature: 'team' },
  { path: 'apariencia', label: 'Logo y colores', icon: 'palette', roles: ownerOnly, group: 'Tienda' },
  { path: 'dominios', label: 'Dominios', icon: 'language', roles: platformOnly, group: 'Tienda' },
  { path: 'ajustes', label: 'Ajustes', icon: 'settings', roles: ownerOnly, group: 'Tienda' },
];
