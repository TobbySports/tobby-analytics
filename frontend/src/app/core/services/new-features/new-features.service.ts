import { Injectable, signal } from '@angular/core';

export interface TobbyFeature {
  title: string;
  description: string;
}

/** Novedades propias de Tobby; se muestran a petición, sin anuncios externos. */
@Injectable({ providedIn: 'root' })
export class NewFeaturesService {
  readonly visible = signal(false);
  readonly features: readonly TobbyFeature[] = [
    { title: 'Dibujos sobre vídeo', description: 'Crea y edita líneas, formas, texto, marcadores y efectos.' },
    { title: 'Visualizaciones', description: 'Busca presets, marca favoritos e insértalos en la cancha.' },
    { title: 'Exportación', description: 'Prepara videos con o sin dibujos y sigue el progreso de cada archivo.' },
  ];

  show(): void { this.visible.set(true); }
  hide(): void { this.visible.set(false); }
}
