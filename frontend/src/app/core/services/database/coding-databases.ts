import { DatabaseIndexName } from '../../models/database/database-index.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { BaseDatabase, DatabaseErrorCallback, DatabaseDocument, IndexDefinition } from './base-database';

// Bases de la codificacion: codes (botones del coding pad), eventos (un code
// aplicado en un rango de tiempo), tags, grupos de tags, imports, elementos
// estaticos y links entre elementos. Todas exigen que el id empiece con su
// tipo (`coding-code|...`), para no mezclar documentos entre bases.

interface CodingDocument extends DatabaseDocument {
  type: DatabaseType;
  name: string;
  timelineIds: string[];
  importId: string | null;
  dateCreation: number;
  dateUpdate: number;
  options?: Record<string, any>;
  /** Opciones con las que se creo el elemento (para "restaurar"). */
  originalOptions?: Record<string, any>;
}

export interface CodingCodeDocument extends CodingDocument {
  innerType: VideoComponentType;
  order: number;
  originalOrder: number;
  tagGroupIds: string[];
}

export interface CodingEventDocument extends DatabaseDocument {
  type: DatabaseType.CodingEvent;
  codeId: string;
  tagIds: string[];
  timelineId: string;
  importId: string | null;
  options: { color: { color: string }; notes: { text: string } };
  startTime: number;
  eventTime: number;
  endTime: number;
  dateCreation: number;
  dateUpdate: number;
}

export interface CodingTagDocument extends CodingDocument {
  innerType: VideoComponentType;
  groupId: string;
  order: number;
}

export interface CodingTagGroupDocument extends CodingDocument {
  order: number;
}

export interface CodingImportDocument extends CodingDocument {
  innerType: string | null;
}

export interface CodingStaticDocument extends CodingDocument {
  innerType: VideoComponentType;
}

export interface CodingLinkDocument extends CodingDocument {
  innerType: VideoComponentType;
}

/** Base comun: valida que el id empiece con el tipo. */
abstract class BaseCodingDatabase<T extends DatabaseDocument> extends BaseDatabase<T> {
  override validateDocument(document: T): boolean {
    return super.validateDocument(document, true);
  }
}

function dates(): { dateCreation: number; dateUpdate: number } {
  const nowDate = Date.now();
  return { dateCreation: nowDate, dateUpdate: nowDate };
}

export class CodingCodeDatabase extends BaseCodingDatabase<CodingCodeDocument> {
  static GetDefaultDocument(id: string, workspaceId: string): CodingCodeDocument {
    return {
      _id: id,
      type: DatabaseType.CodingCode,
      innerType: VideoComponentType.CodingPadElement,
      name: '',
      order: 0,
      originalOrder: 0,
      workspaceId,
      timelineIds: [],
      importId: null,
      tagGroupIds: [],
      ...dates(),
    };
  }

  constructor(workspaceId: string, workspaceName: string, onError?: DatabaseErrorCallback) {
    super(workspaceId, workspaceName, DatabaseType.CodingCode, onError);
  }

  getDefaultDocument(id: string): CodingCodeDocument {
    return CodingCodeDatabase.GetDefaultDocument(id, this.workspaceId);
  }
}

export class CodingEventDatabase extends BaseCodingDatabase<CodingEventDocument> {
  static GetDefaultDocument(id: string, workspaceId: string): CodingEventDocument {
    return {
      _id: id,
      type: DatabaseType.CodingEvent,
      codeId: '',
      tagIds: [],
      workspaceId,
      timelineId: '',
      importId: null,
      options: { color: { color: '#000000' }, notes: { text: '' } },
      startTime: 0,
      eventTime: 0,
      endTime: 0,
      ...dates(),
    };
  }

  constructor(workspaceId: string, workspaceName: string, onError?: DatabaseErrorCallback) {
    super(workspaceId, workspaceName, DatabaseType.CodingEvent, onError);
  }

  getDefaultDocument(id: string): CodingEventDocument {
    return CodingEventDatabase.GetDefaultDocument(id, this.workspaceId);
  }

