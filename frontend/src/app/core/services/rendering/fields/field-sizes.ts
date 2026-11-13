import type { FieldType } from '../../../models/generated/FieldType';
import type { FieldSize } from '../../../models/generated/FieldSize';

// Medidas reglamentarias en metros [largo, ancho] (las mismas que
// `FieldType::size` en shared-types, Rust). Con min/max distintos el usuario
// puede ajustar el tamano dentro de ese rango.
export const FieldSizes: Readonly<Record<FieldType, FieldSize>> = {
  'american-football-nfl': { default: [109.75, 48.75], min: [109.75, 48.75], max: [109.75, 48.75] },
  'american-football-ncaa': { default: [109.75, 48.75], min: [109.75, 48.75], max: [109.75, 48.75] },
  baseball: { default: [121.92, 121.92], min: [121.92, 121.92], max: [200.0, 200.0] },
  'basketball-nba': { default: [28.65, 15.24], min: [28.65, 15.24], max: [28.65, 15.24] },
  'basketball-ncaa': { default: [28.65, 15.24], min: [28.65, 15.24], max: [28.65, 15.24] },
  'basketball-fiba': { default: [28.0, 15.0], min: [28.0, 15.0], max: [28.0, 15.0] },
  'field-hockey': { default: [91.44, 54.86], min: [91.44, 54.86], max: [91.44, 54.86] },
  football: { default: [105.0, 68.0], min: [90.0, 45.0], max: [120.0, 90.0] },
  futsal: { default: [40.0, 20.0], min: [25.0, 15.0], max: [42.0, 25.0] },
  'gaelic-football': { default: [130.0, 80.0], min: [130.0, 80.0], max: [145.0, 90.0] },
  handball: { default: [40.0, 20.0], min: [40.0, 20.0], max: [40.0, 20.0] },
  'ice-hockey-nhl': { default: [60.96, 25.9], min: [60.96, 25.9], max: [60.96, 25.9] },
  'ice-hockey-iihf': { default: [61.0, 30.0], min: [61.0, 30.0], max: [61.0, 30.0] },
  lacrosse: { default: [100.59, 54.86], min: [100.59, 54.86], max: [100.59, 54.86] },
  netball: { default: [30.5, 15.25], min: [30.5, 15.25], max: [30.5, 15.25] },
  padel: { default: [20.0, 10.0], min: [20.0, 10.0], max: [20.0, 10.0] },
  'rugby-league': { default: [122.0, 68.0], min: [112.0, 68.0], max: [122.0, 68.0] },
  'rugby-union': { default: [144.0, 70.0], min: [106.0, 68.0], max: [144.0, 70.0] },
  tennis: { default: [23.77, 10.97], min: [23.77, 10.97], max: [23.77, 10.97] },
  volleyball: { default: [18.0, 9.0], min: [18.0, 9.0], max: [18.0, 9.0] },
  'custom-grid': { default: [10.0, 10.0], min: [1.0, 1.0], max: [150.0, 150.0] },
};

/** Orden en que se muestran en los menus, con su nombre en espanol. */
export const FieldLabels: ReadonlyArray<{ type: FieldType; label: string }> = [
  { type: 'american-football-nfl', label: 'Fútbol americano (NFL)' },
  { type: 'american-football-ncaa', label: 'Fútbol americano (NCAA)' },
  { type: 'baseball', label: 'Béisbol' },
  { type: 'basketball-nba', label: 'Baloncesto (NBA)' },
  { type: 'basketball-ncaa', label: 'Baloncesto (NCAA)' },
  { type: 'basketball-fiba', label: 'Baloncesto (FIBA)' },
  { type: 'field-hockey', label: 'Hockey sobre césped' },
  { type: 'football', label: 'Fútbol' },
  { type: 'futsal', label: 'Fútbol sala' },
  { type: 'gaelic-football', label: 'Fútbol gaélico' },
  { type: 'handball', label: 'Balonmano' },
  { type: 'ice-hockey-nhl', label: 'Hockey sobre hielo (NHL)' },
  { type: 'ice-hockey-iihf', label: 'Hockey sobre hielo (IIHF)' },
  { type: 'lacrosse', label: 'Lacrosse' },
  { type: 'netball', label: 'Netball' },
  { type: 'padel', label: 'Pádel' },
  { type: 'rugby-league', label: 'Rugby league' },
  { type: 'rugby-union', label: 'Rugby union' },
  { type: 'tennis', label: 'Tenis' },
  { type: 'volleyball', label: 'Voleibol' },
  { type: 'custom-grid', label: 'Cuadrícula personalizada' },
];
