export enum DistanceType {
  Meters = 'meters', Yards = 'yards',
}

export const DistanceLabels = { [DistanceType.Meters]: 'm', [DistanceType.Yards]: 'yd' };
export const MetersToYardsFactor = 1.09361;

export enum SpeedType {
  Kmh = 'km/h', Mph = 'mph',
}

export const SpeedLabels = { [SpeedType.Kmh]: 'km/h', [SpeedType.Mph]: 'mph' };
export const MsToKmhFactor = 3.6;
export const KmhToMphFactor = 0.621371;

/** Decimales de un tiempo. */
export enum DecimalsType {
  None = 'none', Tenths = 'tenths', Hundredths = 'hundredths', Thousands = 'thousands',
}

export enum DimensionType {
  Width = 'width', Length = 'length',
}

export enum TeamType {
  Home = 'home', Away = 'away',
}