  /** Un evento siempre pertenece a un timeline. */
  override validateDocument(document: CodingEventDocument): boolean {
    return super.validateDocument(document) && !!document.timelineId;
  }

  override getIndexDefinitions(): IndexDefinition<CodingEventDocument>[] {
    return [{ name: DatabaseIndexName.TimelineId, getValue: (event) => event.timelineId }];
  }
}

export class CodingTagDatabase extends BaseCodingDatabase<CodingTagDocument> {
  static GetDefaultDocument(id: string, workspaceId: string): CodingTagDocument {
    return {
      _id: id,
      type: DatabaseType.CodingTag,
      innerType: VideoComponentType.CodingPadElement,
      name: '',
      groupId: '',
      workspaceId,
      timelineIds: [],
      importId: null,
      order: 0,
      ...dates(),
    };
  }

  constructor(workspaceId: string, workspaceName: string, onError?: DatabaseErrorCallback) {
    super(workspaceId, workspaceName, DatabaseType.CodingTag, onError);
  }

  getDefaultDocument(id: string): CodingTagDocument {
    return CodingTagDatabase.GetDefaultDocument(id, this.workspaceId);
  }
}

export class CodingTagGroupDatabase extends BaseCodingDatabase<CodingTagGroupDocument> {
  static GetDefaultDocument(id: string, workspaceId: string): CodingTagGroupDocument {
    return { _id: id, type: DatabaseType.CodingTagGroup, name: '', order: 0, workspaceId, timelineIds: [], importId: null, ...dates() };
  }

  constructor(workspaceId: string, workspaceName: string, onError?: DatabaseErrorCallback) {
    super(workspaceId, workspaceName, DatabaseType.CodingTagGroup, onError);
  }

  getDefaultDocument(id: string): CodingTagGroupDocument {
    return CodingTagGroupDatabase.GetDefaultDocument(id, this.workspaceId);
  }
}

export class CodingImportDatabase extends BaseCodingDatabase<CodingImportDocument> {
  static GetDefaultDocument(id: string, workspaceId: string): CodingImportDocument {
    return { _id: id, type: DatabaseType.CodingImport, innerType: null, name: '', workspaceId, timelineIds: [], importId: null, ...dates() };
  }

  constructor(workspaceId: string, workspaceName: string, onError?: DatabaseErrorCallback) {
    super(workspaceId, workspaceName, DatabaseType.CodingImport, onError);
  }

  getDefaultDocument(id: string): CodingImportDocument {
    return CodingImportDatabase.GetDefaultDocument(id, this.workspaceId);
  }
}

export class CodingStaticDatabase extends BaseCodingDatabase<CodingStaticDocument> {
  static GetDefaultDocument(id: string, workspaceId: string): CodingStaticDocument {
    return {
      _id: id,
      type: DatabaseType.CodingStatic,
      innerType: VideoComponentType.CodingPadElement,
      name: '',
      workspaceId,
      timelineIds: [],
      importId: null,
      ...dates(),
    };
  }

  constructor(workspaceId: string, workspaceName: string, onError?: DatabaseErrorCallback) {
    super(workspaceId, workspaceName, DatabaseType.CodingStatic, onError);
  }

  getDefaultDocument(id: string): CodingStaticDocument {
    return CodingStaticDatabase.GetDefaultDocument(id, this.workspaceId);
  }
}

export class CodingLinkDatabase extends BaseCodingDatabase<CodingLinkDocument> {
  static GetDefaultDocument(id: string, workspaceId: string): CodingLinkDocument {
    return {
      _id: id,
      type: DatabaseType.CodingLink,
      innerType: VideoComponentType.CodingPadLink,
      name: '',
      workspaceId,
      timelineIds: [],
      importId: null,
      ...dates(),
    };
  }

  constructor(workspaceId: string, workspaceName: string, onError?: DatabaseErrorCallback) {
    super(workspaceId, workspaceName, DatabaseType.CodingLink, onError);
  }

  getDefaultDocument(id: string): CodingLinkDocument {
    return CodingLinkDatabase.GetDefaultDocument(id, this.workspaceId);
  }
}
