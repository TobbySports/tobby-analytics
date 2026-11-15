// Portado de Metrica Nexus: core/models/rendering/animations/animation-type.model.ts
export { AnimationType, AnimationTimeType };
enum AnimationType {
  In = 'in',
  Loop = 'loop',
  Out = 'out',
  Disposable = 'disposable',
}
enum AnimationTimeType {
  Playback = 'playback',
  AccumulatedTime = 'accumulated-time',
}
