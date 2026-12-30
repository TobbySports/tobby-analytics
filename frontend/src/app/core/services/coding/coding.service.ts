import type { TimelineDocument } from '../database/timeline-database';
import { Injectable, computed, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { writeInOrder } from '../../utils/ordered-writes';
import { filterEvents, type SearchExpression } from '../../../features/coding-search/utils/event-matcher.utils';
import { createCodingCode } from '../../factories/coding/coding-code.factory';
import { createCodingEvent } from '../../factories/coding/coding-event.factory';
import type { CodingTimelineRef } from '../../factories/coding/coding-factory.utils';
import { createCodingTag } from '../../factories/coding/coding-tag.factory';
import { createCodingLink, createCodingStatic } from '../../factories/coding/coding-simple.factory';
import { CodingLinkType } from '../../models/rendering/coding-pad-link-options.model';
import { TextMatchMode } from '../../models/coding/search-query.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { CodingTagInsertionMode } from '../../models/database/coding-tag.model';
import type { CodingCodeDocument } from '../database/coding-databases';
import { OrganizerService, type Cutout } from '../organizer/organizer.service';
import { getUndoRedoId } from '../../utils/undo-redo.utils';
import { ContainerActionType } from './models/container-action.model';
import { CodingElementsService } from './coding-elements.service';
import { importCodingFile } from './coding-import';
import { applyCodingTemplate, buildCodingCsv, buildCodingTemplate, buildCodingXml, parseCodingTemplate, type CodingExportData } from './coding-export';
import { CodingImportActionType } from './models/import-action.model';
import { buildMergedCodeName, mergeEventsAcrossCodes, type MergeSequenceMode, type MergeSequenceStopConditions } from './utils/coding-merge-sequences.utils';
import { CommunicationService } from '../communication/communication.service';
import { NotificationsCenterService, type NotificationKey } from '../notifications-center.service';
import { DuplicateCodingImportError } from './coding-import';
import type { CodingTagDocument } from '../database/coding-databases';
import { createCodingTagGroup } from '../../factories/coding/coding-simple.factory';

/**
 * Quita esos elementos (códigos, etiquetas, vínculos, textos) de la secuencia `timelineId`.
 * Un elemento compartido con otras secuencias (por una plantilla o una importación con fusión
 * global) solo pierde este id y sigue en las demás; si no, se borra. Antes se borraba del todo y
 * las otras secuencias quedaban con eventos de un código inexistente.
 */
export function detachFromTimeline<T extends { timelineIds: string[] }>(items: readonly T[], timelineId: string): { updated: T[]; removed: T[] } {
  const updated: T[] = [];
  const removed: T[] = [];
  for (const item of items) {
    const remaining = item.timelineIds.filter((id) => id !== timelineId);
    if (remaining.length) updated.push({ ...item, timelineIds: remaining });
    else removed.push(item);
  }
  return { updated, removed };
}

/** Lo que hace falta de un evento para navegar entre ellos. */
type CodingEventDocumentLike = { _id: string; startTime: number; endTime: number };

@Injectable({ providedIn: 'root' })
export class CodingService {
  private readonly elements = inject(CodingElementsService);
  private readonly organizer = inject(OrganizerService);
  private readonly communication = inject(CommunicationService);
  private readonly notifications = inject(NotificationsCenterService);
  private readonly target = signal<CodingTimelineRef | null>(null);
  readonly timeline = this.target.asReadonly();
  readonly filter = signal<SearchExpression | null>(null);
  private readonly pendingTags = signal<ReadonlySet<string>>(new Set());
  readonly pendingTagIds = this.pendingTags.asReadonly();
  private readonly recording = signal<{ codeId: string; start: number } | null>(null);
  readonly recordingEvent = this.recording.asReadonly();
  private lastEventId: string | null = null;

  private list<K extends DatabaseType.CodingCode | DatabaseType.CodingEvent | DatabaseType.CodingTag | DatabaseType.CodingTagGroup | DatabaseType.CodingLink | DatabaseType.CodingStatic | DatabaseType.CodingImport>(kind: K) {
    const timeline = this.target();
    return timeline ? this.elements.items(timeline.workspaceId, timeline._id, kind) : [];
  }

  readonly codes = computed(() => this.list(DatabaseType.CodingCode).sort((a, b) => a.order - b.order));
  readonly codeNames = computed(() => new Map(this.codes().map(code => [code._id, code.name])));
  readonly tags = computed(() => this.list(DatabaseType.CodingTag));
  readonly tagGroups = computed(() => this.list(DatabaseType.CodingTagGroup));
  /** Archivos importados (XML/CSV) de los que vienen eventos: sirven para filtrar. */
  readonly imports = computed(() => this.list(DatabaseType.CodingImport));
  readonly captions = computed(() => this.list(DatabaseType.CodingStatic));
  readonly links = computed(() => this.list(DatabaseType.CodingLink));
  readonly events = computed(() => this.list(DatabaseType.CodingEvent).sort((a, b) => a.startTime - b.startTime));
  readonly visibleEvents = computed(() => {
    const filter = this.filter();
    if (!filter) return this.events();
    return filterEvents(this.events(), filter, {
      codesById: new Map(this.codes().map(item => [item._id, item])),
      tagsById: new Map(this.tags().map(item => [item._id, item])),
      tagGroupsById: new Map(this.list(DatabaseType.CodingTagGroup).map(item => [item._id, item])),
      noteIndex: null, elementNameCompareMode: TextMatchMode.Contains,
    });
  });

  selectTimeline(timeline: CodingTimelineRef | null): void {
    this.playedEvent.set(null);
    this.pendingTags.set(new Set());
    this.lastEventId = null;
    this.recording.set(null);
    this.selectedEvents.set([]);
    this.selectedCodes.set([]);
    this.filter.set(null);
    this.target.set(timeline);
  }

  private active(): CodingTimelineRef {
    const timeline = this.target();
    if (!timeline || !this.elements.workspace(timeline.workspaceId).getById(DatabaseType.Timeline, timeline._id)) throw new Error('Selecciona un timeline abierto');
    return timeline;
  }

  /** Número original para un código nuevo: el siguiente libre (así «#n» no se repite tras borrar o duplicar). */
  private nextOriginalOrder(): number {
    return this.codes().reduce((max, code) => Math.max(max, code.originalOrder ?? code.order), -1) + 1;
  }

  addCode(name: string): void {
    const timeline = this.active();
    if (!name.trim()) throw new Error('Escribe el nombre del codigo');
    const code = createCodingCode({ name: name.trim(), order: this.codes().length, originalOrder: this.nextOriginalOrder() }, timeline);
    this.elements.save(timeline.workspaceId, [code]);
  }

  addTag(name: string, mode = CodingTagInsertionMode.BeforeCode): void {
    const timeline = this.active();
    if (!name.trim()) throw new Error('Escribe el nombre de la etiqueta');
    this.elements.save(timeline.workspaceId, [createCodingTag({ name: name.trim(), options: { insertionType: { selected: mode } } }, timeline)]);
  }

  addCaption(text: string): void {
    const ref = this.active();
    if (!text.trim()) throw new Error('Escribe el texto del panel');
    this.elements.save(ref.workspaceId, [createCodingStatic({ name: text.trim() }, ref)]);
  }

  moveCode(id: string, offset: -1 | 1): void {
    const ref = this.active();
    const ordered = [...this.codes()];
    const index = ordered.findIndex(code => code._id === id);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= ordered.length) return;
    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    this.elements.save(ref.workspaceId, ordered.flatMap((code, order) => code.order === order ? [] : [{ ...code, order }]));
  }

  linkTag(codeId: string, tagId: string, include: boolean): void {
    const ref = this.active();
    const code = this.codes().find(c => c._id === codeId);
    const tag = this.tags().find(t => t._id === tagId);
    if (!code || !tag) throw new Error('Selecciona un codigo y una etiqueta del panel');
    const existing = this.links().find(link => link.options?.['sourceId']?.selected === codeId && link.options?.['destinationId']?.selected === tagId);
    const type = { selected: include ? CodingLinkType.Activation : CodingLinkType.Deactivation };
    const name = `${code.name} → ${tag.name}`;
    const link = existing ? { ...existing, name, options: { ...existing.options, type } } :
      createCodingLink({ name, options: { sourceId: { selected: codeId }, destinationId: { selected: tagId }, type } }, ref);
    this.elements.save(ref.workspaceId, [link]);
  }

  removePadItem(id: string): void {
    const ref = this.active();
    const item = [...this.links(), ...this.captions()].find(i => i._id === id);
    if (!item) return;
    const remaining = item.timelineIds.filter(t => t !== ref._id);
    if (remaining.length) this.elements.save(ref.workspaceId, [{ ...item, timelineIds: remaining }]);
    else this.elements.save(ref.workspaceId, [], [item]);
  }

  /** Borra esos eventos de la secuencia (un paso de deshacer). */
  removeEvents(ids: readonly string[]): number {
    const ref = this.active();
    const wanted = new Set(ids);
    const removed = this.events().filter((event) => wanted.has(event._id));
    if (removed.length) this.elements.save(ref.workspaceId, [], removed);
    this.selectedEvents.update((current) => current.filter((id) => !wanted.has(id)));
    if (this.lastEventId && wanted.has(this.lastEventId)) this.lastEventId = null;
    return removed.length;
  }

  /** Cambia el color propio de un evento. */
  setEventColor(id: string, color: string): void {
    const ref = this.active();
    const event = this.events().find(item => item._id === id);
    if (!event || event.options.color?.color === color) return;
    this.elements.save(ref.workspaceId, [{ ...event, options: { ...event.options, color: { ...event.options.color, color } } }]);
  }

  /** Reemplaza las etiquetas de un evento (como «Ajustes de Evento» de la referencia). */
  setEventTags(id: string, tagIds: string[]): void {
    const ref = this.active();
    const event = this.events().find(item => item._id === id);
    if (!event) return;
    const next = [...new Set(tagIds)];
    if (event.tagIds.length === next.length && event.tagIds.every((t, i) => t === next[i])) return;
    this.elements.save(ref.workspaceId, [{ ...event, tagIds: next }]);
  }

  /** Renombra una etiqueta (como «Ajustes de Etiqueta» de la referencia). */
  renameTag(id: string, name: string): void {
    const ref = this.active();
    const tag = this.tags().find(item => item._id === id);
    const text = name.trim();
    if (!tag || !text || tag.name === text) return;
    this.elements.save(ref.workspaceId, [{ ...tag, name: text, options: { ...(tag.options as Record<string, unknown>), name: { ...(tag.options as Record<string, any>)['name'], text } } }]);
  }

  /** Cambia opciones de una etiqueta (tipo de inserción, atajo, color…). */
  updateTagOptions(id: string, patch: Record<string, unknown>): void {
    const ref = this.active();
    const tag = this.tags().find(item => item._id === id);
    if (!tag || !Object.keys(patch).length) return;
    const options = { ...(tag.options as Record<string, unknown>), ...patch } as CodingTagDocument['options'];
    this.elements.save(ref.workspaceId, [{ ...tag, options }]);
  }

  /** Mueve una etiqueta a un grupo ('' = sin grupo). */
  setTagGroup(id: string, groupId: string): void {
    const ref = this.active();
    const tag = this.tags().find(item => item._id === id);
    if (!tag || tag.groupId === groupId) return;
    this.elements.save(ref.workspaceId, [{ ...tag, groupId }]);
  }

  /** Crea un grupo de etiquetas nuevo y devuelve su id. */
  addTagGroup(name: string): string {
    const timeline = this.active();
    const group = createCodingTagGroup({ name: name.trim() || 'Grupo', order: this.tagGroups().length }, timeline);
    this.elements.save(timeline.workspaceId, [group]);
    return group._id;
  }

  /** Renombra un grupo de etiquetas. */
  renameTagGroup(id: string, name: string): void {
    const ref = this.active();
    const group = this.tagGroups().find(item => item._id === id);
    const text = name.trim();
    if (!group || !text || group.name === text) return;
    this.elements.save(ref.workspaceId, [{ ...group, name: text }]);
  }

  /** Reemplaza los grupos de etiquetas asociados a un código («Etiquetas de secuencia»). */
  setCodeTagGroups(id: string, tagGroupIds: string[]): void {
    const ref = this.active();
    const code = this.codes().find(item => item._id === id);
    if (!code) return;
    const next = [...new Set(tagGroupIds)];
    this.elements.save(ref.workspaceId, [{ ...code, tagGroupIds: next }]);
  }

  /** Cambia las notas de un evento. */
  setEventNotes(id: string, text: string): void {
    const ref = this.active();
    const event = this.events().find((item) => item._id === id);
    if (!event || (event.options.notes?.text ?? '') === text) return;
    this.elements.save(ref.workspaceId, [{ ...event, options: { ...event.options, notes: { ...event.options.notes, text } } }]);
  }

  /** Ajusta el intervalo de un evento y lo guarda como un paso de deshacer. */
  setEventInterval(id: string, startTime: number, endTime: number, stepId: string | null = null): void {
    const ref = this.active();
    const event = this.events().find((item) => item._id === id);
    if (!event) throw new Error('El evento ya no existe');
    if (!Number.isInteger(startTime) || !Number.isInteger(endTime) || startTime < 0 || endTime <= startTime) {
      throw new Error('El intervalo del evento no es válido');
    }
    if (event.startTime === startTime && event.endTime === endTime) return;
    this.elements.save(ref.workspaceId, [{ ...event, startTime, endTime, eventTime: (startTime + endTime) / 2 }], [], stepId ?? undefined);
  }

  pressTag(id: string): void {
    const timeline = this.active();
    const tag = this.tags().find(item => item._id === id);
    if (!tag) throw new Error('Etiqueta desconocida');
    const mode = tag.options?.['insertionType']?.selected;
    if (mode !== CodingTagInsertionMode.AfterCode) this.pendingTags.update(ids => new Set([...ids, id]));
    if (mode !== CodingTagInsertionMode.BeforeCode) {
      const event = this.events().find(item => item._id === this.lastEventId);
      if (event && !event.tagIds.includes(id)) this.elements.save(timeline.workspaceId, [{ ...event, tagIds: [...event.tagIds, id] }]);
    }
  }

  /** Quita una etiqueta de las que llevará el próximo evento. */
  releaseTag(id: string): void {
    this.pendingTags.update(ids => new Set([...ids].filter(other => other !== id)));
  }

  /** Descarta el intervalo abierto sin crear el evento. */
  cancelRecording(): void {
    this.recording.set(null);
  }

  private codeAt(id: string, time: number) {
    if (!Number.isFinite(time) || time < 0) throw new Error('Tiempo invalido');
    const code = this.codes().find(item => item._id === id);
    if (!code) throw new Error('Codigo desconocido');
    return code;
  }

  record(codeId: string, time: number, start?: number): void {
    const timeline = this.active();
    const code = this.codeAt(codeId, time);
    if (start !== undefined && (!Number.isFinite(start) || start < 0 || start > time)) throw new Error('Intervalo invalido');
    const available = new Set(this.tags().map(tag => tag._id));
    const tagIds = new Set([...this.pendingTags()].filter(tag => available.has(tag)));
    for (const link of this.links()) {
      const options = link.options;
      if (options?.['sourceId']?.selected !== codeId) continue;
      const tag = options?.['destinationId']?.selected;
      if (!available.has(tag)) continue;
      if (options?.['type']?.selected === CodingLinkType.Activation) tagIds.add(tag);
      if (options?.['type']?.selected === CodingLinkType.Deactivation) tagIds.delete(tag);
    }
    const event = createCodingEvent({ ...(start === undefined ? {} : { startTime: start, endTime: time }), tagIds: [...tagIds] }, timeline._id, code, time);
    this.elements.save(timeline.workspaceId, [event]);
    this.communication.publish({
      type: 'coding-event', timelineId: timeline._id, codeId: code._id, codeName: code.name,
      startTime: event.startTime, endTime: event.endTime,
    });
    this.lastEventId = event._id;
    this.pendingTags.set(new Set());
  }

  startRecording(codeId: string, time: number): void {
    this.active();
    this.codeAt(codeId, time);
    if (this.recording()) throw new Error('Ya hay un intervalo en curso');
    this.recording.set({ codeId, start: time });
  }

  finishRecording(time: number): void {
    const pending = this.recording();
    if (!pending) return;
    this.record(pending.codeId, time, pending.start);
    this.recording.set(null);
  }

  /**
   * Une en secuencias los eventos de esos códigos (en el orden de la línea de
   * tiempo) y las guarda en un código nuevo, justo debajo del último de ellos
   * (como la referencia). Devuelve cuántos eventos creó.
   */
  async mergeSequences(codeIds: string[], mode: MergeSequenceMode, stop: MergeSequenceStopConditions): Promise<number> {
    const timeline = this.active();
    const selected = [...new Set(codeIds)].map(id => this.codeAt(id, 0)).sort((a, b) => a.order - b.order);
    const events = this.events();
    const sequences = await mergeEventsAcrossCodes(events, selected.map(code => code._id), mode, stop);
    if (this.target() !== timeline || this.events() !== events) throw new Error('La secuencia cambio durante la union');
    this.active();
    if (!sequences.length) return 0;
    const tagGroupIds = [...new Set(selected.flatMap(code => code.tagGroupIds ?? []))];
    const code = createCodingCode({ name: buildMergedCodeName(selected.map(code => code.name)), order: 0, originalOrder: this.nextOriginalOrder(), tagGroupIds }, timeline);
    const ordered = [...this.codes()];
    ordered.splice(ordered.indexOf(selected[selected.length - 1]) + 1, 0, code);
    const eventColor = (code.options as Record<string, any>)['eventColor']?.color;
    const merged = sequences.map(sequence => {
      const event = createCodingEvent({ startTime: sequence.startTime, endTime: sequence.endTime, tagIds: sequence.tagIds }, timeline._id, code);
      event.options.notes.text = sequence.notes;
      if (eventColor) event.options.color = { color: eventColor };
      return event;
    });
    const reordered = ordered.flatMap((item, order) => (item === code ? [{ ...code, order }] : item.order === order ? [] : [{ ...item, order }]));
    this.elements.save(timeline.workspaceId, [...reordered, ...merged]);
    this.selectCodes([code._id]);
    return merged.length;
  }

  /** «Fusionar desde eventos» de la referencia: los códigos de los eventos elegidos (al menos dos distintos). */
  mergeSequencesFromEvents(eventIds: readonly string[], mode: MergeSequenceMode, stop: MergeSequenceStopConditions): Promise<number> {
    const wanted = new Set(eventIds);
    const codeIds = [...new Set(this.events().filter(event => wanted.has(event._id)).map(event => event.codeId))];
    if (codeIds.length < 2) throw new Error('Elige eventos de al menos dos códigos');
    return this.mergeSequences(codeIds, mode, stop);
  }

  /**
   * «Fusionar eventos superpuestos» de la referencia: dentro de cada código, los
   * eventos que se pisan quedan en uno solo (el primero, alargado, con todas las
   * etiquetas y notas). Un paso de deshacer. Devuelve cuántos eventos quitó.
   */
  mergeOverlappingEvents(): number {
    const ref = this.active();
    const byCode = new Map<string, ReturnType<CodingService['events']>[number][]>();
    for (const event of this.events()) {
      const list = byCode.get(event.codeId);
      if (list) list.push(event); else byCode.set(event.codeId, [event]);
    }
    const updated: ReturnType<CodingService['events']>[number][] = [];
    const removed: ReturnType<CodingService['events']>[number][] = [];
    for (const list of byCode.values()) {
      list.sort((a, b) => a.startTime - b.startTime || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));
      let group: typeof list = [];
      let end = -Infinity;
      const flush = () => {
        if (group.length > 1) {
          const [first, ...rest] = group;
          const tagIds = [...new Set(group.flatMap(event => event.tagIds))];
          const notes = group.map(event => event.options.notes?.text ?? '').filter(Boolean);
          const endTime = Math.max(...group.map(event => event.endTime));
          updated.push({ ...first, endTime, tagIds, eventTime: first.eventTime > endTime ? (first.startTime + endTime) / 2 : first.eventTime,
            options: { ...first.options, notes: { ...first.options.notes, text: notes.length > 1 ? notes.join('\n') : (first.options.notes?.text ?? '') } } });
          removed.push(...rest);
        }
        group = [];
      };
      for (const event of list) {
        if (group.length && event.startTime < end) { group.push(event); end = Math.max(end, event.endTime); continue; }
        flush();
        group = [event];
        end = event.endTime;
      }
      flush();
    }
    if (!removed.length) return 0;
    this.elements.save(ref.workspaceId, updated, removed);
    const gone = new Set(removed.map(event => event._id));
    this.selectedEvents.update(current => current.filter(id => !gone.has(id)));
    return removed.length;
  }

  importFile(path: string, mode = CodingImportActionType.MergeLocal, allowDuplicates = false): Promise<number> {
    return this.reportFailure('importXmlError', path, () => importCodingFile(this.elements, this.active(), path, mode, allowDuplicates));
  }

  /** Como la referencia: si falla leer o escribir el archivo, además del error queda su aviso. */
  private async reportFailure<T>(key: NotificationKey, path: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      // Importar dos veces lo mismo no es un fallo: se pregunta qué hacer.
      if (!(error instanceof DuplicateCodingImportError)) this.notifications.notifyError(error, key, { value: path });
      throw error;
    }
  }

  // -- Exportar e importar (XML, CSV, plantillas) -----------------------------

  private exportData(): CodingExportData {
    this.active();
    return {
      events: [...this.events()].sort((a, b) => a.startTime - b.startTime),
      codes: this.codes(), tags: this.tags(), tagGroups: this.list(DatabaseType.CodingTagGroup),
    };
  }

  /** Eventos y códigos de la secuencia como XML de la referencia. Devuelve cuántos eventos escribió. */
  async exportXml(path: string): Promise<number> {
    const data = this.exportData();
    await this.reportFailure('exportXmlError', path, () => writeInOrder('write_text_file', { path, content: buildCodingXml(data) }));
    return data.events.length;
  }

  /** Resumen en CSV: eventos por código, etiqueta y grupo. Devuelve cuántos eventos cuenta. */
  async exportCsv(path: string): Promise<number> {
    const data = this.exportData();
    await this.reportFailure('exportCsvError', path, () => writeInOrder('write_text_file', { path, content: buildCodingCsv(data) }));
    return data.events.length;
  }

  /** Guarda los códigos, etiquetas y paneles (sin eventos) como plantilla. Devuelve cuántos códigos lleva. */
  async exportTemplate(path: string): Promise<number> {
    this.active();
    const codes = this.codes();
    const content = buildCodingTemplate({ codes, tagGroups: this.list(DatabaseType.CodingTagGroup), tags: this.tags(), statics: this.captions(), links: this.links() });
    await this.reportFailure('exportCodingTemplateError', path, () => writeInOrder('write_text_file', { path, content }));
    return codes.length;
  }

  /** Suma los elementos de una plantilla a esta secuencia (un paso de deshacer). Devuelve cuántos agregó. */
  async importTemplate(path: string): Promise<number> {
    const ref = this.active();
    const template = await this.reportFailure('importCodingTemplateError', path, async () => parseCodingTemplate(await invoke<string>('read_text_file', { path })));
    if (this.target() !== ref) throw new Error('La secuencia cambió mientras se leía la plantilla');
    const { items, added } = applyCodingTemplate(template, ref, {
      codes: this.codes(), tagGroups: this.list(DatabaseType.CodingTagGroup), tags: this.tags(), links: this.links(),
    });
    if (items.length) this.elements.save(ref.workspaceId, items);
    return added;
  }

  // -- Códigos y eventos desde la línea de tiempo (como la referencia) -------

  private readonly selectedCodes = signal<readonly string[]>([]);
  /** Códigos elegidos en la línea de tiempo (sobre ellos actúan renombrar, duplicar, mover y eliminar). */
  readonly selectedCodeIds = this.selectedCodes.asReadonly();

  selectCodes(ids: readonly string[]): void {
    const current = this.selectedCodes();
    if (ids.length !== current.length || ids.some((id, index) => id !== current[index])) this.selectedCodes.set([...ids]);
  }

  private readonly selectedTags = signal<readonly string[]>([]);
  /** Etiqueta elegida en el pad de codificación (edición): muestra sus ajustes en el inspector. */
  readonly selectedTagIds = this.selectedTags.asReadonly();

  selectTags(ids: readonly string[]): void {
    const current = this.selectedTags();
    if (ids.length !== current.length || ids.some((id, i) => id !== current[i])) this.selectedTags.set([...ids]);
  }

  /** Guarda el orden dado (los que cambian de lugar), en un paso de deshacer. */
  private saveCodeOrder(ordered: readonly CodingCodeDocument[], extra: readonly CodingCodeDocument[] = []): void {
    const ref = this.active();
    const extraIds = new Set(extra.map((code) => code._id));
    const changed = ordered.flatMap((code, order) => (code.order === order && !extraIds.has(code._id) ? [] : [{ ...code, order }]));
    this.elements.save(ref.workspaceId, changed);
  }

  /** Código nuevo en esa posición (`null`: al final). Devuelve su id. */
  addCodeAt(name: string, index: number | null = null): string {
    const timeline = this.active();
    if (!name.trim()) throw new Error('Escribe el nombre del codigo');
    const ordered = [...this.codes()];
    const position = index === null ? ordered.length : Math.max(0, Math.min(ordered.length, index));
    const code = createCodingCode({ name: name.trim(), order: position, originalOrder: this.nextOriginalOrder() }, timeline);
    ordered.splice(position, 0, code);
    this.saveCodeOrder(ordered, [code]);
    return code._id;
  }

  renameCode(id: string, name: string): void {
    const ref = this.active();
    const code = this.codes().find((item) => item._id === id);
    const text = name.trim();
    if (!code || !text || code.name === text) return;
    this.elements.save(ref.workspaceId, [{ ...code, name: text, options: { ...code.options, name: { ...(code.options as Record<string, any>)['name'], text } } }]);
  }

  /**
   * Cambia opciones de un código (color, atajo, tiempo antes/después, tipo de guardado…), como
   * los «Ajustes de Código» de la referencia. Solo toca las claves que se pasan.
   */
  updateCodeOptions(id: string, patch: Record<string, unknown>): void {
    const ref = this.active();
    const code = this.codes().find((item) => item._id === id);
    if (!code || !Object.keys(patch).length) return;
    const options = { ...(code.options as Record<string, unknown>), ...patch } as CodingCodeDocument['options'];
    this.elements.save(ref.workspaceId, [{ ...code, options }]);
  }

  /** Copia esos códigos (sin sus eventos), cada copia justo debajo del original. */
  duplicateCodes(ids: readonly string[] = this.selectedCodes()): string[] {
    const timeline = this.active();
    const wanted = new Set(ids);
    const ordered: CodingCodeDocument[] = [];
    const copies: CodingCodeDocument[] = [];
    let next = this.nextOriginalOrder();
    for (const code of this.codes()) {
      ordered.push(code);
      if (!wanted.has(code._id)) continue;
      const copy = createCodingCode({ name: `${code.name} copia`, order: 0, originalOrder: next++, options: structuredClone(code.options) as CodingCodeDocument['options'] }, timeline);
      (copy.options as Record<string, any>)['name'] = { ...(copy.options as Record<string, any>)['name'], text: copy.name };
      ordered.push(copy);
      copies.push(copy);
    }
    if (copies.length) this.saveCodeOrder(ordered, copies);
    return copies.map((copy) => copy._id);
  }

  /** Borra esos códigos con sus eventos y vínculos (un paso de deshacer). */
  removeCodes(ids: readonly string[] = this.selectedCodes()): number {
    const ref = this.active();
    const wanted = new Set(ids);
    const codes = this.codes().filter((code) => wanted.has(code._id));
    if (!codes.length) return 0;
    const events = this.events().filter((event) => wanted.has(event.codeId));
    // Los vínculos donde el código es origen o destino (también los «absolutos»): si no, quedan
    // vínculos huérfanos que apuntan a un código que ya no está.
    const links = this.links().filter((link) => wanted.has(link.options?.['sourceId']?.selected) || wanted.has(link.options?.['destinationId']?.selected));
    const remaining = this.codes().filter((code) => !wanted.has(code._id));
    const reordered = remaining.flatMap((code, order) => (code.order === order ? [] : [{ ...code, order }]));
    const detachedCodes = detachFromTimeline(codes, ref._id);
    const detachedLinks = detachFromTimeline(links, ref._id);
    this.elements.save(ref.workspaceId, [...reordered, ...detachedCodes.updated, ...detachedLinks.updated],
      [...detachedCodes.removed, ...events, ...detachedLinks.removed]);
    const removedEvents = new Set(events.map((event) => event._id));
    this.selectedCodes.update((current) => current.filter((id) => !wanted.has(id)));
    this.selectedEvents.update((current) => current.filter((id) => !removedEvents.has(id)));
    if (this.lastEventId && removedEvents.has(this.lastEventId)) this.lastEventId = null;
    return codes.length;
  }

  /** Deja los códigos en ese orden (los que falten quedan al final, como estaban). */
  reorderCodes(orderedIds: readonly string[]): void {
    const byId = new Map(this.codes().map((code) => [code._id, code]));
    const first = orderedIds.flatMap((id) => { const code = byId.get(id); byId.delete(id); return code ? [code] : []; });
    this.saveCodeOrder([...first, ...byId.values()]);
  }

  /** Ordena los códigos por nombre, número de eventos o color. */
  sortCodes(by: 'name' | 'events' | 'color', direction: 'asc' | 'desc'): void {
    const counts = new Map<string, number>();
    for (const event of this.events()) counts.set(event.codeId, (counts.get(event.codeId) ?? 0) + 1);
    const colorOf = (code: CodingCodeDocument) => String((code.options as Record<string, any>)['color']?.color ?? '');
    const sign = direction === 'asc' ? 1 : -1;
    const sorted = [...this.codes()].sort((a, b) => {
      const result = by === 'name' ? a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' })
        : by === 'events' ? (counts.get(a._id) ?? 0) - (counts.get(b._id) ?? 0)
        : colorOf(a).localeCompare(colorOf(b));
      return result * sign || a.order - b.order;
    });
    this.saveCodeOrder(sorted);
  }

  /** «Reasignar orden» de la referencia: el orden actual pasa a ser el original (y la numeración «#n»). */
  reassignCodeOrder(): void {
    const ref = this.active();
    const changed = this.codes().flatMap((code, order) => (code.order === order && code.originalOrder === order ? [] : [{ ...code, order, originalOrder: order }]));
    if (changed.length) this.elements.save(ref.workspaceId, changed);
  }

  /**
   * «Añadir evento» de la referencia: un evento de ese código en `time`, con su
   * tiempo antes/después. Un código sin tiempo después (de grabación) no queda
   * con duración cero: termina `postTime` después. Devuelve su id.
   */
  addEventAt(codeId: string, time: number): string {
    const ref = this.active();
    const code = this.codeAt(codeId, time);
    const options = (code.options ?? {}) as Record<string, any>;
    const fps = this.elements.workspace(ref.workspaceId).getById(DatabaseType.Timeline, ref._id)?.fps || 25;
    const frame = 1000 / fps;
    const payload = options['hasPostTime']?.checked ? null : { endTime: time + (Number(options['postTime']?.value) || 0) };
    const event = createCodingEvent(payload, ref._id, code, time);
    // Sin tiempo antes ni después quedaría de duración cero (no se podría editar): dura al menos un cuadro.
    if (event.endTime - event.startTime < frame) {
      event.endTime = event.startTime + frame;
      event.eventTime = (event.startTime + event.endTime) / 2;
    }
    this.elements.save(ref.workspaceId, [event]);
    return event._id;
  }

  /** Parte en dos, en `time`, los eventos elegidos que están ahí (un paso de deshacer). Devuelve los de la derecha. */
  splitEvents(ids: readonly string[], time: number): string[] {
    const ref = this.active();
    const at = Math.round(time);
    const wanted = new Set(ids);
    const codes = new Map(this.codes().map((code) => [code._id, code]));
    const crossed = this.events().filter((event) => wanted.has(event._id) && codes.has(event.codeId) && event.startTime < at && event.endTime > at);
    const left = crossed.map((event) => ({ ...event, endTime: at, eventTime: event.eventTime > at ? Math.floor((event.startTime + at) / 2) : event.eventTime }));
    const right = crossed.map((event) => createCodingEvent({ ...structuredClone(event), startTime: at, dateCreation: Date.now(), dateUpdate: Date.now() }, ref._id, codes.get(event.codeId)!, at));
    if (crossed.length) this.elements.save(ref.workspaceId, [...left, ...right]);
    return right.map((event) => event._id);
  }

  /** Vuelve al orden en que se crearon los códigos. */
  resetCodeOrder(): void {
    this.saveCodeOrder([...this.codes()].sort((a, b) => (a.originalOrder ?? a.order) - (b.originalOrder ?? b.order)));
  }

  /** Mueve esos códigos (juntos, en su orden) arriba, abajo, o antes/después de otro. */
  moveCodes(ids: readonly string[], where: 'top' | 'bottom' | { before: string } | { after: string }): void {
    const wanted = new Set(ids);
    const moving = this.codes().filter((code) => wanted.has(code._id));
    const rest = this.codes().filter((code) => !wanted.has(code._id));
    if (!moving.length) return;
    let index = where === 'top' ? 0 : rest.length;
    if (typeof where === 'object') {
      const target = 'before' in where ? where.before : where.after;
      const at = rest.findIndex((code) => code._id === target);
      if (at < 0) return;
      index = 'before' in where ? at : at + 1;
    }
    rest.splice(index, 0, ...moving);
    this.saveCodeOrder(rest);
  }

  /**
   * Cambia varios eventos a la vez (un paso de deshacer). Como la referencia:
   * - al mover (`move`) el momento del evento se desplaza con él;
   * - al ajustar un borde, el momento solo se toca si queda fuera del intervalo
   *   (pasa al punto medio).
   */
  private updateEventTimes(changes: readonly { id: string; startTime: number; endTime: number; codeId?: string }[], move = false, stepId: string | null = null): number {
    const ref = this.active();
    const byId = new Map(this.events().map((event) => [event._id, event]));
    const codes = new Set(this.codes().map((code) => code._id));
    const updated = changes.flatMap(({ id, startTime, endTime, codeId }) => {
      const event = byId.get(id);
      const start = Math.round(startTime);
      const end = Math.round(endTime);
      const newCode = codeId && codeId !== event?.codeId && codes.has(codeId) ? codeId : null;
      if (!event || start < 0 || end <= start || (event.startTime === start && event.endTime === end && !newCode)) return [];
      const shifted = event.eventTime + (start - event.startTime);
      const eventTime = move ? shifted : event.eventTime < start || event.eventTime > end ? Math.floor((start + end) * 0.5) : event.eventTime;
      return [{ ...event, startTime: start, endTime: end, eventTime, ...(newCode ? { codeId: newCode } : {}) }];
    });
    if (updated.length) this.elements.save(ref.workspaceId, updated, [], stepId ?? undefined);
    return updated.length;
  }

  /**
   * Eventos arrastrados en la línea de tiempo: nuevos tiempos y, si se soltaron
   * en la fila de otro código, ese código. Todo en un paso de deshacer. Al recortarlos, `move` es `false`.
   * Los cambios seguidos con el mismo `stepId` (una tecla repetida) se deshacen juntos.
   */
  moveEvents(changes: readonly { id: string; startTime: number; endTime: number; codeId?: string }[], move = true, stepId: string | null = null): number {
    return this.updateEventTimes(changes, move, stepId);
  }

  /**
   * Lleva los eventos elegidos al momento `time` sin cambiar la distancia entre
   * ellos: el de referencia (o el que empieza antes) queda empezando ahí.
   */
  syncEventsToTime(time: number, referenceId: string | null = null, ids: readonly string[] = this.selectedEvents()): number {
    const wanted = new Set(ids);
    const events = this.events().filter((event) => wanted.has(event._id));
    if (!events.length) return 0;
    const reference = events.find((event) => event._id === referenceId) ?? events[0];
    const offset = Math.round(time) - reference.startTime;
    if (!offset) return 0;
    // Ninguno puede quedar antes del inicio.
    const shift = Math.max(offset, -Math.min(...events.map((event) => event.startTime)));
    return this.updateEventTimes(events.map((event) => ({ id: event._id, startTime: event.startTime + shift, endTime: event.endTime + shift })), true);
  }

  /**
   * Pone el inicio y/o el fin de esos eventos en ese momento (`null`: no tocar).
   * Como la referencia, no los rechaza: si el inicio llega al fin, el fin pasa a
   * un cuadro después del inicio; si el fin llega al inicio, el inicio pasa a un
   * cuadro antes del fin (sin bajar de cero).
   */
  setEventsEdges(ids: readonly string[], startTime: number | null, endTime: number | null): number {
    const ref = this.active();
    const fps = this.elements.workspace(ref.workspaceId).getById(DatabaseType.Timeline, ref._id)?.fps || 25;
    const frame = 1000 / fps;
    const wanted = new Set(ids);
    return this.updateEventTimes(this.events().filter((event) => wanted.has(event._id)).map((event) => {
      let start = startTime ?? event.startTime;
      let end = endTime ?? event.endTime;
      if (end <= start) {
        if (startTime !== null) end = start + frame;
        else start = Math.max(0, end - frame);
      }
      return { id: event._id, startTime: start, endTime: end };
    }));
  }

  // -- Eventos → clips del organizador (como la referencia) -----------------

  private readonly selectedEvents = signal<readonly string[]>([]);
  /** Eventos elegidos (en la línea de tiempo o en la tabla): sobre ellos actúan Shift+C y compañía. */
  readonly selectedEventIds = this.selectedEvents.asReadonly();
  private readonly lastUsedContainerIds = new Map<string, string>();

  selectEvents(ids: readonly string[]): void {
    const current = this.selectedEvents();
    if (ids.length !== current.length || ids.some((id, index) => id !== current[index])) this.selectedEvents.set([...ids]);
  }

  /** Número del evento dentro de su código (por inicio; a igual inicio, por id), desde 1. */
  eventOrder(eventId: string): number {
    const event = this.events().find((item) => item._id === eventId);
    if (!event) return 0;
    const sameCode = this.events().filter((item) => item.codeId === event.codeId)
      .sort((a, b) => a.startTime - b.startTime || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));
    return sameCode.findIndex((item) => item._id === eventId) + 1;
  }

  /** Recortes de esos eventos: «<código> - <n>», con notas, etiquetas y color, ordenados por inicio. */
  private buildCutouts(ids: readonly string[]): { timeline: TimelineDocument; cutouts: Cutout[]; name: string | null } | null {
    const ref = this.target();
    const timeline = ref ? this.elements.workspace(ref.workspaceId).getById(DatabaseType.Timeline, ref._id) : null;
    if (!timeline) return null;
    const wanted = new Set(ids);
    const events = this.events().filter((event) => wanted.has(event._id));
    if (!events.length) return null;
    if (!timeline.medias.some(media => media.video.filePath)) throw new Error('Los recortes necesitan una secuencia con vídeo');
    const codes = new Map(this.codes().map((code) => [code._id, code]));
    const tags = new Map(this.tags().map((tag) => [tag._id, tag.name]));
    const cutouts = events.flatMap((event) => {
      const code = codes.get(event.codeId);
      if (!code) return [];
      const eventColor = event.options.color.color;
      const codeOptions = code.options as { eventColor?: { color: string }; color: { color: string } };
      return [{
        name: `${code.name} - ${this.eventOrder(event._id)}`,
        startTime: Math.max(timeline.start + timeline.startOffset, event.startTime),
        endTime: Math.min(timeline.end - timeline.endOffset, event.endTime),
        notes: event.options.notes.text,
        tags: event.tagIds.flatMap((id) => tags.get(id) ?? []),
        // El color propio del evento si lo cambiaron; si no, el del código.
        color: eventColor !== codeOptions.eventColor?.color ? eventColor : codeOptions.color.color,
      }];
    }).filter((cutout) => cutout.startTime <= cutout.endTime).sort((a, b) => a.startTime - b.startTime);
    if (!cutouts.length) return null;
    // Si todos son del mismo código, ese nombre se propone para la carpeta nueva.
    const codeIds = new Set(events.map((event) => event.codeId));
    const name = codeIds.size === 1 ? (codes.get(events[0].codeId)?.name ?? null) : null;
    return { timeline, cutouts, name };
  }

  /**
   * «Exportar como vídeo» de la referencia: cada evento como un tramo de la
   * secuencia (mismo video, con el inicio y el fin del evento), sin guardarlo en
   * el organizador. `title` propone el nombre del archivo único.
   */
  eventExportTimelines(ids: readonly string[] = this.selectedEvents()): { title: string; sourceTimelineId: string; timelines: TimelineDocument[] } | null {
    const built = this.buildCutouts(ids);
    if (!built) return null;
    const { timeline, cutouts, name } = built;
    return {
      title: name ?? timeline.name,
      sourceTimelineId: timeline._id,
      timelines: cutouts.map((cutout, index) => ({
        ...timeline,
        _id: `${timeline._id}#evento-${index + 1}`,
        name: cutout.name,
        notes: cutout.notes,
        tags: cutout.tags,
        startOffset: Math.max(0, cutout.startTime - timeline.start),
        endOffset: Math.max(0, timeline.end - cutout.endTime),
      })),
    };
  }

  // -- Evento en reproducción y navegación entre eventos (como la referencia) --

  private readonly playedEvent = signal<string | null>(null);
  /** Evento que se está reproduciendo (doble clic o anterior/siguiente): se ve con borde celeste. */
  readonly eventIdPlayed = this.playedEvent.asReadonly();

  setEventIdPlayed(id: string | null): void {
    this.playedEvent.set(id && this.events().some((event) => event._id === id) ? id : null);
  }

  /**
   * Siguiente o anterior evento desde `time` (Ctrl+↓ / Ctrl+↑ en codificación),
   * con las reglas de la referencia: si el que se reproduce está entre varios
   * elegidos, se recorren los elegidos (dando la vuelta); si no, los eventos de
   * la secuencia por su inicio (o, sin nada en reproducción, el primer elegido).
   * Lo deja en reproducción y elegido. Devuelve el evento o `null` si no hay.
   */
  adjacentEvent(direction: 'next' | 'previous', time: number, fps = 25, onlyIds: ReadonlySet<string> | null = null): CodingEventDocumentLike | null {
    const round = (ms: number) => Math.round(Math.round(ms * fps / 1000) * 1000 / fps);
    const all = this.events().filter((event) => !onlyIds || onlyIds.has(event._id)).sort((a, b) => a.startTime - b.startTime);
    const selectedIds = new Set(this.selectedEvents());
    const selected = all.filter((event) => selectedIds.has(event._id));
    const played = this.playedEvent();
    const playedIndex = played ? selected.findIndex((event) => event._id === played) : -1;
    let next: CodingEventDocumentLike | null = null;
    if (!played && selected.length > 0) next = selected[0];
    else if (played && playedIndex >= 0 && selected.length > 1) {
      const offset = direction === 'next' ? 1 : -1;
      next = selected[(playedIndex + offset + selected.length) % selected.length];
    } else {
      const list = selected.length > 1 ? selected : all;
      if (!list.length) return null;
      const now = selected.length === 0 || playedIndex < 0 ? time : round(selected[0].startTime);
      if (direction === 'next') {
        let passed = false;
        for (const event of list) {
          if (event._id !== played && (round(event.startTime) > now || passed)) { next = event; break; }
          if (event._id === played && !passed) passed = true;
        }
        next ??= list[0];
      } else {
        let passed = false;
        for (let i = list.length - 1; i >= 0; i--) {
          const event = list[i];
          if (event._id !== played && (round(event.startTime) < now || passed)) { next = event; break; }
          if (event._id === played && !passed) passed = true;
        }
        next ??= list[list.length - 1];
      }
    }
    if (!next) return null;
    this.playedEvent.set(next._id);
    if (!selectedIds.has(next._id)) this.selectEvents([next._id]);
    return next;
  }

  /** Nombre que se propone para la lista nueva de esos eventos (vacío si son de varios códigos). */
  suggestedContainerName(ids: readonly string[] = this.selectedEvents()): string {
    return this.buildCutouts(ids)?.name ?? '';
  }

  /** La última carpeta donde se guardaron clips de eventos (si todavía existe). */
  getLastUsedContainerId(workspaceId: string | undefined = this.target()?.workspaceId): string | null {
    if (!workspaceId) return null;
    const containerId = this.lastUsedContainerIds.get(workspaceId);
    if (!containerId) return null;
    if (!this.organizer.getContainersByWorkspaceId(workspaceId).has(containerId)) {
      this.lastUsedContainerIds.delete(workspaceId);
      return null;
    }
    return containerId;
  }

  private trackLastUsedContainer(workspaceId: string, containerId: string | null): void {
    // La raíz del proyecto nunca cuenta como «última carpeta».
    if (containerId) this.lastUsedContainerIds.set(workspaceId, containerId);
  }

  /**
   * Guarda los eventos elegidos como clips (Shift+C y compañía):
   * - Current / Selected: en la carpeta abierta / la seleccionada del organizador.
   * - Last: en la última carpeta usada (nada si no hay).
   * - New: en una carpeta nueva `newContainerName`, al nivel de la actual.
   * Devuelve cuántos clips creó.
   */
  async saveSelectedItemsIntoOrganizer(action: ContainerActionType, ids: readonly string[] = this.selectedEvents(), newContainerName = ''): Promise<number> {
    const built = this.buildCutouts(ids);
    if (!built) return 0;
    const { timeline, cutouts } = built;
    const workspaceId = timeline.workspaceId;
    switch (action) {
      case ContainerActionType.Current:
      case ContainerActionType.Selected: {
        const toSelected = action === ContainerActionType.Selected;
        const destination = this.organizer.getDestinationContainerIdByWorkspaceId(workspaceId, timeline.parentId ?? null, toSelected);
        const created = await this.organizer.saveCutouts(timeline, cutouts, toSelected);
        this.trackLastUsedContainer(workspaceId, destination);
        return created.length;
      }
      case ContainerActionType.Last: {
        const containerId = this.getLastUsedContainerId(workspaceId);
        if (!containerId) return 0;
        return (await this.organizer.saveCutoutsIntoContainerId(timeline, cutouts, containerId, workspaceId)).length;
      }
      case ContainerActionType.New: {
        const parentId = this.organizer.getDestinationContainerIdByWorkspaceId(workspaceId, timeline.parentId ?? null, false);
        return this.saveEventsIntoNewContainer(ids, parentId, newContainerName);
      }
    }
  }

  /** Carpetas del proyecto de la secuencia abierta (para elegir destino en los menús). */
  containersForMenu(): { _id: string; name: string; parentId: string | null; order: number }[] {
    const workspaceId = this.target()?.workspaceId;
    if (!workspaceId) return [];
    return [...this.organizer.getContainersByWorkspaceId(workspaceId).values()]
      .map((container) => ({ _id: container._id, name: container.name, parentId: container.parentId ?? null, order: container.order ?? 0 }));
  }

  /** «Crear lista en carpeta»: carpeta nueva dentro de `parentId` (`null`: la raíz) con los clips, en un paso de deshacer. */
  async saveEventsIntoNewContainer(ids: readonly string[], parentId: string | null, newContainerName: string): Promise<number> {
    const name = newContainerName.trim();
    const built = name ? this.buildCutouts(ids) : null;
    if (!built) return 0;
    const workspaceId = built.timeline.workspaceId;
    const undoRedoId = getUndoRedoId('save-selected-items-into-organizer');
    const container = this.organizer.addContainers(workspaceId, [{ parentId, name }], undoRedoId, true)[0];
    const created = await this.organizer.saveCutoutsIntoContainerId(built.timeline, built.cutouts, container._id, workspaceId, undoRedoId);
    this.trackLastUsedContainer(workspaceId, container._id);
    return created.length;
  }

  /** Recortes de esos eventos en una carpeta dada (`null`: la de la secuencia). */
  async exportEventTimelines(ids: readonly string[], containerId: string | null = null): Promise<number> {
    this.active();
    const built = this.buildCutouts(ids);
    if (!built) return 0;
    const created = await this.organizer.saveCutoutsIntoContainerId(built.timeline, built.cutouts, containerId);
    this.trackLastUsedContainer(built.timeline.workspaceId, containerId);
    return created.length;
  }

  /**
   * Como la referencia (saveFocusedClip): guarda como clip el evento de
   * codificación que se está viendo (el que contiene `time`; si hay varios,
   * el que empezó último). `null` si no hay ninguno.
   */
  async saveFocusedClip(time: number, toSelectedContainer = false): Promise<TimelineDocument | null> {
    const event = [...this.events()].reverse().find((e) => e.startTime <= time && time <= e.endTime);
    const built = event ? this.buildCutouts([event._id]) : null;
    if (!built) return null;
    return (await this.organizer.saveCutouts(built.timeline, built.cutouts, toSelectedContainer))[0] ?? null;
  }
}
