import type { Role, StoreModule } from '@o-stores/contracts';

export interface StoreSection {
  path: string;
  label: string;
  /** Nombre de Material Symbols para el menú. */
  icon: string;
  /** Roles de tienda que la ven; super_admin ve todas. */
  roles: Role[];
  /** Solo en tiendas con este módulo activo (p. ej. guías de tallas → apparel). */
  module?: StoreModule;
}

const everyone: Role[] = ['store_owner', 'store_staff'];
const ownerOnly: Role[] = ['store_owner'];

/** Menú y rutas de una tienda salen de esta lista. */
export const STORE_SECTIONS: StoreSection[] = [
  { path: 'productos', label: 'Productos', icon: 'inventory_2', roles: everyone },
  { path: 'categorias', label: 'Categorías', icon: 'category', roles: everyone },
  { path: 'guias-de-tallas', label: 'Guías de tallas', icon: 'straighten', roles: everyone, module: 'apparel' },
  { path: 'emblemas', label: 'Emblemas', icon: 'draw', roles: everyone, module: 'apparel' },
  { path: 'pedidos', label: 'Pedidos', icon: 'receipt_long', roles: everyone },
  { path: 'entregas', label: 'Entregas', icon: 'local_shipping', roles: everyone },
  { path: 'pagos', label: 'Pagos', icon: 'account_balance', roles: ownerOnly },
  { path: 'clientes', label: 'Clientes', icon: 'group', roles: ownerOnly },
  { path: 'equipo', label: 'Equipo', icon: 'badge', roles: ownerOnly },
  { path: 'apariencia', label: 'Logo y colores', icon: 'palette', roles: ownerOnly },
  { path: 'dominios', label: 'Dominios', icon: 'language', roles: ownerOnly },
  { path: 'ajustes', label: 'Ajustes', icon: 'settings', roles: ownerOnly },
];
