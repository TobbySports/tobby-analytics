// Simulacion en memoria de los comandos Rust que usan `database/` y
// `local-storage/`, para testear la logica TS sin la app de escritorio.
// Uso en un spec:
//   const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
//   vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke, Channel: FakeChannel }));
//   beforeEach(() => tauri.invoke.mockImplementation(createFakeTauri().invoke));

export class FakeChannel<T> {
  onmessage: (value: T) => void = () => {};
}

export interface FakeTauri {
  invoke: (command: string, args?: any) => Promise<any>;
  /** documentos por workspace -> tipo -> id */
  workspaces: Map<string, Map<string, Map<string, any>>>;
  openWorkspaces: Set<string>;
  storage: Map<string, unknown>;
  files: Map<string, any>;
  existingPaths: Set<string>;
  /** Lo que responde `repair_workspace`. */
  repairReport: { backupSuffix: string; discarded: number };
  removedPaths: string[];
  calls: { command: string; args: any }[];
  /** Si se define, el comando falla con ese error. */
  failures: Map<string, string>;
  /** Resultado de `probe_media` por ruta (si no esta, falla). */
  probes: Map<string, any>;
  copied: { from: string; to: string }[];
  createdDirs: string[];
  openedFolders: string[];
  /** Archivos habilitados para el `<video>` (`allow_media_file`). */
  allowedMediaFiles: string[];
}

export function createFakeTauri(): FakeTauri {
  const fake: FakeTauri = {
    workspaces: new Map(),
    openWorkspaces: new Set(),
    storage: new Map(),
    files: new Map(),
    existingPaths: new Set(),
    repairReport: { backupSuffix: '', discarded: 0 },
    removedPaths: [],
    calls: [],
    failures: new Map(),
    probes: new Map(),
    copied: [],
    createdDirs: [],
    openedFolders: [],
    allowedMediaFiles: [],
    invoke: async (command: string, args: any = {}) => {
      fake.calls.push({ command, args });
      const failure = fake.failures.get(command);
      if (failure) {
        throw failure;
      }
      const store = (dbType = args.dbType) => {
        if (!fake.openWorkspaces.has(args.workspaceId)) {
          throw `workspace '${args.workspaceId}' no esta abierto`;
        }
        let byType = fake.workspaces.get(args.workspaceId);
        if (!byType) {
          byType = new Map();
          fake.workspaces.set(args.workspaceId, byType);
        }
        let docs = byType.get(dbType);
        if (!docs) {
          docs = new Map();
          byType.set(dbType, docs);
        }
        return docs;
      };
      switch (command) {
        case 'open_workspace_databases':
          fake.openWorkspaces.add(args.workspaceId);
          return null;
        case 'close_workspace_databases':
          fake.openWorkspaces.delete(args.workspaceId);
          return null;
        case 'workspace_db_get_all':
          return structuredClone([...store().values()]);
        case 'workspace_db_apply':
          for (const { dbType, id, document } of args.changes) {
            if (document) store(dbType).set(id, structuredClone(document));
            else store(dbType).delete(id);
          }
          return null;
        case 'workspace_db_put':
          for (const doc of args.documents) {
            store().set(doc._id, structuredClone(doc));
          }
          return null;
        case 'workspace_db_remove':
          for (const id of args.ids) {
            store().delete(id);
          }
          return null;
        case 'workspace_db_remove_all':
          store().clear();
          return null;
        case 'read_workspace_file': {
          const file = fake.files.get(args.path);
          if (!file) {
            throw `no existe ${args.path}`;
          }
          return structuredClone(file);
        }
        case 'write_workspace_file':
          fake.files.set(args.path, structuredClone(args.workspace));
          return null;
        case 'get_workspace_id':
          return fake.files.get(args.path)?.version ? fake.files.get(args.path).id : null;
        case 'repair_workspace':
          args.onProgress.onmessage(0.5);
          args.onProgress.onmessage(1);
          return structuredClone(fake.repairReport);
        case 'restore_workspace_repair_backup':
          args.onProgress.onmessage(1);
          return true;
        case 'remove_workspace_folder':
          fake.removedPaths.push(args.folderPath);
          return null;
        case 'local_storage_notice':
          return null;
        case 'local_storage_get':
          return fake.storage.has(args.id) ? structuredClone(fake.storage.get(args.id)) : null;
        case 'local_storage_put':
          fake.storage.set(args.id, structuredClone(args.data));
          return null;
        case 'local_storage_remove':
          fake.storage.delete(args.id);
          return null;
        case 'path_exists':
          return fake.existingPaths.has(args.path);
        case 'remove_path':
          fake.removedPaths.push(args.path);
          return null;
        case 'get_workspace_folder_availability':
          return fake.existingPaths.has(args.path) ? (fake.files.has(`${args.path}/${args.path.split('/').pop()}.tobbyworkspace`) ? 'ContainsWorkspace' : 'Available') : 'Available';
        case 'ensure_dir':
          fake.createdDirs.push(args.path);
          fake.existingPaths.add(args.path);
          return null;
        case 'copy_file':
          if (!fake.existingPaths.has(args.from)) {
            return false;
          }
          fake.copied.push({ from: args.from, to: args.to });
          fake.existingPaths.add(args.to);
          return true;
        case 'move_path':
          fake.existingPaths.delete(args.from);
          fake.existingPaths.add(args.to);
          return null;
        case 'open_folder':
          fake.openedFolders.push(args.path);
          return null;
        case 'probe_media': {
          const probe = fake.probes.get(args.path);
          if (!probe) {
            throw `no existe '${args.path}'`;
          }
          return structuredClone(probe);
        }
        case 'allow_media_file':
          if (!fake.existingPaths.has(args.path)) {
            throw `no existe el archivo '${args.path}'`;
          }
          fake.allowedMediaFiles.push(args.path);
          return null;
        default:
          throw `comando no simulado: ${command}`;
      }
    },
  };
  return fake;
}
