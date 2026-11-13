import { Injectable, computed, inject, signal } from '@angular/core';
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
import { OrganizerService } from '../organizer/organizer.service';
import { CodingElementsService } from './coding-elements.service';
import { importCodingFile } from './coding-import';
import { CodingImportActionType } from './models/import-action.model';
import { buildMergedCodeName, mergeEventsAcrossCodes, type MergeSequenceMode, type MergeSequenceStopConditions } from './utils/coding-merge-sequences.utils';
import { CommunicationService } from '../communication/communication.service';

@Injectable({ providedIn: 'root' })
export class CodingService {
  private readonly elements = inject(CodingElementsService);
  private readonly organizer = inject(OrganizerService);
  private readonly communication = inject(CommunicationService);
  private readonly target = signal<CodingTimelineRef | null>(null);
  readonly timeline = this.target.asReadonly();
  readonly filter = signal<SearchExpression | null>(null);
  private readonly pendingTags = signal<ReadonlySet<string>>(new Set());
  readonly pendingTagIds = this.pendingTags.asReadonly();
  private readonly recording = signal<{ codeId: string; start: number } | null>(null);
  readonly recordingEvent = this.recording.asReadonly();
  private lastEventId: string | null = null;

  private list<K extends DatabaseType.CodingCode | DatabaseType.CodingEvent | DatabaseType.CodingTag | DatabaseType.CodingTagGroup | DatabaseType.CodingLink | DatabaseType.CodingStatic>(kind: K) {
    const timeline = this.target();
    return timeline ? this.elements.items(timeline.workspaceId, timeline._id, kind) : [];
  }

  readonly codes = computed(() => this.list(DatabaseType.CodingCode).sort((a, b) => a.order - b.order));
  readonly codeNames = computed(() => new Map(this.codes().map(code => [code._id, code.name])));
  readonly tags = computed(() => this.list(DatabaseType.CodingTag));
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
    this.pendingTags.set(new Set());
    this.lastEventId = null;
    this.recording.set(null);
    this.filter.set(null);
    this.target.set(timeline);
  }

  private active(): CodingTimelineRef {
    const timeline = this.target();
    if (!timeline || !this.elements.workspace(timeline.workspaceId).getById(DatabaseType.Timeline, timeline._id)) throw new Error('Selecciona un timeline abierto');
    return timeline;
  }

  addCode(name: string): void {
    const timeline = this.active();
    if (!name.trim()) throw new Error('Escribe el nombre del codigo');
    const code = createCodingCode({ name: name.trim(), order: this.codes().length }, timeline);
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
    if (this.lastEventId && wanted.has(this.lastEventId)) this.lastEventId = null;
    return removed.length;
  }

  /** Cambia las notas de un evento. */
  setEventNotes(id: string, text: string): void {
    const ref = this.active();
    const event = this.events().find((item) => item._id === id);
    if (!event || (event.options.notes?.text ?? '') === text) return;
    this.elements.save(ref.workspaceId, [{ ...event, options: { ...event.options, notes: { ...event.options.notes, text } } }]);
  }

  /** Ajusta el intervalo de un evento y lo guarda como un paso de deshacer. */
  setEventInterval(id: string, startTime: number, endTime: number): void {
    const ref = this.active();
    const event = this.events().find((item) => item._id === id);
    if (!event) throw new Error('El evento ya no existe');
    if (!Number.isInteger(startTime) || !Number.isInteger(endTime) || startTime < 0 || endTime <= startTime) {
      throw new Error('El intervalo del evento no es válido');
    }
    if (event.startTime === startTime && event.endTime === endTime) return;
    this.elements.save(ref.workspaceId, [{ ...event, startTime, endTime, eventTime: (startTime + endTime) / 2 }]);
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

  async mergeSequences(codeIds: string[], mode: MergeSequenceMode, stop: MergeSequenceStopConditions): Promise<number> {
    const timeline = this.active();
    const selected = [...new Set(codeIds)].map(id => this.codeAt(id, 0));
    const events = this.events();
    const sequences = await mergeEventsAcrossCodes(events, selected.map(code => code._id), mode, stop);
    if (this.target() !== timeline || this.events() !== events) throw new Error('La secuencia cambio durante la union');
    this.active();
    if (!sequences.length) return 0;
    const code = createCodingCode({ name: buildMergedCodeName(selected.map(code => code.name)), order: this.codes().length }, timeline);
    const merged = sequences.map(sequence => {
      const event = createCodingEvent({ startTime: sequence.startTime, endTime: sequence.endTime, tagIds: sequence.tagIds }, timeline._id, code);
      event.options.notes.text = sequence.notes;
      return event;
    });
    this.elements.save(timeline.workspaceId, [code, ...merged]);
    return merged.length;
  }

  importFile(path: string, mode = CodingImportActionType.MergeLocal, allowDuplicates = false): Promise<number> {
    return importCodingFile(this.elements, this.active(), path, mode, allowDuplicates);
  }

  async exportEventTimelines(ids: readonly string[], containerId: string | null = null): Promise<number> {
    const ref = this.active();
    const timeline = this.elements.workspace(ref.workspaceId).getById(DatabaseType.Timeline, ref._id)!;
    if (!timeline.medias.some(media => media.video.filePath)) throw new Error('Los recortes necesitan una secuencia con vídeo');
    const selected = new Set(ids);
    const codes = this.codeNames();
    const tags = new Map(this.tags().map(tag => [tag._id, tag.name]));
    const cutouts = this.events().filter(event => selected.has(event._id)).map(event => ({
      name: codes.get(event.codeId) ?? event.codeId,
      startTime: Math.max(timeline.start + timeline.startOffset, event.startTime),
      endTime: Math.min(timeline.end - timeline.endOffset, event.endTime),
      notes: event.options.notes.text, color: event.options.color.color,
      tags: event.tagIds.flatMap(id => tags.get(id) ?? []),
    })).filter(cutout => cutout.startTime <= cutout.endTime);
    return (await this.organizer.saveCutoutsIntoContainerId(timeline, cutouts, containerId)).length;
  }
}
