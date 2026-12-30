import { colorToCss } from '../../components/controls/edit-event';
import { TrackRoleColors } from '../../constants/tracking-data.constants';
import type { DataStorageType } from '../../models/rendering/component-types.model';
import type { FieldType } from '../../models/generated/FieldType';
import { Visibility3dAnnotationsType } from '../../models/rendering/field-radar-options.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { FieldSizes } from '../../services/rendering/fields/field-sizes';
import { AnnotationBaseRendererOptions, AnnotationMedia, createAnnotationBaseRendererOptions } from './annotation-base-options.factory';
import { ColorField, SelectedField, ValueField } from './controlled-value.model';

/** Que cancha se dibuja (deporte y medidas en metros). */
export interface FieldSettings {
  type: FieldType;
  length: number;
  width: number;
  /** Solo para la grilla personalizada. */
  rows: number;
  columns: number;
}

export function defaultFieldSettings(requested: FieldType = 'football'): FieldSettings {
  // Un proyecto antiguo puede traer un deporte que ya no existe: se toma fútbol.
  const type: FieldType = requested in FieldSizes ? requested : 'football';
  const [length, width] = FieldSizes[type].default;
  return { type, length, width, rows: 3, columns: 3 };
}

export interface BaseFieldOptions extends AnnotationBaseRendererOptions, FieldSettings {
  lineColor: ColorField;
}

export function createBaseFieldOptions(
  payload: Partial<BaseFieldOptions> = {},
  media: AnnotationMedia | null = null,
  field: FieldSettings = defaultFieldSettings(),
  annotationId: string | null = null,
  annotationStorageType: DataStorageType | null = null,
  parentAnnotationId: string | null = null,
): BaseFieldOptions {
  return {
    lineColor: { color: '#FF55CD' },
    ...createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId),
    ...field,
  };
}

/** Camara virtual del radar (cuando se ve la cancha en perspectiva). */
export interface FieldRadarCamera {
  position: { x: ValueField; y: ValueField; z: ValueField };
  lookAt: { x: ValueField; y: ValueField; z: ValueField };
  fov: ValueField;
  near: ValueField;
  far: ValueField;
}

export interface FieldRadarOptions extends BaseFieldOptions {
  backgroundColor: ColorField;
  backgroundPadding: ValueField;
  visibility3dAnnotations: SelectedField<Visibility3dAnnotationsType>;
  showPlayers: { checked: boolean };
  showNumbers: { checked: boolean };
  playerRadius: ValueField;
  playerHeight: ValueField;
  teamAColor: ColorField;
  teamBColor: ColorField;
  teamCColor: ColorField;
  showBall: { checked: boolean };
  ballRadius: ValueField;
  ballHeight: ValueField;
  useCamera3d: { checked: boolean };
  camera3d: FieldRadarCamera;
}

/** Radar: la cancha vista desde arriba (o en perspectiva) con los jugadores. */
export function createFieldRadarOptions(
  payload: Partial<FieldRadarOptions> = {},
  media: AnnotationMedia | null = null,
  field: FieldSettings = defaultFieldSettings(),
  annotationId: string | null = null,
  annotationStorageType: DataStorageType | null = null,
  parentAnnotationId: string | null = null,
): FieldRadarOptions {
  return {
    backgroundColor: { color: '#00ff00' },
    backgroundPadding: { value: 0.02 },
    visibility3dAnnotations: { selected: Visibility3dAnnotationsType.VideoAndRadar },
    showPlayers: { checked: true },
    showNumbers: { checked: true },
    playerRadius: { value: 0.015 },
    playerHeight: { value: 0.004 },
    teamAColor: { color: '#ff0000' },
    teamBColor: { color: '#0000ff' },
    teamCColor: { color: '#00ff00' },
    showBall: { checked: true },
    ballRadius: { value: 0.01 },
    ballHeight: { value: 0.002 },
    useCamera3d: { checked: false },
    ...createBaseFieldOptions(payload, media, field, annotationId, annotationStorageType, parentAnnotationId),
    camera3d: {
      position: { x: { value: 0.5 }, y: { value: 1.0 }, z: { value: 0.5 } },
      lookAt: { x: { value: 0.5 }, y: { value: 0.324 }, z: { value: 0.0 } },
      fov: { value: 54.0 },
      near: { value: 0.01 },
      far: { value: 100.0 },
      ...payload.camera3d,
    },
  };
}

/** Colores de los equipos A y B, y del C, con que la referencia trae sus radares. */
const ReferenceTeamColors = new Set(['#2354ff|#ff3333', '#ffffff|#ff8000']);
const ReferenceTeamCColor = 'rgba(0, 235, 0, 0)';
/** El área de cada equipo en su «Radar de Tamaño de Equipo». */
const ReferenceTeamAreas: Readonly<Record<string, 'team0' | 'team1'>> = { 'rgba(51, 51, 255, 0.6)': 'team0', 'rgba(255, 0, 0, 0.6)': 'team1' };

/**
 * Una pieza de un radar (los puntos o el área de un equipo) con los colores de los recuadros del video. La
 * referencia trae los equipos al revés (o en blanco y naranja), y a porteros y árbitros, transparentes. Si
 * tiene otros colores, alguien los eligió: se respetan.
 */
export function withTrackRoleColors<T extends Record<string, any>>(innerType: string, options: T): T {
  const color = (id: string) => String(options[id]?.color).toLowerCase();
  if (innerType === VideoComponentType.ShapePlanar) {
    const team = ReferenceTeamAreas[color('color')];
    return team ? { ...options, color: { color: colorToCss({ color: TrackRoleColors[team], opacity: 60 }) } } : options;
  }
  if (innerType !== VideoComponentType.FieldRadar || !ReferenceTeamColors.has(`${color('teamAColor')}|${color('teamBColor')}`)) return options;
  return {
    ...options,
    teamAColor: { color: TrackRoleColors.team0 },
    teamBColor: { color: TrackRoleColors.team1 },
    ...(color('teamCColor') === ReferenceTeamCColor ? { teamCColor: { color: TrackRoleColors.referee } } : {}),
  };
}

/** Cancha en 3D sobre el video (necesita la camara calibrada). */
export function createField3dOptions(
  payload: Partial<BaseFieldOptions> = {},
  media: AnnotationMedia | null = null,
  field: FieldSettings = defaultFieldSettings(),
  annotationId: string | null = null,
  annotationStorageType: DataStorageType | null = null,
): BaseFieldOptions {
  return {
    ...createBaseFieldOptions(payload, media, field, annotationId, annotationStorageType),
    position: { x: { value: 0.0 }, y: { value: 0.0 }, z: { value: 0.0 } },
    is3d: { checked: true },
  };
}
