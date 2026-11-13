import { DatabaseType } from '../../models/database/database-type.model';
import { DataStorageType } from '../../models/rendering/component-types.model';
import { CodingLinkType } from '../../models/rendering/coding-pad-link-options.model';
import {
  CodingImportDatabase,
  CodingImportDocument,
  CodingLinkDatabase,
  CodingLinkDocument,
  CodingStaticDatabase,
  CodingStaticDocument,
  CodingTagGroupDatabase,
  CodingTagGroupDocument,
} from '../../services/database/coding-databases';
import { generateObjectId } from '../../utils/object-id.utils';
import { createBaseRendererOptions } from '../rendering/base-renderer-options.factory';
import { createCodingPadElementOptions } from './coding-pad-element.factory';
import { cloneOptions, CodingTimelineRef } from './coding-factory.utils';

// Factories de los elementos de codificacion sin logica propia: grupos de
// tags, imports, estaticos (dibujos de fondo del pad) y links.

export function createCodingTagGroup(payload: Partial<CodingTagGroupDocument> | null, timeline: CodingTimelineRef, baseId = generateObjectId()): CodingTagGroupDocument {
  const tagGroupId = `${DatabaseType.CodingTagGroup}|${baseId}`;
  return {
    ...CodingTagGroupDatabase.GetDefaultDocument(tagGroupId, timeline.workspaceId),
    ...(payload ?? {}),
    _id: tagGroupId,
    workspaceId: timeline.workspaceId,
    timelineIds: [timeline._id],
  };
}

export function createCodingImport(payload: Partial<CodingImportDocument> | null, timeline: CodingTimelineRef, baseId = generateObjectId()): CodingImportDocument {
  const importId = `${DatabaseType.CodingImport}|${baseId}`;
  return {
    ...CodingImportDatabase.GetDefaultDocument(importId, timeline.workspaceId),
    ...(payload ?? {}),
    _id: importId,
    workspaceId: timeline.workspaceId,
    timelineIds: [timeline._id],
  };
}

export function createCodingStatic(payload: Partial<CodingStaticDocument> | null, timeline: CodingTimelineRef, baseId = generateObjectId()): CodingStaticDocument {
  const codingStaticId = `${DatabaseType.CodingStatic}|${baseId}`;
  const name = payload?.name ? payload.name : '';
  const options = createCodingPadElementOptions({ name: { text: name }, ...(payload?.options ?? {}) }, codingStaticId, 'db', null, timeline.workspaceId, timeline._id);
  return {
    ...CodingStaticDatabase.GetDefaultDocument(codingStaticId, timeline.workspaceId),
    name,
    ...(payload ?? {}),
    _id: codingStaticId,
    workspaceId: timeline.workspaceId,
    timelineIds: [timeline._id],
    options,
    originalOptions: cloneOptions(options),
  };
}

/** Opciones de un link entre dos elementos del coding pad (origen -> destino). */
export function createCodingLinkOptions(payload: object = {}, dataId: string | null = null, dataStorageType: DataStorageType | null = null, parentRendererId: string | null = null, workspaceId: string | null = null, timelineId: string | null = null) {
  return {
    sourceId: { selected: '' },
    destinationId: { selected: '' },
    type: { selected: CodingLinkType.Absolute },
    ...createBaseRendererOptions(payload, dataId, dataStorageType, parentRendererId, workspaceId, timelineId),
  };
}

export function createCodingLink(payload: Partial<CodingLinkDocument> | null, timeline: CodingTimelineRef, baseId = generateObjectId()): CodingLinkDocument {
  const linkId = `${DatabaseType.CodingLink}|${baseId}`;
  return {
    ...CodingLinkDatabase.GetDefaultDocument(linkId, timeline.workspaceId),
    ...(payload ?? {}),
    options: createCodingLinkOptions({ ...(payload?.options ?? {}) }, linkId, 'db', null, timeline.workspaceId, timeline._id),
    _id: linkId,
    workspaceId: timeline.workspaceId,
    timelineIds: [timeline._id],
  };
}
