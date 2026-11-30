import { DestroyRef, Injectable, effect, inject, untracked } from '@angular/core';
import { createCodingEvent } from '../../factories/coding/coding-event.factory';
import { DatabaseType } from '../../models/database/database-type.model';
import { LiveCaptureService } from '../capture/live-capture.service';
import { CodingElementsService, type CodingItem } from '../coding/coding-elements.service';
import type { CodingCodeDocument, CodingEventDocument } from '../database/coding-databases';
import { generateObjectId } from '../../utils/object-id.utils';
import { CommunicationService, type RoomEvent } from './communication.service';

/** Cada cuánto se manda la duración de la captura (y se revisa si algo cambió sin aviso). */
const TickMs = 1000;
/** Lo más que se acepta de un celular en un solo mensaje. */
const MaxRemoteChanges = 500;
/** Ids de transacción recordados para descartar repetidos. */
const RememberedTransactions = 200;
const MaxNotesLength = 2000;
/// Elementos por mensaje: la sala rechaza más de 8 MB y un partido largo puede tener miles de
/// eventos, así que el envío inicial y los cambios grandes van en lotes.
export const StreamBatchSize = 500;
/// Mensajes `update-data` por segundo que se aceptan de un mismo celular.
export const MaxRemoteMessagesPerSecond = 20;
/// Cuánto adelante puede venir la fecha de un cambio del celular (relojes algo desfasados).
const MaxClockSkewMs = 5 * 60_000;
/// Cuánto puede pasarse un evento del celular del final actual de la captura.
const MaxTimeAheadMs = 60_000;

/** Cambio de un elemento: el documento nuevo, o `null` si se quitó. */
export interface StreamChange {
  dbType: DatabaseType;
  id: string;
  document: CodingItem | null;
}

/** Lo que se transmite de una secuencia (como la referencia): solo los códigos marcados
 * «Compartir con el celular» y lo que cuelga de ellos. */
export interface StreamableData {
  codes: CodingItem[];
  events: CodingItem[];
  tagGroups: CodingItem[];
  tags: CodingItem[];
  imports: CodingItem[];
}

export function isStreamableCode(code: Pick<CodingCodeDocument, 'options'>): boolean {
  return !!(code.options as Record<string, { checked?: boolean }> | undefined)?.['isStreamable']?.checked;
}

/** Filtra los datos de una secuencia como `getStreamable…` de la referencia. */
export function streamableData(all: { codes: CodingItem[]; events: CodingItem[]; tagGroups: CodingItem[]; tags: CodingItem[]; imports: CodingItem[] }): StreamableData {
  const codes = (all.codes as CodingCodeDocument[]).filter(isStreamableCode);
  const codeIds = new Set(codes.map((code) => code._id));
  const groupIds = new Set(codes.flatMap((code) => code.tagGroupIds ?? []));
  const importIds = new Set(codes.flatMap((code) => (code.importId ? [code.importId] : [])));
  return {
    codes,
    events: all.events.filter((event) => codeIds.has((event as CodingEventDocument).codeId)),
    tagGroups: all.tagGroups.filter((group) => groupIds.has(group._id)),
    tags: all.tags.filter((tag) => groupIds.has((tag as { groupId: string }).groupId)),
    imports: all.imports.filter((item) => importIds.has(item._id)),
  };
}

/** Diferencia entre lo que ya se mandó y lo actual (por referencia: la base reemplaza el objeto
 * de un elemento cada vez que cambia). */
export function diffStreamable(previous: ReadonlyMap<string, CodingItem>, current: ReadonlyMap<string, CodingItem>): StreamChange[] {
  const changes: StreamChange[] = [];
  for (const [id, document] of current) {
    if (previous.get(id) !== document) changes.push({ dbType: document.type, id, document });
  }
  for (const [id, document] of previous) {
    if (!current.has(id)) changes.push({ dbType: document.type, id, document: null });
  }
  return changes;
}

