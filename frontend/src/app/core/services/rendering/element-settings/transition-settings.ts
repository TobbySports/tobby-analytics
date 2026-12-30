import { AnimationType } from '../../../models/rendering/animations/animation-type.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { AnnotationDocument } from '../../database/annotation-database';
import type { RendererAnimation } from '../animations/renderer-animation-engine';
import { getAt, setAt, type CatalogTransition, type SettingsControl } from './element-settings.model';
import { EntranceControls, RepeatControls, TransitionControls, TransitionNames, Transitions } from './transition-catalog';

// Transiciones del panel, como la referencia: qué se puede agregar a cada
// tipo (annotation-transition-list.service) y con qué controles se edita
// cada una (effect-transition.component).

export type TransitionKind = 'In' | 'Out' | 'Loop';

/** Lista de transiciones de una clase en las opciones. */
export const TransitionListKeys: Readonly<Record<TransitionKind, string>> = { In: 'transitionsIn', Out: 'transitionsOut', Loop: 'transitionsLoop' };
export const TransitionGroupKeys: Readonly<Record<TransitionKind, string>> = { In: 'hasTransitionIn', Out: 'hasTransitionOut', Loop: 'hasTransitionLoop' };

export function transitionKindOfList(listId: string): TransitionKind | null {
  const entry = Object.entries(TransitionListKeys).find(([, key]) => key === listId);
  return entry ? (entry[0] as TransitionKind) : null;
}

const family = (kind: TransitionKind, name: string): readonly CatalogTransition[] => Transitions[kind][name] ?? [];

/** Las transiciones que se pueden agregar a un dibujo (las comunes y las de su tipo). */
export function transitionChoices(item: Pick<AnnotationDocument, 'innerType' | 'options'>, kind: TransitionKind): CatalogTransition[] {
  let list = [...family(kind, 'common')];
  const options = item.options ?? {};
  // Una línea siguiendo jugadores no se escala ni se gira.
  if (item.innerType === VideoComponentType.Line && options['isTracking']?.checked) list = list.filter((v) => v.id !== 'scale' && v.id !== 'rotation');
  const add = (name: string, kinds: readonly TransitionKind[] = ['In', 'Out']) => {
    if (kinds.includes(kind)) list.push(...family(kind, name));
  };
  switch (item.innerType) {
    case VideoComponentType.Video:
    case VideoComponentType.Slide:
      return kind === 'Loop' ? [] : family(kind, 'common').filter((v) => v.id === 'fade');
    case VideoComponentType.TacticalBoard:
      add('FieldRadar');
      break;
    case VideoComponentType.Line:
      add('Line');
      break;
    case VideoComponentType.Freehand:
      add('Curve');
      break;
    case VideoComponentType.FutureTrail:
      add('Curve', ['In']);
      break;
    case VideoComponentType.Trace:
      add('Curve', ['Out']);
      break;
    case VideoComponentType.Halo:
      add('Halo', ['In', 'Out', 'Loop']);
      break;
    case VideoComponentType.Ring:
      add('Ring', ['In', 'Out', 'Loop']);
      break;
    case VideoComponentType.ShapePlanar:
      add('ShapePlanar');
      break;
    case VideoComponentType.Dragger:
      add('Dragger');
      break;
    case VideoComponentType.FieldRadar:
      if (options['useCamera3d']?.checked) add('FieldRadar');
      break;
    default:
      break;
  }
  return list;
}

/** Nombre de una transición («Desconocido» si no está en el catálogo). */
export function transitionName(id: string): string {
  return TransitionNames[id] ?? 'Desconocido';
}

/** La transición nueva, como la referencia: copia del catálogo; el destello dura lo que su animación. */
export function newTransition(choice: CatalogTransition): RendererAnimation {
  const animation = structuredClone(choice) as unknown as RendererAnimation & { loop?: boolean };
  if (choice.id === 'sprite') {
    const duration = (choice.targetParams[0]?.data?.options?.duration?.value as number | undefined) ?? choice.duration;
    animation.duration = duration;
  }
  animation.type = choice.type === 'in' ? AnimationType.In : choice.type === 'out' ? AnimationType.Out : AnimationType.Loop;
  return animation;
}

/** Misma duración editable en los dos niveles de propiedades. */
export const EntranceSeconds = { min: 0, max: 10, step: 0.1, decimals: 2 } as const;

/** Controles del editor de una transición (la base de su clase y los propios). */
export function transitionControls(animation: Pick<RendererAnimation, 'id' | 'type'>): SettingsControl[] {
  const base = structuredClone(animation.type === AnimationType.Loop ? RepeatControls : EntranceControls) as SettingsControl[];
  if (animation.type === AnimationType.In) Object.assign(base[0].values, EntranceSeconds);
  const own = structuredClone(TransitionControls[animation.id] ?? []) as SettingsControl[];
  // El destello solo usa la duración: su imagen no va y viene.
  return [...(animation.id === 'sprite' ? base.slice(0, 1) : base), ...own];
}

const AllId = '.all.';

/** Lo guardado en la ruta de un control del editor (la escala «Todo» lee la X si no tiene). */
export function readTransitionRaw(animation: RendererAnimation, path: string): unknown {
  const value = getAt(animation, path);
  if (value === undefined && path.includes(AllId)) return getAt(animation, path.replace(AllId, '.x.'));
  return value ?? (path.endsWith('.value') || !path.includes('.') ? 0 : undefined);
}

/** La transición con un valor cambiado (la escala «Todo» cambia también X e Y). */
export function writeTransitionRaw(animation: RendererAnimation, path: string, value: unknown): RendererAnimation {
  const next = structuredClone(animation);
  setAt(next as unknown as Record<string, unknown>, path, value);
  if (next.id === 'scale' && path.includes(AllId)) {
    setAt(next as unknown as Record<string, unknown>, path.replace(AllId, '.x.'), value);
    setAt(next as unknown as Record<string, unknown>, path.replace(AllId, '.y.'), value);
  }
  return next;
}
