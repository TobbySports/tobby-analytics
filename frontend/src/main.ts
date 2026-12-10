import { bootstrapApplication } from '@angular/platform-browser';
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { secondScreenPlaybackId } from './app/core/services/second-screen/second-screen.model';
import { showcaseWindowPlaybackId } from './app/core/services/showcase-window/showcase-window.model';
import { setSystemFontLoader } from './app/core/services/rendering/text/system-fonts';

// Fuentes instaladas en el sistema para los textos de los dibujos (se buscan
// recién cuando un texto pide una que no es la incluida).
if (isTauri()) {
  setSystemFontLoader(async () => {
    const fonts = await invoke<{ id: string; path: string; familyId: string; familyName: string; typefaceId: string; typefaceName: string }[]>('system_fonts');
    return fonts.map((font) => ({ id: font.id, url: convertFileSrc(font.path), familyId: font.familyId, familyName: font.familyName, typefaceId: font.typefaceId, typefaceName: font.typefaceName }));
  });
}

// La misma app arranca en modo «solo lienzo» en la ventana de la segunda pantalla.
// Se carga aparte para no sumar el reproductor al arranque de la ventana principal.
// Y en modo Showcase en la ventana del Showcase (como la referencia, que lo abre aparte).
const root = secondScreenPlaybackId(location.search)
  ? import('./app/features/second-screen/second-screen-root.component').then((m) => m.SecondScreenRootComponent)
  : showcaseWindowPlaybackId(location.search)
    ? import('./app/features/showcase-window/showcase-root.component').then((m) => m.ShowcaseRootComponent)
    : Promise.resolve(App);
root.then((component) => bootstrapApplication(component, appConfig))
  .catch((err) => console.error(err));
