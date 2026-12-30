/** Cuándo corre una animación: al entrar, todo el tiempo, al salir o una sola vez. */
export enum AnimationType {
  In = 'in', Loop = 'loop', Out = 'out', Disposable = 'disposable',
}

/** Con qué reloj avanza: el del video o el suyo. */
export enum AnimationTimeType {
  Playback = 'playback', AccumulatedTime = 'accumulated-time',
}
