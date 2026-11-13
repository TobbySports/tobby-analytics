import { invoke } from '@tauri-apps/api/core';
import { createCodingCode } from '../../factories/coding/coding-code.factory';
import { createCodingEvent } from '../../factories/coding/coding-event.factory';
import type { CodingTimelineRef } from '../../factories/coding/coding-factory.utils';
import { createCodingImport, createCodingTagGroup } from '../../factories/coding/coding-simple.factory';
import { createCodingTag } from '../../factories/coding/coding-tag.factory';
import { DatabaseType } from '../../models/database/database-type.model';
import type { CodingElementsService, CodingItem } from './coding-elements.service';
import { CodingImportActionType } from './models/import-action.model';

interface CodingFile {
  name: string;
  codes: string[];
  events: { code: string; startMs: number; endMs: number; notes: string; labels: { group: string; text: string }[] }[];
}

export class DuplicateCodingImportError extends Error {
  constructor(readonly count: number) {
    super(`${count} eventos ya existen en esta secuencia`);
  }
}

export async function importCodingFile(elements: CodingElementsService, timeline: CodingTimelineRef, path: string, mode: CodingImportActionType, allowDuplicates = false): Promise<number> {
  const workspace = elements.workspace(timeline.workspaceId);
  const file = await invoke<CodingFile>('read_coding_file', { path });
  if (elements.workspace(timeline.workspaceId) !== workspace || !workspace.getById(DatabaseType.Timeline, timeline._id)) {
    throw new Error('El timeline de destino ya no esta abierto');
  }
  const codeNames = new Map(workspace.getAll(DatabaseType.CodingCode).map(code => [code._id, code.name]));
  const existingEvents = new Set(workspace.getAll(DatabaseType.CodingEvent)
    .filter(event => event.timelineId === timeline._id)
    .map(event => JSON.stringify([codeNames.get(event.codeId), event.startTime, event.endTime, event.options.notes.text])));
  const duplicates = file.events.filter(event => existingEvents.has(JSON.stringify([event.code, event.startMs, event.endMs, event.notes]))).length;
  if (duplicates && !allowDuplicates) throw new DuplicateCodingImportError(duplicates);
  const source = createCodingImport({ name: file.name }, timeline);
  const items = new Map<string, CodingItem>([[source._id, source]]);
  const existing = <K extends DatabaseType.CodingCode | DatabaseType.CodingTagGroup | DatabaseType.CodingTag>(kind: K) =>
    workspace.getAll(kind).filter(item => mode === CodingImportActionType.MergeGlobal ||
      (mode === CodingImportActionType.MergeLocal && item.timelineIds.includes(timeline._id)));
  const attach = <T extends { timelineIds: string[] }>(item: T): T =>
    item.timelineIds.includes(timeline._id) ? item : { ...item, timelineIds: [...item.timelineIds, timeline._id] };
  const codes = new Map(existing(DatabaseType.CodingCode).map(item => [item.name, item]));
  const groups = new Map(existing(DatabaseType.CodingTagGroup).map(item => [item.name, item]));
  const tagKey = (group: string, name: string) => JSON.stringify([group, name]);
  const tags = new Map(existing(DatabaseType.CodingTag).map(item => [tagKey(item.groupId, item.name), item]));
  for (const name of file.codes) {
    const code = attach(codes.get(name) ?? createCodingCode({ name, importId: source._id }, timeline));
    codes.set(name, code);
    items.set(code._id, code);
  }
  for (const record of file.events) {
    const code = codes.get(record.code);
    if (!code) throw new Error(`Codigo desconocido: ${record.code}`);
    const tagIds = new Set<string>();
    const groupIds = new Set(code.tagGroupIds);
    for (const label of record.labels) {
      let groupId = '';
      if (label.group) {
        const group = attach(groups.get(label.group) ?? createCodingTagGroup({ name: label.group, importId: source._id }, timeline));
        groupId = group._id;
        groups.set(group.name, group);
        items.set(groupId, group);
        groupIds.add(groupId);
      }
      const key = tagKey(groupId, label.text);
      const tag = attach(tags.get(key) ?? createCodingTag({ name: label.text, groupId, importId: source._id }, timeline));
      tags.set(key, tag);
      items.set(tag._id, tag);
      tagIds.add(tag._id);
    }
    const updated = { ...code, tagGroupIds: [...groupIds] };
    codes.set(code.name, updated);
    items.set(code._id, updated);
    const event = createCodingEvent({ startTime: record.startMs, endTime: record.endMs, tagIds: [...tagIds], importId: source._id }, timeline._id, updated);
    event.options.notes.text = record.notes;
    items.set(event._id, event);
  }
  elements.save(workspace.id, [...items.values()]);
  await workspace.flush();
  return file.events.length;
}
