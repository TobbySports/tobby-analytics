/** Algo que se puede deshacer y rehacer. Los del mismo `groupId` van juntos. */
export interface UndoRedoCommand {
  groupId?: string | null;
  undo: () => unknown | Promise<unknown>;
  redo: () => unknown | Promise<unknown>;
}

/**
 * Pila de deshacer/rehacer (como JavaScript-Undo-Manager, que usa Metrica):
 * agregar un comando descarta lo que se podia rehacer; los comandos
 * consecutivos con el mismo `groupId` se deshacen/rehacen en un solo paso.
 */
export class UndoRedoManager {
  private _commands: UndoRedoCommand[] = [];
  private _index = -1;
  private _limit = 0;
  private _isExecuting = false;
  private _callback: (() => void) | null = null;

  /** Se llama cada vez que cambia lo que se puede deshacer/rehacer. */
  setCallback(callback: (() => void) | null): void {
    this._callback = callback;
  }

  add(command: UndoRedoCommand): void {
    if (this._isExecuting) {
      console.warn('Cannot add command while executing.');
      return;
    }
    this._commands.splice(this._index + 1);
    this._commands.push(command);
    if (this._limit && this._commands.length > this._limit) {
      this._commands.splice(0, this._commands.length - this._limit);
    }
    this._index = this._commands.length - 1;
    this._callback?.();
  }

  async undo(): Promise<void> {
    const commands = this._takeGroup(-1);
    // Se juntan antes de ejecutar para que un `add` en medio no los mezcle.
    for (const command of commands) {
      await this._execute(command, 'undo');
    }
    if (commands.length > 0) {
      this._callback?.();
    }
  }

  async redo(): Promise<void> {
    const commands = this._takeGroup(1);
    for (const command of commands) {
      await this._execute(command, 'redo');
    }
    if (commands.length > 0) {
      this._callback?.();
    }
  }

  clear(): void {
    const prevSize = this._commands.length;
    this._commands = [];
    this._index = -1;
    if (prevSize > 0) {
      this._callback?.();
    }
  }

  hasUndo(): boolean {
    return this._index !== -1;
  }

  hasRedo(): boolean {
    return this._index < this._commands.length - 1;
  }

  getCommands(groupId?: string): readonly UndoRedoCommand[] {
    return groupId ? this._commands.filter((c) => c.groupId === groupId) : this._commands;
  }

  getIndex(): number {
    return this._index;
  }

  /** Maximo de comandos guardados (0 = sin limite). */
  setLimit(max: number): void {
    this._limit = max;
  }

  /**
   * Toma el comando siguiente en la direccion pedida y los consecutivos con
   * el mismo `groupId`, moviendo el indice. Sin grupo se toma uno solo.
   */
  private _takeGroup(direction: -1 | 1): UndoRedoCommand[] {
    const offset = direction === -1 ? 0 : 1;
    let command = this._commands[this._index + offset];
    if (!command) {
      return [];
    }
    const groupId = command.groupId;
    const commands: UndoRedoCommand[] = [];
    while (command) {
      commands.push(command);
      this._index += direction;
      if (!groupId) {
        break;
      }
      command = this._commands[this._index + offset];
      if (!command || command.groupId !== groupId) {
        break;
      }
    }
    return commands;
  }

  private async _execute(command: UndoRedoCommand, action: 'undo' | 'redo'): Promise<void> {
    if (typeof command?.[action] !== 'function') {
      return;
    }
    this._isExecuting = true;
    try {
      await command[action]();
    } finally {
      this._isExecuting = false;
    }
  }
}
