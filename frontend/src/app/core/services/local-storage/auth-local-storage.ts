import { LocalStorageType } from '../../models/local-storage/local-storage.model';
import type { LocalStorageBackend } from './base/local-storage-backend';
import { LocalStorageWindowChannel, ReactiveLocalStorage } from './base/reactive-local-storage';

export interface AuthUser {
  _id: string;
  licence_configuration?: unknown;
  [key: string]: unknown;
}

/** Sesion del usuario. No es "por usuario": es lo que dice QUIEN es el usuario. */
export interface AuthSettings {
  datetime: number | null;
  accessToken: string;
  refreshToken: string;
  user: AuthUser | null;
  subscriptionInUse: unknown | null;
  planName: string | null;
  versionInfo: unknown | null;
}

export class AuthLocalStorage extends ReactiveLocalStorage<AuthSettings> {
  static GetDefaultData(): AuthSettings {
    return { datetime: null, accessToken: '', refreshToken: '', user: null, subscriptionInUse: null, planName: null, versionInfo: null };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.Auth, false, channel);
  }

  getDefaultData(): AuthSettings {
    return AuthLocalStorage.GetDefaultData();
  }

  getAuth(): AuthSettings {
    return this.data;
  }
  setAuth(auth: Partial<AuthSettings>): void {
    this.update(auth);
  }
  clearAuth(): void {
    this.remove();
  }
  getUser(): AuthUser | null {
    return this.data.user || null;
  }
  getAccessToken(): string {
    return this.data.accessToken;
  }
  getRefreshToken(): string {
    return this.data.refreshToken;
  }
  getLicenseConfiguration(): unknown | null {
    return this.data.user ? (this.data.user.licence_configuration ?? null) : null;
  }
  getVersionInfo(): unknown | null {
    return this.data.versionInfo;
  }
}
