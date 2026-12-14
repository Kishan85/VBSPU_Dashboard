import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/** Dashboard pages need a login; the requested page is opened after signing in. */
export const authGuard: CanActivateFn = (_route, state) =>
  inject(AuthService).isLoggedIn() ||
  inject(Router).createUrlTree(['/login'], {
    queryParams:
      state.url && state.url !== '/' && state.url !== '/vc-drilldown'
        ? { returnUrl: state.url }
        : {}
  });

/** The login page is skipped when already signed in — land on Dashboard. */
export const guestGuard: CanActivateFn = () =>
  !inject(AuthService).isLoggedIn() || inject(Router).createUrlTree(['/vc-drilldown']);
