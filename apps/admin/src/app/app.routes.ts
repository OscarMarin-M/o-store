import type { Route } from '@angular/router';
import {
  authGuard,
  guestGuard,
  homeRedirectGuard,
  storeAccessGuard, storeRoleGuard,
  superAdminGuard,
} from './core/guards';
import { STORE_SECTIONS } from './store/store-sections';
import { unsavedChangesGuard } from './core/unsaved';

type Loader = NonNullable<Route['loadComponent']>;

const pendingSection: Loader = () =>
  import('./store/pending-section').then((m) => m.PendingSection);

/** Secciones de tienda ya construidas; las demás muestran el aviso de pendiente. */
const SECTION_PAGES: Record<string, Loader> = {
  inicio: () => import('./store/home/home-page').then((m) => m.HomePage),
  vender: () => import('./store/counter/counter-page').then((m) => m.CounterPage),
  categorias: () =>
    import('./store/categories/categories-page').then((m) => m.CategoriesPage),
  apariencia: () =>
    import('./store/appearance/appearance-page').then((m) => m.AppearancePage),
  dominios: () =>
    import('./store/domains/domains-page').then((m) => m.DomainsPage),
  emblemas: () =>
    import('./store/emblems/emblems-page').then((m) => m.EmblemsPage),
  equipo: () =>
    import('./store/team/team-page').then((m) => m.TeamPage),
  gastos: () => import('./store/expenses/expenses-page').then((m) => m.ExpensesPage),
  pagos: () =>
    import('./store/payments/payments-page').then((m) => m.PaymentsPage),
  ajustes: () =>
    import('./store/settings/settings-page').then((m) => m.SettingsPage),
  whatsapp: () => import('./store/whatsapp/inbox-page').then((m) => m.InboxPage),
  ota: () => import('./store/whatsapp/ota-page').then((m) => m.OtaPage),
  'ota-para-ti': () => import('./store/whatsapp/owner-ota-page').then((m) => m.OwnerOtaPage),
  'whatsapp-conexion': () => import('./store/whatsapp/connection-page').then((m) => m.ConnectionPage),
};

const productForm: Loader = () =>
  import('./store/products/product-form-page').then((m) => m.ProductFormPage);

const orderForm: Loader = () =>
  import('./store/orders/order-form-page').then((m) => m.OrderFormPage);

const customerForm: Loader = () =>
  import('./store/customers/customer-form-page').then((m) => m.CustomerFormPage);

const deliveryForm: Loader = () =>
  import('./store/delivery/delivery-method-form-page').then((m) => m.DeliveryMethodFormPage);

const promotionForm: Loader = () =>
  import('./store/promotions/promotion-form-page').then((m) => m.PromotionFormPage);

const sizeGuideForm: Loader = () =>
  import('./store/size-guides/size-guide-form-page').then((m) => m.SizeGuideFormPage);

