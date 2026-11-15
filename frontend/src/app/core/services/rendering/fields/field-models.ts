import type { FieldType } from '../../../models/generated/FieldType';
import type { BaseFieldModel } from './base-field-model';
import { AmericanFootballNcaaFieldModel } from './models/american-football-ncaa-field.model';
import { AmericanFootballNflFieldModel } from './models/american-football-nfl-field.model';
import { BaseballFieldModel } from './models/baseball-field.model';
import { BasketballFibaFieldModel } from './models/basketball-fiba-field.model';
import { BasketballNbaFieldModel } from './models/basketball-nba-field.model';
import { BasketballNcaaFieldModel } from './models/basketball-ncaa-field.model';
import { CustomGridFieldModel } from './models/custom-grid-field.model';
import { FieldHockeyFieldModel } from './models/field-hockey-field.model';
import { FootballFieldModel } from './models/football-field.model';
import { FutsalFieldModel } from './models/futsal-field.model';
import { GaelicFootballFieldModel } from './models/gaelic-football-field.model';
import { HandballFieldModel } from './models/handball-field.model';
import { IceHockeyIihfFieldModel } from './models/ice-hockey-iihf-field.model';
import { IceHockeyNhlFieldModel } from './models/ice-hockey-nhl-field.model';
import { LacrosseFieldModel } from './models/lacrosse-field.model';
import { NetballFieldModel } from './models/netball-field.model';
import { PadelFieldModel } from './models/padel-field.model';
import { RugbyLeagueFieldModel } from './models/rugby-league-field.model';
import { RugbyUnionFieldModel } from './models/rugby-union-field.model';
import { TennisFieldModel } from './models/tennis-field.model';
import { VolleyballFieldModel } from './models/volleyball-field.model';

/**
 * Modelo de cancha de un deporte. Las medidas solo se aplican donde el
 * reglamento permite variarlas (futbol, rugby, beisbol, grilla...); las
 * demas usan siempre la medida oficial.
 */
export function getFieldModel(fieldType: FieldType, fieldLength?: number, fieldWidth?: number, fieldRows?: number, fieldColumns?: number): BaseFieldModel {
  switch (fieldType) {
    case 'american-football-nfl':
      return new AmericanFootballNflFieldModel();
    case 'american-football-ncaa':
      return new AmericanFootballNcaaFieldModel();
    case 'baseball':
      return new BaseballFieldModel(fieldLength, fieldWidth);
    case 'basketball-nba':
      return new BasketballNbaFieldModel();
    case 'basketball-ncaa':
      return new BasketballNcaaFieldModel();
    case 'basketball-fiba':
      return new BasketballFibaFieldModel();
    case 'field-hockey':
      return new FieldHockeyFieldModel();
    case 'football':
      return new FootballFieldModel(fieldLength, fieldWidth);
    case 'futsal':
      return new FutsalFieldModel(fieldLength, fieldWidth);
    case 'gaelic-football':
      return new GaelicFootballFieldModel(fieldLength, fieldWidth);
    case 'handball':
      return new HandballFieldModel();
    case 'ice-hockey-nhl':
      return new IceHockeyNhlFieldModel();
    case 'ice-hockey-iihf':
      return new IceHockeyIihfFieldModel();
    case 'lacrosse':
      return new LacrosseFieldModel();
    case 'netball':
      return new NetballFieldModel();
    case 'padel':
      return new PadelFieldModel();
    case 'rugby-league':
      return new RugbyLeagueFieldModel(fieldLength);
    case 'rugby-union':
      return new RugbyUnionFieldModel(fieldLength, fieldWidth);
    case 'tennis':
      return new TennisFieldModel();
    case 'volleyball':
      return new VolleyballFieldModel();
    case 'custom-grid':
      return new CustomGridFieldModel(fieldLength, fieldWidth, fieldRows, fieldColumns);
  }
}
