import { DefaultEventColor } from '../../constants/coding.constants';
import { DatabaseType } from '../../models/database/database-type.model';
import { CodingCodeDatabase, CodingCodeDocument } from '../../services/database/coding-databases';
import { generateObjectId } from '../../utils/object-id.utils';
import { createCodingPadElementOptions } from './coding-pad-element.factory';
import { cloneOptions, CodingTimelineRef } from './coding-factory.utils';

/** Pre-tiempo por defecto de un code: el evento arranca 10 s antes del clic. */
export const DefaultCodePreTime = 10000;

/**
 * Code nuevo (boton del coding pad). `originalOrder`/`originalOptions` guardan
 * como quedo al crearse, para poder "restaurar" despues.
 */
export function createCodingCode(payload: Partial<CodingCodeDocument> | null, timeline: CodingTimelineRef, baseId = generateObjectId()): CodingCodeDocument {
  const codeId = `${DatabaseType.CodingCode}|${baseId}`;
  const name = payload?.name ? payload.name : 'Code';
  const options = {
    eventColor: { color: DefaultEventColor },
    shortcut: { text: '' },
    hasPreTime: { checked: true },
    preTime: { value: DefaultCodePreTime },
    hasPostTime: { checked: true },
    postTime: { value: 0 },
    isStreamable: { checked: false },
    ...createCodingPadElementOptions(
      {
        name: { text: name },
        color: { color: '#2e4580' },
        borderRadius: { value: 0.0 },
        titleColor: { color: '#ffffff' },
        counterColor: { color: '#ffffff' },
        strokeColor: { color: '#ffffff' },
        ...(payload?.options ?? {}),
      },
      codeId,
      'db',
      null,
      timeline.workspaceId,
      timeline._id,
    ),
  };
  const defaultCode = CodingCodeDatabase.GetDefaultDocument(codeId, timeline.workspaceId);
  const originalOrder = payload?.originalOrder !== undefined ? payload.originalOrder : (payload?.order ?? defaultCode.order);
  return {
    ...defaultCode,
    name,
    ...(payload ?? {}),
    originalOrder,
    _id: codeId,
    workspaceId: timeline.workspaceId,
    timelineIds: [timeline._id],
    options,
    originalOptions: cloneOptions(options),
  };
}
