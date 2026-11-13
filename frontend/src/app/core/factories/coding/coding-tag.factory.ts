import { CodingTagInsertionMode } from '../../models/database/coding-tag.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { CodingTagDatabase, CodingTagDocument } from '../../services/database/coding-databases';
import { generateObjectId } from '../../utils/object-id.utils';
import { createCodingPadElementOptions } from './coding-pad-element.factory';
import { cloneOptions, CodingTimelineRef } from './coding-factory.utils';

/** Tag nuevo; por defecto se agrega al evento que se crea despues de pulsarlo. */
export function createCodingTag(payload: Partial<CodingTagDocument> | null, timeline: CodingTimelineRef, baseId = generateObjectId()): CodingTagDocument {
  const tagId = `${DatabaseType.CodingTag}|${baseId}`;
  const name = payload?.name ? payload.name : 'Tag';
  const options = {
    shortcut: { text: '' },
    insertionType: { selected: CodingTagInsertionMode.AfterCode },
    ...createCodingPadElementOptions(
      {
        name: { text: name },
        color: { color: '#fbde57' },
        borderRadius: { value: 0.15 },
        titleColor: { color: '#000000' },
        counterColor: { color: '#000000' },
        strokeColor: { color: '#ffffff' },
        ...(payload?.options ?? {}),
      },
      tagId,
      'db',
      null,
      timeline.workspaceId,
      timeline._id,
    ),
  };
  return {
    ...CodingTagDatabase.GetDefaultDocument(tagId, timeline.workspaceId),
    name,
    ...(payload ?? {}),
    options,
    originalOptions: cloneOptions(options),
    _id: tagId,
    workspaceId: timeline.workspaceId,
    timelineIds: [timeline._id],
  };
}
