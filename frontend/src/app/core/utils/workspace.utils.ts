import { Channel, invoke } from '@tauri-apps/api/core';
import { writeInOrder } from './ordered-writes';
import { isAbsolutePath, isLocalPath, joinPath, normalizePath } from '../libs/path';

// Archivos del workspace (inspirado en `workspace.utils.ts` de Metrica). Lo
// que toca disco esta en Rust: `services/database/workspace_files.rs`.

export enum WorkspaceFolderAvailability {
  Available = 'Available',
  ContainsWorkspace = 'ContainsWorkspace',
  NotAFolder = 'NotAFolder',
  NotInspectable = 'NotInspectable',
}

/** Contenido del archivo `.tobbyworkspace`. */
export interface WorkspaceFile {
  id: string;
  name: string;
  version: string;
  createdAt?: number | null;
  [key: string]: unknown;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  path: string;
  folderPath: string;
  lastOpened: number;
  createdAt: number | null;
}

/** Ruta absoluta de un archivo referenciado desde el workspace (puede ser relativa a su carpeta). */
export function getAbsolutePath(workspace: Pick<WorkspaceInfo, 'folderPath'>, metadata: { filePath: string }): string {
  if (!metadata.filePath || !isLocalPath(metadata.filePath)) {
    return metadata.filePath;
  }
  return isAbsolutePath(metadata.filePath) ? normalizePath(metadata.filePath) : joinPath(workspace.folderPath, metadata.filePath);
}

export function getWorkspaceFolderAvailability(path: string): Promise<WorkspaceFolderAvailability> {
  return invoke('get_workspace_folder_availability', { path });
}

export function readWorkspaceFile(path: string): Promise<WorkspaceFile> {
  return invoke('read_workspace_file', { path });
}

export function writeWorkspaceFile(path: string, workspace: WorkspaceFile): Promise<void> {
  return writeInOrder('write_workspace_file', { path, workspace });
}

export function getWorkspaceId(path: string): Promise<string | null> {
  return invoke('get_workspace_id', { path });
}

/** Lo que hizo una reparación: el sufijo del backup creado y cuántos documentos no se pudieron rescatar. */
export interface RepairReport {
  backupSuffix: string;
  discarded: number;
}

/** Rearma la base descartando documentos corruptos o invalidos. Si falla, el proyecto queda como estaba. */
export function repairWorkspace(folderPath: string, onProgress: (progress: number) => void): Promise<RepairReport | null> {
  const channel = new Channel<number>();
  channel.onmessage = onProgress;
  return invoke('repair_workspace', { folderPath, onProgress: channel });
}

/** Vuelve la base al backup que dejo una reparacion (`backupSuffix`: '', '-1', ...). */
export function restoreWorkspaceBackup(folderPath: string, backupSuffix: string, onProgress: (progress: number) => void): Promise<boolean> {
  const channel = new Channel<number>();
  channel.onmessage = onProgress;
  return invoke('restore_workspace_repair_backup', { folderPath, backupSuffix, onProgress: channel });
}

export function removeWorkspaceFolder(folderPath: string): Promise<void> {
  return invoke('remove_workspace_folder', { folderPath });
}
