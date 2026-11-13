// Nuestros overlays (notificaciones, popup bloqueante) se apilan sobre una base fija;
// los offsets garantizan un orden estable cuando hay varios visibles a la vez.
export const Z_INDEX = {
  overlayBase: 2000,
  notificationsOffset: 2,
  blockingPopupOffset: 1,
} as const;