/** Secciones con varias pantallas dentro (lista y detalle). */
const SECTION_CHILDREN: Record<string, Route[]> = {
  inventario: [
    { path: '', loadComponent: () => import('./store/inventory/inventory-page').then((m) => m.InventoryPage) },
    // Compras: llevan costos, solo el dueño.
    {
      path: 'compras',
      title: 'Compras',
      canActivate: [storeRoleGuard(['store_owner'])],
      loadComponent: () => import('./store/inventory/purchases-page').then((m) => m.PurchasesPage),
    },
    {
      path: 'compras/nueva',
      title: 'Registrar compra',
      canActivate: [storeRoleGuard(['store_owner'])],
      loadComponent: () => import('./store/inventory/purchase-form-page').then((m) => m.PurchaseFormPage),
    },
    {
      path: 'compras/:purchaseId',
      title: 'Compra',
      canActivate: [storeRoleGuard(['store_owner'])],
      loadComponent: () => import('./store/inventory/purchase-detail-page').then((m) => m.PurchaseDetailPage),
    },
  ],
  reportes: [
    { path: '', loadComponent: () => import('./store/reports/reports-page').then((m) => m.ReportsPage) },
    {
      path: 'dia/:dia',
      title: 'Bitácora del día',
      loadComponent: () => import('./store/reports/day-activity-page').then((m) => m.DayActivityPage),
    },
  ],
  productos: [
    {
      path: '',
      loadComponent: () =>
        import('./store/products/products-page').then((m) => m.ProductsPage),
    },
    { path: 'nuevo', title: 'Nuevo producto', loadComponent: productForm },
    {
      path: 'importar',
      title: 'Importar productos',
      loadComponent: () => import('./store/products/import/import-page').then((m) => m.ImportPage),
    },
    { path: ':productId', title: 'Producto', loadComponent: productForm },
  ],
  pedidos: [
    {
      path: '',
      loadComponent: () => import('./store/orders/orders-page').then((m) => m.OrdersPage),
    },
    { path: 'nuevo', title: 'Registrar pedido', loadComponent: orderForm },
    {
      path: ':orderId',
      title: 'Pedido',
      loadComponent: () =>
        import('./store/orders/order-detail-page').then((m) => m.OrderDetailPage),
    },
    { path: ':orderId/editar', title: 'Editar pedido', loadComponent: orderForm },
    {
      path: ':orderId/cambio',
      title: 'Cambio o devolución',
      loadComponent: () => import('./store/orders/return-form-page').then((m) => m.ReturnFormPage),
    },
  ],
  clientes: [
    {
      path: '',
      loadComponent: () => import('./store/customers/customers-page').then((m) => m.CustomersPage),
    },
    { path: 'nuevo', title: 'Nuevo cliente', loadComponent: customerForm },
    {
      path: ':customerId',
      title: 'Cliente',
      loadComponent: () =>
        import('./store/customers/customer-detail-page').then((m) => m.CustomerDetailPage),
    },
    { path: ':customerId/editar', title: 'Editar cliente', loadComponent: customerForm },
  ],
  entregas: [
    {
      path: '',
      loadComponent: () => import('./store/delivery/delivery-page').then((m) => m.DeliveryPage),
    },
    { path: 'nueva', title: 'Nueva forma de entrega', loadComponent: deliveryForm },
    { path: ':methodId', title: 'Forma de entrega', loadComponent: deliveryForm },
  ],
  promociones: [
    { path: '', loadComponent: () => import('./store/promotions/promotions-page').then((m) => m.PromotionsPage) },
    { path: 'nueva', title: 'Nueva promoción', loadComponent: promotionForm },
    { path: ':promotionId', title: 'Promoción', loadComponent: promotionForm },
  ],
  'guias-de-tallas': [
    {
      path: '',
      loadComponent: () =>
        import('./store/size-guides/size-guides-page').then((m) => m.SizeGuidesPage),
    },
    { path: 'nueva', title: 'Nueva guía de tallas', loadComponent: sizeGuideForm },
    { path: ':guideId', title: 'Guía de tallas', loadComponent: sizeGuideForm },
  ],
};

export const appRoutes: Route[] = [
  {
    path: 'entrar',
    canActivate: [guestGuard],
    title: 'Entrar a O-stores',
    loadComponent: () => import('./auth/login-page').then((m) => m.LoginPage),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        canActivate: [homeRedirectGuard],
        title: 'Sin tiendas',
        loadComponent: () => import('./layout/no-stores').then((m) => m.NoStores),
      },
      {
        path: 'plataforma/tiendas',
        canActivate: [superAdminGuard],
        title: 'Tiendas de la plataforma',
        loadComponent: () =>
          import('./platform/platform-stores').then((m) => m.PlatformStores),
      },
      {
        path: 'roles',
        title: 'Roles y permisos',
        loadComponent: () => import('./roles/roles-page').then((m) => m.RolesPage),
      },
      {
        path: 'tienda/:storeId',
        canActivate: [storeAccessGuard],
        loadComponent: () =>
          import('./store/store-layout').then((m) => m.StoreLayout),
        children: [
          { path: '', pathMatch: 'full', redirectTo: STORE_SECTIONS[0].path },
          // Fuera del menú de la tienda: se abre desde tu rol (pie del menú) y desde Plataforma.
          { path: 'roles', title: 'Roles y permisos', loadComponent: () => import('./roles/roles-page').then((m) => m.RolesPage) },
          ...STORE_SECTIONS.map(
            (section): Route => ({
              path: section.path,
              title: section.label,
              canActivate: [storeRoleGuard(section.roles, section.feature)],
              data: { title: section.label },
              // Toda pantalla con formulario pregunta antes de salir con cambios sin guardar.
              ...(SECTION_CHILDREN[section.path]
                ? { children: SECTION_CHILDREN[section.path].map((r) => ({ ...r, canDeactivate: [unsavedChangesGuard] })) }
                : { loadComponent: SECTION_PAGES[section.path] ?? pendingSection, canDeactivate: [unsavedChangesGuard] }),
            }),
          ),
        ],
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
