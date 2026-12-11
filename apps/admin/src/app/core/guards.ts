import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import type { Role, StoreFeature } from '@o-stores/contracts';
import { AuthService } from './auth.service';
import { STORE_SECTIONS } from '../store/store-sections';
import { StoresService } from './stores.service';
import { ToastService } from './toast.service';

/** Sección a la que se vuelve sin permiso para otra (todos los roles la ven). */
const FIRST_SECTION = STORE_SECTIONS[0].path;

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

/**
 * Solo se entra a una tienda con membresía en ella (o como super_admin). Si no,
 * a la portada, que lleva a la tienda propia, con un aviso.
 */
export const storeAccessGuard: CanActivateFn = (route) => {
  const auth = inject(AuthService);
  if (auth.roleIn(route.paramMap.get('storeId') ?? '')) return true;
  inject(ToastService).error('No tienes acceso a esa tienda.');
  return inject(Router).createUrlTree(['/']);
};

/**
 * Limita una sección de tienda a ciertos roles (super_admin siempre pasa). Sin
 * permiso para la sección, a la primera de la tienda; sin acceso a la tienda, a la
 * portada (nunca a la misma tienda: eso volvería a pasar por aquí sin fin).
 */
export function storeRoleGuard(roles: Role[], feature?: StoreFeature): CanActivateFn {
  return async (route) => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const toast = inject(ToastService);
    const stores = inject(StoresService);
    // También en pantallas hijas de una sección (Inventario › Compras): se busca hacia arriba.
    const storeId = route.pathFromRoot.map((r) => r.paramMap.get('storeId')).find(Boolean) ?? '';
    const role = auth.roleIn(storeId);
    if (!role) return router.createUrlTree(['/']);
    if (role === 'super_admin') return true;
    if (!roles.includes(role)) {
      toast.error('Esa sección no está disponible con tu rol.');
      return router.createUrlTree(['/tienda', storeId, FIRST_SECTION]);
    }
    // Secciones que dependen de una opción de la tienda (p. ej. Equipo).
    if (feature) {
      await stores.whenReady();
      if (!stores.stores().find((s) => s.id === storeId)?.features.includes(feature)) {
        toast.error('Esa sección no está activada en esta tienda.');
        return router.createUrlTree(['/tienda', storeId, FIRST_SECTION]);
      }
    }
    return true;
  };
}

function lastStore(): string | null {
  try {
    return localStorage.getItem(LAST_STORE_KEY);
  } catch {
    return null;
  }
}
