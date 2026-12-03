import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { OS_UI } from '../ui/ui';

/** Cada cuánto se vuelve a probar la API mientras no responde. */
const RETRY_MS = 3000;

@Component({
  selector: 'os-login-page',
  imports: [FormsModule, MatButtonModule, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="login">
      <form class="os-panel form" (ngSubmit)="submit()">
        <h1>Entrar a O-stores</h1>

        @if (auth.expired()) {
          <os-notice kind="info">Tu sesión venció. Vuelve a entrar para seguir donde estabas.</os-notice>
        }

        @if (auth.unavailable()) {
          <os-notice kind="warning">
            La API no responde. Si acabas de arrancar, espera unos segundos: se reintenta sola.
            Si sigue así, revisa la terminal de <span class="os-mono">npx nx serve admin</span>.
          </os-notice>
          <button mat-button type="button" [disabled]="retrying()" (click)="retry()">
            <mat-icon>refresh</mat-icon>
            {{ retrying() ? 'Conectando…' : 'Reintentar ahora' }}
          </button>
        }

        @if (auth.oauthError(); as e) {
          <os-notice kind="error">{{ e }}</os-notice>
        }

        <button mat-stroked-button class="google" type="button" [disabled]="googleBusy() || auth.unavailable()" (click)="google()">
          <svg class="g" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
            <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
          </svg>
          {{ googleBusy() ? 'Abriendo Google…' : 'Entrar con Google' }}
        </button>

        <p class="or" aria-hidden="true"><span>o con tu correo</span></p>

        <os-field label="Correo" icon="mail">
          <input osControl type="email" name="email" autocomplete="email" required [(ngModel)]="email" />
        </os-field>

        <os-field label="Contraseña" icon="lock" [error]="error()">
          <input osControl type="password" name="password" autocomplete="current-password" required [(ngModel)]="password" />
        </os-field>

        <button mat-flat-button class="os-primary submit" type="submit" [disabled]="busy()">
          <mat-icon>login</mat-icon>
          {{ busy() ? 'Entrando…' : 'Entrar' }}
        </button>
      </form>
    </main>
  `,
  styles: `
    .login {
      display: grid;
      place-items: center;
      min-height: 100dvh;
      padding: var(--os-space-4);
    }
    .form {
      display: flex;
      flex-direction: column;
      gap: var(--os-space-4);
      width: min(100%, 360px);
      padding: var(--os-space-5);
      border-top: 4px solid var(--os-color-accent);
    }
    h1 {
      font-size: var(--os-text-xl);
    }
    p {
      margin: 0;
    }
    .submit {
      margin-top: var(--os-space-1);
    }
    .google {
      gap: var(--os-space-2);
      min-height: 44px;
    }
    .g {
      width: 18px;
      height: 18px;
      margin-right: var(--os-space-2);
    }
    // Separador «o con tu correo» con una línea a cada lado.
    .or {
      display: flex;
      align-items: center;
      gap: var(--os-space-3);
      color: var(--os-color-text-muted);
      font-size: var(--os-text-sm);
      &::before,
      &::after {
        flex: 1;
        height: 1px;
        background: var(--os-color-line);
        content: '';
      }
    }
  `,
})
export class LoginPage {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected email = '';
  protected password = '';
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly retrying = signal(false);
  protected readonly googleBusy = signal(false);

  constructor() {
    // Mientras la API no responda (p. ej. aún arrancando), reintenta cada pocos segundos.
    effect((onCleanup) => {
      if (!this.auth.unavailable()) return;
      const timer = setInterval(() => void this.retry(), RETRY_MS);
      onCleanup(() => clearInterval(timer));
    });
  }

  /** Va a Google; al volver, Supabase ya trae la sesión y se sigue a `volver`. */
  protected async google(): Promise<void> {
    this.googleBusy.set(true);
    this.auth.oauthError.set(null);
    const error = await this.auth.signInWithGoogle(this.returnUrl());
    if (error) {
      this.error.set(error);
      this.googleBusy.set(false);
    }
  }

  protected async retry(): Promise<void> {
    if (this.retrying()) return;
    this.retrying.set(true);
    await this.auth.init();
    this.retrying.set(false);
    // Si había una sesión guardada, ya se puede entrar directamente.
    if (this.auth.me()) await this.router.navigateByUrl(this.returnUrl());
  }

  protected async submit(): Promise<void> {
    if (!this.email || !this.password) {
      this.error.set('Escribe tu correo y tu contraseña.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    const message = await this.auth.signIn(this.email.trim(), this.password);
    this.busy.set(false);
    if (message) this.error.set(message);
    else await this.router.navigateByUrl(this.returnUrl());
  }

  /** Página a la que volver tras entrar; solo rutas internas, para no salir a otro sitio. */
  private returnUrl(): string {
    const volver = this.route.snapshot.queryParamMap.get('volver') ?? '';
    return volver.startsWith('/') && !volver.startsWith('//') && !volver.startsWith('/entrar') ? volver : '/';
  }
}
