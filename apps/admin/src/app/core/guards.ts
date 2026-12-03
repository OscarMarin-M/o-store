import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import type { Role } from '@o-stores/contracts';
import { AuthService } from './auth.service';

/** Sin sesión, a entrar; recordando adónde se quería ir para volver ahí. */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  if (auth.me()) return true;
  const volver = state.url === '/' ? undefined : state.url;
  return inject(Router).createUrlTree(['/entrar'], { queryParams: volver ? { volver } : {} });
};

export const guestGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.me() ? inject(Router).createUrlTree(['/']) : true;
};

export const superAdminGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.isSuperAdmin() ? true : inject(Router).createUrlTree(['/']);
};

/** Lleva al inicio que corresponde al rol: plataforma o la primera tienda. */
/** Clave de la última tienda abierta: al entrar se vuelve a ella. */
export const LAST_STORE_KEY = 'os:last-store';

export const homeRedirectGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const me = auth.me();
  const router = inject(Router);
  // Al volver de Google se sigue a la página que se quería abrir (solo rutas internas).
  const volver = auth.takeOAuthReturn();
  if (volver && volver.startsWith('/') && !volver.startsWith('//') && volver !== '/') return router.parseUrl(volver);
  const last = lastStore();
  if (last && (me?.isSuperAdmin || me?.memberships.some((m) => m.storeId === last))) {
    return router.createUrlTree(['/tienda', last]);
  }
  if (me?.isSuperAdmin) return router.createUrlTree(['/plataforma/tiendas']);
  const storeId = me?.memberships.find((m) => m.storeId)?.storeId;
  return storeId ? router.createUrlTree(['/tienda', storeId]) : true;
};

/** Limita una sección de tienda a ciertos roles (super_admin siempre pasa). */
export function storeRoleGuard(roles: Role[]): CanActivateFn {
  return (route) => {
    const auth = inject(AuthService);
    const storeId = route.parent?.paramMap.get('storeId') ?? '';
    const role = auth.roleIn(storeId);
    if (role === 'super_admin' || (role && roles.includes(role))) return true;
    return inject(Router).createUrlTree(['/tienda', storeId]);
  };
}

function lastStore(): string | null {
  try {
    return localStorage.getItem(LAST_STORE_KEY);
  } catch {
    return null;
  }
}
