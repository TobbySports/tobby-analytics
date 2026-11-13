// Portado de Metrica Nexus: core/models/rendering/animations/animation.constants.ts
export { InOutTransitionType, LoopTransitionType, AnimationLabelMapping, TransitionTargetIds };
const InOutTransitionType = {
  // Common.
  Fade: 'fade',
  Position: 'position',
  Rotation: 'rotation',
  Scale: 'scale',
  Sprite: 'sprite',
  // Specific.
  LineCurve: 'line-curve',
  CurvePoints: 'curve-points',
  HaloFade: 'halo-fade',
  RingWidth: 'ring-width',
  ShapeStroke: 'shape-stroke',
  DraggerMove: 'dragger-move',
  CameraPosition: 'camera-position'
};
const LoopTransitionType = {
  // Common.
  PositionX: 'position-x',
  PositionY: 'position-y',
  PositionZ: 'position-z',
  RotationX: 'rotation-x',
  RotationY: 'rotation-y',
  RotationZ: 'rotation-z',
  ScaleXY: 'scale-xy',
  ScaleX: 'scale-x',
  ScaleY: 'scale-y',
  ScaleZ: 'scale-z',
  HaloFade: 'halo-fade',
  RingWidth: 'ring-width',
  ShapeStroke: 'shape-stroke'
};
const AnimationLabelMapping = {
  // Common in/out transitions.
  [InOutTransitionType.Fade]: 'play.elementSettings.fade',
  [InOutTransitionType.Position]: 'play.elementSettings.position',
  [InOutTransitionType.Rotation]: 'play.elementSettings.rotation',
  [InOutTransitionType.Scale]: 'play.elementSettings.scale',
  [InOutTransitionType.Sprite]: 'play.elementSettings.animation',
  // Specific in/out transitions.
  [InOutTransitionType.LineCurve]: 'play.elementSettings.lineCurve',
  [InOutTransitionType.CurvePoints]: 'play.elementSettings.freehandPoints',
  [InOutTransitionType.HaloFade]: 'play.elementSettings.haloFade',
  [InOutTransitionType.RingWidth]: 'play.elementSettings.ringWidth',
  [InOutTransitionType.ShapeStroke]: 'play.elementSettings.shapeStroke',
  [InOutTransitionType.DraggerMove]: 'play.elementSettings.draggerMove',
  [InOutTransitionType.CameraPosition]: 'play.elementSettings.cameraPosition',
  // Common loop transitions.
  [LoopTransitionType.PositionX]: 'play.elementSettings.positionX',
  [LoopTransitionType.PositionY]: 'play.elementSettings.positionY',
  [LoopTransitionType.PositionZ]: 'play.elementSettings.positionZ',
  [LoopTransitionType.RotationX]: 'play.elementSettings.rotationX',
  [LoopTransitionType.RotationY]: 'play.elementSettings.rotationY',
  [LoopTransitionType.RotationZ]: 'play.elementSettings.rotationZ',
  [LoopTransitionType.ScaleXY]: 'play.elementSettings.scaleAll',
  [LoopTransitionType.ScaleX]: 'play.elementSettings.scaleX',
  [LoopTransitionType.ScaleY]: 'play.elementSettings.scaleY',
  [LoopTransitionType.ScaleZ]: 'play.elementSettings.scaleZ',
  // Specific loop transitions.
  [LoopTransitionType.HaloFade]: 'play.elementSettings.haloFade',
  [LoopTransitionType.RingWidth]: 'play.elementSettings.ringWidth',
  [LoopTransitionType.ShapeStroke]: 'play.elementSettings.shapeStroke'
};
const TransitionTargetIds = {
  // Common.
  Fade: 'fade',
  Position: 'position',
  Rotation: 'rotation',
  Scale: 'scale',
  Sprite: 'sprite',
  // Specific.
  LineCurve: 'lineCurve',
  Curve: 'curve',
  HaloFade: 'haloFade',
  RingWidth: 'ringWidth',
  ShapeStroke: 'shapeStroke',
  DraggerMove: 'draggerMove',
  CameraPosition: 'cameraPosition'
};
