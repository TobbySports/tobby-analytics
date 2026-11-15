// Portado de Metrica Nexus: core/models/units.model.ts
export { DistanceType, DistanceLabels, MetersToYardsFactor, SpeedType, SpeedLabels, MsToKmhFactor, KmhToMphFactor, DecimalsType, DimensionType, DimensionsLabels, TeamType, TeamLabels };
// Dimensions. ----------------------------------------------------------------
enum DimensionType {
  Width = 'width',
  Length = 'length',
}
const DimensionsLabels = {
  [DimensionType.Width]: 'w',
  [DimensionType.Length]: 'l'
};
enum TeamType {
  Home = 'home',
  Away = 'away',
}
const TeamLabels = {
  [TeamType.Home]: 'home',
  [TeamType.Away]: 'away'
};
// Distance. ------------------------------------------------------------------
enum DistanceType {
  Meters = 'meters',
  Yards = 'yards',
}
const DistanceLabels = {
  [DistanceType.Meters]: 'm',
  [DistanceType.Yards]: 'yd'
};
const MetersToYardsFactor = 1.09361;
// Speed. ---------------------------------------------------------------------
enum SpeedType {
  Kmh = 'km/h',
  Mph = 'mph',
}
const SpeedLabels = {
  [SpeedType.Kmh]: 'km/h',
  [SpeedType.Mph]: 'mph'
};
const MsToKmhFactor = 3.6;
const KmhToMphFactor = 0.621371;
// Time Decimals. -------------------------------------------------------------
enum DecimalsType {
  None = 'none',
  Tenths = 'tenths',
  Hundredths = 'hundredths',
  Thousands = 'thousands',
}
