import { DatabaseType } from '../models/database/database-type.model';
import type { ContainerDocument } from '../services/database/container-database';

const DefaultColor = '#ffffff';

export function createContainer(containerId: string, parentId: string | null, workspaceId: string, name: string, order = 0): ContainerDocument {
  const nowDate = Date.now();
  return {
    _id: containerId,
    workspaceId,
    type: DatabaseType.Container,
    parentId,
    name,
    color: DefaultColor,
    notes: '',
    order,
    tags: [],
    dateCreation: nowDate,
    dateUpdate: nowDate,
    visible: true,
    lock: false,
    expanded: true,
  };
}