function byId(data: StreamableData): Map<string, CodingItem> {
  return new Map([...data.codes, ...data.events, ...data.tagGroups, ...data.tags, ...data.imports].map((item) => [item._id, item]));
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

interface Stream {
  workspaceId: string;
  timelineId: string;
  sent: Map<string, CodingItem>;
  /** Un envío falló: en el próximo segundo se manda todo de nuevo a todos. */
  resync: boolean;
}

/** Parte una lista en lotes. */
function batches<T>(items: readonly T[], size = StreamBatchSize): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

/**
 * Codificación en vivo con los celulares, como el canal `streaming` de la referencia, en los dos
 * sentidos: mientras hay una captura y la sala está abierta, el celular recibe los códigos
 * transmitibles, sus eventos y etiquetas (todo al entrar y después solo lo que cambia) y la
 * duración; lo que codifica el celular vuelve a la PC.
 *
 * Desde el celular solo se aceptan eventos de códigos transmitibles de la secuencia en captura;
 * si dos lados tocan el mismo evento gana el más nuevo (`dateUpdate`). Lo que llega de afuera no
 * entra en Deshacer y no se le devuelve como eco a quien lo mandó.
 */
@Injectable({ providedIn: 'root' })
export class CodingStreamService {
  private readonly _communication = inject(CommunicationService);
  private readonly _live = inject(LiveCaptureService);
  private readonly _elements = inject(CodingElementsService);
  private _stream: Stream | null = null;
  private _flushQueued = false;
  /** Celular que originó los cambios pendientes de mandar (`undefined`: ninguno todavía). */
  private _pendingOrigin: string | null | undefined = undefined;
  private readonly _transactions: string[] = [];
  /** Mensajes recientes de cada celular (para el límite por segundo). */
  private readonly _remoteRate = new Map<string, number[]>();
  private _tick: ReturnType<typeof setInterval> | null = null;

  constructor() {
    effect(() => {
      const room = this._communication.room();
      const timelineId = this._live.timelineId();
      const capturing = this._live.isCapturing();
      untracked(() => {
        const workspaceId = this._live.captureWorkspaceId();
        if (room && timelineId && workspaceId && capturing) this._start(workspaceId, timelineId);
        else this._stop();
      });
    });
    const changes = this._elements.changes$.subscribe(({ workspaceId, origin }) => {
      if (this._stream?.workspaceId === workspaceId) this._queue(origin);
    });
    const events = this._communication.events$.subscribe((event) => this._onRoomEvent(event));
    inject(DestroyRef).onDestroy(() => {
      changes.unsubscribe();
      events.unsubscribe();
      this._stop();
    });
  }

  /** La secuencia que se está transmitiendo, si hay. */
  streamingTimelineId(): string | null {
    return this._stream?.timelineId ?? null;
  }

  private _read(stream: Pick<Stream, 'workspaceId' | 'timelineId'>): StreamableData {
    const items = <K extends Parameters<CodingElementsService['items']>[2]>(kind: K) => this._elements.items(stream.workspaceId, stream.timelineId, kind) as CodingItem[];
    return streamableData({
      codes: items(DatabaseType.CodingCode),
      events: items(DatabaseType.CodingEvent),
      tagGroups: items(DatabaseType.CodingTagGroup),
      tags: items(DatabaseType.CodingTag),
      imports: items(DatabaseType.CodingImport),
    });
  }

  private _start(workspaceId: string, timelineId: string): void {
    if (this._stream?.timelineId === timelineId && this._stream.workspaceId === workspaceId) return;
    this._stop();
    this._stream = { workspaceId, timelineId, sent: new Map(), resync: false };
    this._sendSnapshot();
    this._tick = setInterval(() => this._onTick(), TickMs);
  }

  private _stop(): void {
    if (this._tick) clearInterval(this._tick);
    this._tick = null;
    // Lo último que cambió (también fuera del guardado de codificación) sale antes de cerrar.
    this._flush(null);
    const stream = this._stream;
    this._stream = null;
    this._pendingOrigin = undefined;
    // Como la referencia: al terminar, el celular deja de mostrar la secuencia en vivo.
    if (stream) void this._communication.send({ type: 'stop-data-streaming', timelineId: stream.timelineId }).catch(() => undefined);
  }

  /** Todo lo transmitible, a todos o a un celular que acaba de entrar. */
  private _sendSnapshot(to?: string): void {
    const stream = this._stream;
    if (!stream) return;
    const data = this._read(stream);
    const timeline = this._elements.workspace(stream.workspaceId).getById(DatabaseType.Timeline, stream.timelineId) as { name?: string; fps?: number; width?: number; height?: number } | null;
    if (!to) {
      stream.sent = byId(data);
      stream.resync = false;
    }
    // Los eventos pueden ser miles: el primero lleva todo lo demás y un lote de eventos; el resto
    // sigue como cambios, en lotes, al mismo destino.
    const [first = [], ...rest] = batches(data.events);
    const target = to ? { to } : {};
    const failed = () => { if (this._stream === stream) stream.resync = true; };
    void this._communication.send({
      type: 'start-data-streaming',
      timelineId: stream.timelineId,
      timeline: { name: timeline?.name ?? '', fps: timeline?.fps ?? 0, width: timeline?.width ?? 0, height: timeline?.height ?? 0, duration: this._live.elapsed() },
      data: { ...data, events: first },
    }, target).catch(failed);
    for (const events of rest) {
      const changes: StreamChange[] = events.map((event) => ({ dbType: event.type, id: event._id, document: event }));
      void this._communication.send({ type: 'update-data', timelineId: stream.timelineId, transactionId: `pc|${generateObjectId()}`, changes }, target).catch(failed);
    }
  }

  /** Junta los cambios de una misma vuelta en un solo `update-data`. */
  private _queue(origin: string | null): void {
    this._pendingOrigin = this._pendingOrigin === undefined || this._pendingOrigin === origin ? origin : null;
    if (this._flushQueued) return;
    this._flushQueued = true;
    queueMicrotask(() => {
      this._flushQueued = false;
      const origin = this._pendingOrigin ?? null;
      this._pendingOrigin = undefined;
      this._flush(origin);
    });
  }

  private _flush(origin: string | null): void {
    const stream = this._stream;
    if (!stream) return;
    const current = byId(this._read(stream));
    const changes = diffStreamable(stream.sent, current);
    stream.sent = current;
    if (!changes.length) return;
    // Si un lote no sale (sala ocupada, mensaje rechazado), lo que el celular tiene ya no
    // coincide con `sent`: en el próximo segundo se manda todo de nuevo.
    const failed = () => { if (this._stream === stream) stream.resync = true; };
    for (const batch of batches(changes)) {
      void this._communication.send(
        { type: 'update-data', timelineId: stream.timelineId, transactionId: `pc|${generateObjectId()}`, changes: batch },
        origin ? { except: origin } : {},
      ).catch(failed);
    }
  }

  private _onTick(): void {
    const stream = this._stream;
    if (!stream) return;
    if (stream.resync) this._sendSnapshot();
    // Por si algo cambió sin pasar por el guardado de codificación (p. ej. el organizador).
    else this._flush(null);
    void this._communication.send({ type: 'update-timeline', timelineId: stream.timelineId, duration: this._live.elapsed() }).catch(() => undefined);
  }

  private _onRoomEvent(event: RoomEvent): void {
    if (!this._stream) return;
    if (event.kind === 'device' && (event.state === 'connected' || event.state === 'reconnected')) this._sendSnapshot(event.deviceId);
    if (event.kind === 'message' && event.message.type === 'update-data' && this._allowRemote(event.deviceId)) this.applyRemote(event.deviceId, event.message);
    if (event.kind === 'device' && event.state === 'lost') this._remoteRate.delete(event.deviceId);
  }

  /** Un celular emparejado no puede inundar la PC: a lo sumo N mensajes por segundo. */
  private _allowRemote(deviceId: string, now = Date.now()): boolean {
    const recent = (this._remoteRate.get(deviceId) ?? []).filter((at) => now - at < 1000);
    if (recent.length >= MaxRemoteMessagesPerSecond) {
      this._remoteRate.set(deviceId, recent);
      return false;
    }
    recent.push(now);
    this._remoteRate.set(deviceId, recent);
    return true;
  }

  /**
   * Aplica los cambios que mandó un celular. Devuelve cuántos elementos cambiaron. Solo eventos
   * de códigos transmitibles de la secuencia en captura; lo demás se ignora.
   */
  applyRemote(deviceId: string, message: Record<string, unknown>): number {
    const stream = this._stream;
    if (!stream || message['timelineId'] !== stream.timelineId || !Array.isArray(message['changes'])) return 0;
    const transaction = typeof message['transactionId'] === 'string' ? message['transactionId'].slice(0, 100) : '';
    if (transaction) {
      if (this._transactions.includes(transaction)) return 0;
      this._transactions.push(transaction);
      if (this._transactions.length > RememberedTransactions) this._transactions.shift();
    }
    const changes = (message['changes'] as unknown[]).slice(0, MaxRemoteChanges);
    const db = this._elements.workspace(stream.workspaceId);
    const data = this._read(stream);
    const codes = new Map((data.codes as CodingCodeDocument[]).map((code) => [code._id, code]));
    // Solo etiquetas de los grupos que se transmiten (las únicas que el celular conoce).
    const tagIds = new Set(data.tags.map((tag) => tag._id));
    const now = Date.now();
    const latestEnd = this._live.elapsed() + MaxTimeAheadMs;
    const upserts: CodingItem[] = [];
    const removed: CodingItem[] = [];
    for (const raw of changes) {
      if (!raw || typeof raw !== 'object') continue;
      const change = raw as { dbType?: unknown; id?: unknown; document?: unknown };
      const id = change.id;
      if (change.dbType !== DatabaseType.CodingEvent || typeof id !== 'string' || id.length > 100 || !/^[A-Za-z0-9_-]{1,64}$/.test(id.slice(DatabaseType.CodingEvent.length + 1)) || !id.startsWith(`${DatabaseType.CodingEvent}|`)) continue;
      const existing = db.getById(DatabaseType.CodingEvent, id) as CodingEventDocument | null;
      if (existing && existing.timelineId !== stream.timelineId) continue;
      if (change.document === null) {
        // Un borrado también respeta «gana el más nuevo»: lleva la fecha en que se borró en el
        // celular y no se aplica si la PC editó el evento después (o si no trae fecha).
        const deletedAt = (change as { dateUpdate?: unknown }).dateUpdate;
        if (!finite(deletedAt) || deletedAt <= 0 || deletedAt > now + MaxClockSkewMs) continue;
        if (existing && codes.has(existing.codeId) && (existing.dateUpdate ?? 0) <= deletedAt) removed.push(existing);
        continue;
      }
      const incoming = change.document as Partial<CodingEventDocument> | undefined;
      if (!incoming || typeof incoming !== 'object' || incoming._id !== id) continue;
      const code = typeof incoming.codeId === 'string' ? codes.get(incoming.codeId) : undefined;
      if (!code || (existing && !codes.has(existing.codeId))) continue;
      const { startTime, endTime } = incoming;
      // Dentro de la captura (con algo de margen porque el celular va un poco atrasado).
      if (!finite(startTime) || !finite(endTime) || startTime < 0 || endTime < startTime || endTime > latestEnd) continue;
      // Gana el cambio más nuevo: sin fecha válida, o con una del futuro, no se acepta (si no,
      // siempre ganaría y pisaría lo editado en la PC).
      const updated = incoming.dateUpdate;
      if (!finite(updated) || updated <= 0 || updated > now + MaxClockSkewMs) continue;
      if (existing && (existing.dateUpdate ?? 0) > updated) continue;
      const notes = (incoming.options as { notes?: { text?: unknown } } | undefined)?.notes?.text;
      const baseNotes = (existing?.options?.['notes'] ?? {}) as Record<string, unknown>;
      const base = existing ?? createCodingEvent(null, stream.timelineId, code, endTime, id.slice(DatabaseType.CodingEvent.length + 1));
      upserts.push({
        ...base,
        codeId: code._id,
        timelineId: stream.timelineId,
        workspaceId: stream.workspaceId,
        startTime,
        endTime,
        eventTime: finite(incoming.eventTime) && incoming.eventTime >= startTime && incoming.eventTime <= endTime ? incoming.eventTime : (startTime + endTime) / 2,
        tagIds: Array.isArray(incoming.tagIds) ? [...new Set(incoming.tagIds.filter((tag): tag is string => typeof tag === 'string' && tagIds.has(tag)))] : base.tagIds,
        // Se conservan las demás claves de las notas; solo cambia el texto.
        options: { ...base.options, notes: { ...baseNotes, text: typeof notes === 'string' ? notes.slice(0, MaxNotesLength) : (base.options?.['notes']?.text ?? '') } },
        dateCreation: existing?.dateCreation ?? (finite(incoming.dateCreation) ? incoming.dateCreation : updated),
        dateUpdate: updated,
      } as CodingEventDocument);
    }
    if (!upserts.length && !removed.length) return 0;
    // Sin Deshacer (como la referencia) y con el celular como origen, para no devolverle el eco.
    this._elements.save(stream.workspaceId, upserts, removed, null, deviceId);
    return upserts.length + removed.length;
  }
}
