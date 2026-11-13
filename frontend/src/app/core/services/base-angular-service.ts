/** Base para servicios que se comportan distinto en la ventana principal y en las secundarias. */
export class BaseAngularService {
  private _isMainWindow = true;

  get isMainWindow(): boolean {
    return this._isMainWindow;
  }

  setup(isMainWindow: boolean): void | Promise<void> {
    this._isMainWindow = isMainWindow;
  }

  tearDown(): void | Promise<void> {}
}
