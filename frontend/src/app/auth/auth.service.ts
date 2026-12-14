import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';

export interface Session {
  token: string;
  email: string;
  /** Milliseconds since epoch. */
  expiresAt: number;
}

const STORAGE_KEY = 'vbspu.session';

/**
 * Login state. Session lives in sessionStorage (tab-scoped) so a shared PC
 * does not keep the token after the browser tab is closed.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  readonly session = signal<Session | null>(readStoredSession());
  readonly email = computed(() => this.session()?.email ?? null);

  isLoggedIn(): boolean {
    const session = this.session();
    return !!session && session.expiresAt > Date.now();
  }

  login(email: string, password: string): Observable<Session> {
    return this.http.post<Session>(`${environment.apiUrl}/auth/login`, { email, password }).pipe(
      tap((session) => {
        this.session.set(session);
        try {
          sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
          // Drop any older localStorage copy from previous builds.
          localStorage.removeItem(STORAGE_KEY);
        } catch {
          // Storage can be unavailable (private mode); the session then lasts until reload.
        }
      })
    );
  }

  /** Clears the session and reloads on the login page, so no dashboard data stays in memory. */
  logout(): void {
    this.session.set(null);
    try {
      sessionStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing stored.
    }
    window.location.assign('/login');
  }
}

function readStoredSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(STORAGE_KEY);
    const session = JSON.parse(raw ?? 'null') as Session | null;
    if (!session || typeof session.token !== 'string' || !(session.expiresAt > Date.now())) {
      return null;
    }
    // Migrate legacy localStorage sessions into sessionStorage once.
    if (!sessionStorage.getItem(STORAGE_KEY)) {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      localStorage.removeItem(STORAGE_KEY);
    }
    return session;
  } catch {
    return null;
  }
}
