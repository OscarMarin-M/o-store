import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth.service';

/**
 * Cuenta sin tiendas asignadas (ni super_admin). Pasa sobre todo al entrar con
 * una cuenta de Google distinta de la que recibió la invitación.
 */
@Component({
  selector: 'os-no-stores',
  imports: [MatButtonModule, MatIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="os-page-header"><h1>Esta cuenta no tiene tiendas</h1></header>
    <p>
      Entraste como <strong>{{ auth.me()?.email }}</strong>, pero esa cuenta no administra ninguna tienda.
    </p>
    <p class="os-muted">
      Si te invitaron con otro correo, sal y entra con ese. Si no, pide al dueño de la tienda o a la plataforma que te den acceso
      con este correo.
    </p>
    <button mat-stroked-button type="button" (click)="signOut()"><mat-icon>logout</mat-icon>Salir y entrar con otra cuenta</button>
  `,
  styles: `
    p { max-width: 64ch; }
    button { margin-top: var(--os-space-3); }
  `,
})
export class NoStores {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/entrar');
  }
}
