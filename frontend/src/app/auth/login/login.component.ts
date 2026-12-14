import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { timeout, TimeoutError } from 'rxjs';
import { DASHBOARD_DATA } from '../../dashboard/data/dashboard.data';
import { AuthService } from '../auth.service';

@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);

  protected readonly university = DASHBOARD_DATA.university;
  protected readonly submitting = signal(false);
  protected readonly error = signal('');
  protected readonly showPassword = signal(false);

  protected submit(event: Event, email: string, password: string): void {
    event.preventDefault();
    if (this.submitting()) {
      return;
    }
    if (!email.trim() || !password) {
      this.error.set('Please enter your email and password.');
      return;
    }
    this.submitting.set(true);
    this.error.set('');
    this.auth.login(email.trim(), password).pipe(timeout(20000)).subscribe({
      next: () => {
        // Full navigation so a stuck router cannot leave the button on "Signing in…".
        window.location.assign(this.returnUrl());
      },
      error: (err: unknown) => {
        this.submitting.set(false);
        this.error.set(messageFor(err));
      }
    });
  }

  /** Only same-site relative paths are followed after login (blocks open redirects). */
  private returnUrl(): string {
    const raw = this.route.snapshot.queryParamMap.get('returnUrl') ?? '/vc-drilldown';
    let url = raw;
    try {
      url = decodeURIComponent(raw);
    } catch {
      return '/vc-drilldown';
    }
    if (
      !url ||
      url === '/' ||
      !url.startsWith('/') ||
      url.startsWith('//') ||
      url.includes('\\') ||
      url.includes('@') ||
      /[\s<>"']/.test(url) ||
      /^\/[a-z]+:/i.test(url)
    ) {
      return '/vc-drilldown';
    }
    return url;
  }
}

function messageFor(err: unknown): string {
  if (err instanceof TimeoutError) {
    return 'Sign-in timed out. Check that the API is running on port 5010, then try again.';
  }
  if (err instanceof HttpErrorResponse) {
    if (err.status === 401) return 'Incorrect email or password.';
    if (err.status === 429) return 'Too many failed attempts. Please try again in 15 minutes.';
    if (err.status === 0 || err.status >= 500) {
      return 'The server is not reachable. Start the backend (port 5010) and try again.';
    }
  }
  return 'Could not sign in. Please try again.';
}
