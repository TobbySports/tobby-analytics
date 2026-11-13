import { bootstrapApplication } from '@angular/platform-browser';
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { setSystemFontLoader } from './app/core/services/rendering/text/system-fonts';

// Fuentes instaladas en el sistema para los textos de los dibujos (se buscan
// recién cuando un texto pide una que no es la incluida).
if (isTauri()) {
  setSystemFontLoader(async () => {
    const fonts = await invoke<{ id: string; path: string; familyId: string; familyName: string; typefaceId: string; typefaceName: string }[]>('system_fonts');
    return fonts.map((font) => ({ id: font.id, url: convertFileSrc(font.path), familyId: font.familyId, familyName: font.familyName, typefaceId: font.typefaceId, typefaceName: font.typefaceName }));
  });
}

bootstrapApplication(App, appConfig)
  .catch((err) => console.error(err));
