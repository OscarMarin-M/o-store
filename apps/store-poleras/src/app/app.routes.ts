import { Route } from '@angular/router';

export const appRoutes: Route[] = [
  { path: '', loadComponent: () => import('./pages/home').then((m) => m.HomePage) },
  { path: 'productos', loadComponent: () => import('./pages/catalog').then((m) => m.CatalogPage) },
  { path: 'categoria/:slug', loadComponent: () => import('./pages/catalog').then((m) => m.CatalogPage) },
  { path: 'producto/:slug', loadComponent: () => import('./pages/product').then((m) => m.ProductPage) },
  { path: 'pagar', title: 'Pagar', loadComponent: () => import('./pages/checkout').then((m) => m.CheckoutPage) },
  { path: 'mis-pedidos', title: 'Mis pedidos', loadComponent: () => import('./pages/my-orders').then((m) => m.MyOrdersPage) },
  { path: 'pedido/:token', title: 'Tu pedido', loadComponent: () => import('./pages/order').then((m) => m.OrderPage) },
  { path: '**', title: 'Página no encontrada', loadComponent: () => import('./pages/not-found').then((m) => m.NotFoundPage) },
];
