import { DatabaseType } from '../../models/database/database-type.model';
import { BaseDatabase, DatabaseErrorCallback, DatabaseDocument } from './base-database';

/** Carpeta del organizador: agrupa timelines u otros containers. */
export interface ContainerDocument extends DatabaseDocument {
  type: DatabaseType.Container;
  parentId: string | null;
  name: string;
  color: string;
  notes: string;
  dateCreation: number;
  dateUpdate: number;
  order: number;
  tags: string[];
  visible: boolean;
  lock: boolean;
  expanded: boolean;
}

export class ContainerDatabase extends BaseDatabase<ContainerDocument> {
  static GetDefaultDocument(id: string, workspaceId: string): ContainerDocument {
    const nowDate = Date.now();
    return {
      _id: id,
      workspaceId,
      type: DatabaseType.Container,
      parentId: null,
      name: 'New Folder',
      color: '#71CAF5',
      notes: '',
      dateCreation: nowDate,
      dateUpdate: nowDate,
      order: 0,
      tags: [],
      visible: true,
      lock: false,
      expanded: true,
    };
  }

  constructor(workspaceId: string, workspaceName: string, onError?: DatabaseErrorCallback) {
    super(workspaceId, workspaceName, DatabaseType.Container, onError);
  }

  getDefaultDocument(id: string): ContainerDocument {
    return ContainerDatabase.GetDefaultDocument(id, this.workspaceId);
  }

  /** Un container no puede ser su propio padre. */
  override validateDocument(document: ContainerDocument): boolean {
    return super.validateDocument(document) && document.parentId !== document._id;
  }
}
