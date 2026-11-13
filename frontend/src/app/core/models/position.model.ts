// Portado de Metrica Nexus: core/models/position.model.ts
export { Axis, PositionSide, BoxPosition };
// TODO: Maybe use literal types to be
// able to inhertit from these types.
enum Axis {
  X = 'x',
  Y = 'y',
}
enum PositionSide {
  Top = 'top',
  Bottom = 'bottom',
  Left = 'left',
  Right = 'right',
}
enum BoxPosition {
  Top = 'top',
  Bottom = 'bottom',
  Left = 'left',
  Right = 'right',
  Center = 'center',
}
