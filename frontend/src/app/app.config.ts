import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { CodingElementsService } from './core/services/coding/coding-elements.service';
import { ORGANIZER_CODING_BRIDGE, ORGANIZER_PLAYBACK_BRIDGE } from './core/services/organizer/organizer-bridges';
import { MetaPlaybackService } from './core/services/playback/meta-playback.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    { provide: ORGANIZER_CODING_BRIDGE, useExisting: CodingElementsService },
    { provide: ORGANIZER_PLAYBACK_BRIDGE, useExisting: MetaPlaybackService },
  ],
};
