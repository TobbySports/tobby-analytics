import { Injectable, InjectionToken, inject } from '@angular/core';
import { BehaviorSubject, Observable, Subscription, distinctUntilChanged, map } from 'rxjs';
import { DEFAULT_LANGUAGE_LOCALE } from '../models/language.model';
import { BaseAngularService } from './base-angular-service';
import { LocalStorageService } from './local-storage/local-storage.service';

export interface Language {
  label: string;
  locale: string;
}

/** Texto a traducir: una clave, o clave + parametros (`{{nombre}}` en el texto). */
export type Translation = string | { key: string; params?: Record<string, unknown> };

/** Diccionario de un idioma; las claves pueden anidarse ('popups.confirm.title'). */
export interface TranslationTable {
  [key: string]: string | TranslationTable;
}

/** De donde salen las traducciones de cada idioma. */
export const TRANSLATION_LOADER = new InjectionToken<(locale: string) => Promise<TranslationTable>>('TRANSLATION_LOADER', {
  providedIn: 'root',
  factory: () => async (locale: string) => {
    const response = await fetch(`i18n/${locale}.json`);
    return response.ok ? ((await response.json()) as TranslationTable) : {};
  },
});

/** Idiomas que se escriben de derecha a izquierda. */
const RtlLanguages = ['ar', 'he'];
/** Idioma de respaldo cuando falta una clave. */
const FallbackLocale = 'en';

/** Idiomas disponibles en tobby. */
export const Languages: readonly Language[] = [
  { label: 'English', locale: 'en' },
  { label: 'Español', locale: 'es' },
];

function lookup(table: TranslationTable | undefined, key: string): string | undefined {
  let node: string | TranslationTable | undefined = table;
  for (const part of key.split('.')) {
    if (!node || typeof node === 'string') {
      return undefined;
    }
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

function interpolate(text: string, params?: Record<string, unknown>): string {
  return params ? text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (name in params ? String(params[name]) : match)) : text;
}

/**
 * Idioma de la interfaz y traducciones. Sin una libreria de i18n: carga un
 * JSON por idioma y resuelve claves con parametros. Si falta una clave en el
 * idioma elegido, usa ingles; si tampoco esta, devuelve la clave.
 */
@Injectable({ providedIn: 'root' })
export class LanguageService extends BaseAngularService {
  private readonly _localStorageService = inject(LocalStorageService);
  private readonly _loader = inject(TRANSLATION_LOADER);
  private readonly _translations = new Map<string, TranslationTable>();
  private readonly _selectedLanguage$ = new BehaviorSubject<Language>(Languages.find((v) => v.locale === DEFAULT_LANGUAGE_LOCALE)!);
  private _subscription: Subscription | null = null;

  get languages(): readonly Language[] {
    return Languages;
  }

  get selectedLanguage$(): Observable<Language> {
    return this._selectedLanguage$.asObservable();
  }

  get currentLocale(): string {
    return this._selectedLanguage$.value.locale;
  }

  get isLeftToRight$(): Observable<boolean> {
    return this._selectedLanguage$.pipe(
      map((v) => !RtlLanguages.includes(v.locale)),
      distinctUntilChanged(),
    );
  }

  get direction$(): Observable<'ltr' | 'rtl'> {
    return this.isLeftToRight$.pipe(map((v) => (v ? 'ltr' : 'rtl')));
  }

  override async setup(isMainWindow: boolean): Promise<void> {
    await super.setup(isMainWindow);
    // El inglés es el respaldo de las claves que falten: se carga siempre.
    await Promise.all([this._load(DEFAULT_LANGUAGE_LOCALE), this._load(FallbackLocale)]);
    // El idioma guardado en preferencias manda.
    this._subscription = this._localStorageService.app.data$
      .pipe(
        map((v) => v.languageLocale),
        distinctUntilChanged(),
      )
      .subscribe((locale) => void this._use(locale));
  }

  override tearDown(): void {
    this._subscription?.unsubscribe();
    this._subscription = null;
  }

  /** Cambia el idioma (y lo guarda, si es la ventana principal). */
  async selectLanguage(locale: string): Promise<void> {
    if (!Languages.some((v) => v.locale === locale)) {
      return;
    }
    await this._use(locale);
    if (this.isMainWindow) {
      this._localStorageService.app.setLanguage(locale);
    }
  }

  translate(translation: Translation): string {
    return this._translate(translation, this.currentLocale);
  }

  /** Siempre en ingles (ej. para logs o reportes). */
  translateToEnglish(translation: Translation): string {
    return this._translate(translation, 'en');
  }

  private _translate(translation: Translation, locale: string): string {
    const key = typeof translation === 'string' ? translation : translation.key;
    const params = typeof translation === 'string' ? undefined : translation.params;
    const text = lookup(this._translations.get(locale), key) ?? lookup(this._translations.get(FallbackLocale), key) ?? key;
    return interpolate(text, params);
  }

  private async _use(locale: string): Promise<void> {
    const language = Languages.find((v) => v.locale === locale);
    if (!language) {
      return;
    }
    await this._load(locale);
    if (this._selectedLanguage$.value.locale !== locale) {
      this._selectedLanguage$.next(language);
    }
  }

  private async _load(locale: string): Promise<void> {
    if (this._translations.has(locale)) {
      return;
    }
    try {
      this._translations.set(locale, await this._loader(locale));
    } catch (error) {
      console.warn(`It couldn't load translations for '${locale}'`, error);
      this._translations.set(locale, {});
    }
  }
}
