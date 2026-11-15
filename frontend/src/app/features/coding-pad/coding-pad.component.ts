import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  OnDestroy,
  signal,
  viewChild,
} from '@angular/core';

import { FormsModule } from '@angular/forms';

import { DatabaseType } from '../../core/models/database/database-type.model';

import { shortcutMatches } from '../../core/libs/shortcuts';

import {
  CodingPadService,
  type PadBounds,
  type PadAppearance,
  type PadAlignment,
} from '../../core/services/coding/coding-pad.service';

import { FileDialogService } from '../../core/services/file-dialog.service';

import { MediaSourceService } from '../../core/services/playback/media-source.service';

import type { Playback } from '../../core/services/playback/playback.class';

interface Gesture {
  timeline: string;
  pointer: number;
  x: number;
  y: number;
  width: number;
  resize: boolean;
  bounds: Map<string, PadBounds>;
  moved: boolean;
}

@Component({
  selector: 'app-coding-pad',
  imports: [FormsModule],
  templateUrl: './coding-pad.component.html',
  styleUrl: './coding-pad.component.css',
})
export class CodingPadComponent implements OnDestroy {
  readonly playback = input.required<Playback>();

  readonly disabled = input(false);

  protected readonly pad = inject(CodingPadService);

  protected readonly codeType = DatabaseType.CodingCode;

  protected readonly tagType = DatabaseType.CodingTag;

  protected readonly staticType = DatabaseType.CodingStatic;

  protected readonly editing = signal(false);

  protected readonly intervals = signal(false);

  protected readonly selected = signal<readonly string[]>([]);

  protected readonly preview = signal<ReadonlyMap<string, PadBounds>>(new Map());

  protected readonly message = signal('');

  private readonly dialogs = inject(FileDialogService);

  private readonly sources = inject(MediaSourceService);

  private readonly requestedImages = new Set<string>();

  private destroyed = false;

  protected readonly imageUrls = signal<Readonly<Record<string, string>>>({});

  private readonly board = viewChild<ElementRef<HTMLElement>>('board');

  private gesture: Gesture | null = null;

  protected draft: PadAppearance | null = null;
  protected alignment: PadAlignment = 'left';
  protected includeLink = true;

  protected readonly views = computed(() =>
    this.pad
      .items()
      .map((view) => ({ ...view, bounds: this.preview().get(view.item._id) ?? view.bounds })),
  );

  private readonly boundsById = computed(
    () => new Map(this.views().map((view) => [view.item._id, view.bounds])),
  );

  protected readonly boardHeight = computed(() =>
    Math.max(360, ...this.views().map((view) => (view.bounds.y + view.bounds.height) * 400 + 16)),
  );

  protected readonly firstSelected = computed(() =>
    this.pad.items().find((view) => view.item._id === this.selected()[0]),
  );

  private readonly onBlur = () => this.cancel();

  constructor() {
    effect(() => {
      const available = new Set(this.pad.items().map((view) => view.item._id));
      this.selected.update((current) => {
        const next = current.filter((id) => available.has(id));
        return next.length === current.length ? current : next;
      });
    });
    effect(() => {
      const timeline = this.pad.coding.timeline();

      // El cambio de secuencia cancela un gesto sin guardar la previsualización.

      void timeline;

      this.cancel();
      this.selected.set([]);
      this.message.set('');
    });

    effect(() => {
      const item = this.firstSelected()?.item;

      this.draft = item ? this.pad.appearance(item._id) : null;
    });

    effect(() => {
      for (const view of this.pad.items()) {
        const path = view.item.options?.['image']?.path;

        if (!path || this.requestedImages.has(path)) continue;

        this.requestedImages.add(path);

        this.sources
          .getFileUrl(path)
          .then((url) => {
            if (!this.destroyed) this.imageUrls.update((urls) => ({ ...urls, [path]: url }));
          })
          .catch((error) => {
            this.requestedImages.delete(path);

            if (!this.destroyed) this.message.set(`No se pudo cargar la imagen: ${error}`);
          });
      }
    });

    window.addEventListener('blur', this.onBlur);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.cancel();
    window.removeEventListener('blur', this.onBlur);
  }

  protected bounds(id: string): PadBounds | null {
    return this.boundsById().get(id) ?? null;
  }

  protected setEditing(value: boolean): void {
    this.cancel();
    this.editing.set(value);
    this.selected.set([]);
  }

  protected async act(action: () => unknown): Promise<void> {
    this.message.set('');

    try {
      await action();

      const ref = this.pad.coding.timeline();

      if (ref) await this.pad.flush();
    } catch (error) {
      this.message.set(String(error));
    }
  }

  protected activate(event: MouseEvent, id: string): void {
    if (this.disabled()) return;

    if (this.editing()) {
      if (event.detail === 0) this.selected.set([id]);

      return;
    }

    void this.act(() => this.pad.activate(id, Math.round(this.playback().time), this.intervals()));
  }

  protected down(event: PointerEvent, id: string, resize = false): void {
    if (!this.editing() || this.disabled() || this.gesture || event.button !== 0) return;

    const additive = event.shiftKey || event.ctrlKey || event.metaKey;

    let ids = [...this.selected()];

    if (additive && ids.includes(id) && !resize) {
      this.selected.set(ids.filter((value) => value !== id));
      return;
    }

    if (!ids.includes(id)) ids = additive ? [...ids, id] : [id];

    if (resize) ids = [id];

    this.selected.set(ids);

    const board = this.board()!.nativeElement;

    const width = board.getBoundingClientRect().width;

    if (width <= 0) return;

    this.gesture = {
      timeline: JSON.stringify(this.pad.coding.timeline()),
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      width,
      resize,
      bounds: new Map(
        this.pad
          .items()
          .filter((view) => ids.includes(view.item._id))
          .map((view) => [view.item._id, { ...view.bounds }]),
      ),
      moved: false,
    };

    board.setPointerCapture(event.pointerId);

    board.focus({ preventScroll: true });

    event.preventDefault();
    event.stopPropagation();
  }

