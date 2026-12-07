import { Route } from '@angular/router';
import { NOINDEX } from '@o-stores/storefront-core';

export const appRoutes: Route[] = [
  { path: '', loadComponent: () => import('./pages/home').then((m) => m.HomePage) },
  { path: 'productos', loadComponent: () => import('./pages/catalog').then((m) => m.CatalogPage) },
  { path: 'categoria/:slug', loadComponent: () => import('./pages/catalog').then((m) => m.CatalogPage) },
  { path: 'producto/:slug', loadComponent: () => import('./pages/product').then((m) => m.ProductPage) },
  { path: 'pagar', data: NOINDEX, title: 'Pagar', loadComponent: () => import('./pages/checkout').then((m) => m.CheckoutPage) },
  { path: 'mis-pedidos', data: NOINDEX, title: 'Mis pedidos', loadComponent: () => import('./pages/my-orders').then((m) => m.MyOrdersPage) },
  { path: 'pedido/:token', data: NOINDEX, title: 'Tu pedido', loadComponent: () => import('./pages/order').then((m) => m.OrderPage) },
  { path: '**', data: NOINDEX, title: 'Página no encontrada', loadComponent: () => import('./pages/not-found').then((m) => m.NotFoundPage) },
];