  protected move(event: PointerEvent): void {
    const gesture = this.gesture;

    if (!gesture || gesture.pointer !== event.pointerId) return;

    const dx = (event.clientX - gesture.x) / gesture.width;

    const dy = (event.clientY - gesture.y) / 400;

    if (!gesture.moved && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 3)
      return;

    gesture.moved = true;

    const bounds = [...gesture.bounds.values()];

    const x = Math.min(
      1 - Math.max(...bounds.map((b) => b.x + b.width)),
      Math.max(-Math.min(...bounds.map((b) => b.x)), dx),
    );

    const y = Math.max(-Math.min(...bounds.map((b) => b.y)), dy);

    this.preview.set(
      new Map(
        [...gesture.bounds].map(([id, b]) => [
          id,
          gesture.resize
            ? {
                ...b,
                width: Math.max(0.08, Math.min(1 - b.x, b.width + dx)),
                height: Math.max(0.07, Math.min(1, b.height + dy)),
              }
            : { ...b, x: b.x + x, y: b.y + y },
        ]),
      ),
    );

    event.preventDefault();
  }

  protected up(event: PointerEvent): void {
    const gesture = this.gesture;

    if (!gesture || gesture.pointer !== event.pointerId) return;

    const changes = new Map(this.preview());

    this.release();

    if (gesture.moved && gesture.timeline === JSON.stringify(this.pad.coding.timeline()))
      void this.act(() => this.pad.saveBounds(changes));
  }

  protected cancel(event?: PointerEvent): void {
    if (event && this.gesture && event.pointerId !== this.gesture.pointer) return;

    this.release();
  }

  private release(): void {
    const gesture = this.gesture;

    this.gesture = null;

    this.preview.set(new Map());

    const board = this.board()?.nativeElement;

    if (gesture && board?.hasPointerCapture(gesture.pointer))
      board.releasePointerCapture(gesture.pointer);
  }

  protected key(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;

    if (target.closest('input,textarea,select,[contenteditable="true"]')) return;

    if (event.key === 'Escape') {
      this.cancel();
      event.preventDefault();
      return;
    }

    if (this.disabled() || event.repeat) return;

    if (this.editing()) {
      if (shortcutMatches('CmdOrCtrl+D', event)) {
        event.preventDefault();
        event.stopPropagation();
        this.duplicateSelection();
        return;
      }
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [-0.005, 0],
        ArrowRight: [0.005, 0],
        ArrowUp: [0, -0.01],
        ArrowDown: [0, 0.01],
      };

      const delta = moves[event.key];

      if (!delta || !this.selected().length) return;

      event.preventDefault();
      event.stopPropagation();

      if (event.shiftKey) {
        void this.act(() =>
          this.pad.saveBounds(
            new Map(
              this.pad
                .items()
                .filter((view) => this.selected().includes(view.item._id))
                .map((view) => [
                  view.item._id,
                  {
                    ...view.bounds,
                    width: Math.min(1 - view.bounds.x, view.bounds.width + delta[0]),
                    height: view.bounds.height + delta[1],
                  },
                ]),
            ),
          ),
        );
      } else {
        void this.act(() => this.pad.translate(this.selected(), delta[0], delta[1]));
      }

      return;
    }

    const view = this.pad
      .items()
      .find(
        (view) =>
          view.item.type !== this.staticType &&
          view.item.options?.['shortcut']?.text &&
          shortcutMatches(view.item.options['shortcut'].text, event),
      );

    if (!view) return;

    event.preventDefault();
    event.stopPropagation();

    void this.act(() =>
      this.pad.activate(view.item._id, Math.round(this.playback().time), this.intervals()),
    );
  }

  protected duplicateSelection(): void {
    if (this.disabled() || !this.selected().length) return;
    this.cancel();
    void this.act(() => this.selected.set(this.pad.duplicate(this.selected())));
  }

  protected alignSelection(): void {
    if (this.disabled()) return;
    this.cancel();
    void this.act(() => this.pad.align(this.selected(), this.alignment));
  }

  protected linkSelection(): void {
    if (this.disabled()) return;
    void this.act(() => this.pad.linkSelection(this.selected(), this.includeLink));
  }

  protected captureShortcut(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (!this.draft) return;
    if (event.key === 'Backspace' || event.key === 'Delete') { this.draft.shortcut = ''; return; }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
    if (event.key === 'Escape') return;
    const aliases: Record<string, string> = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down' };
    const key = aliases[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key);
    if (!/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Space|Left|Right|Up|Down|Enter|Tab)$/.test(key)) return;
    this.draft.shortcut = [event.ctrlKey || event.metaKey ? 'CmdOrCtrl' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
  }

  protected async chooseImage(): Promise<void> {
    const selected = this.firstSelected()?.item._id;

    const path = await this.dialogs.showOpenDialog('Imagen del botón', [
      { name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
    ]);

    if (path && this.firstSelected()?.item._id === selected && this.draft)
      this.draft.imagePath = path;
  }

  protected saveAppearance(): void {
    if (this.draft && this.firstSelected())
      void this.act(() => this.pad.saveAppearance(this.firstSelected()!.item._id, this.draft!));
  }
}
