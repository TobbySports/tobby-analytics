import { createCodingCode } from '../../factories/coding/coding-code.factory';
import type { CodingTimelineRef } from '../../factories/coding/coding-factory.utils';
import { createCodingLink, createCodingStatic, createCodingTagGroup } from '../../factories/coding/coding-simple.factory';
import { createCodingTag } from '../../factories/coding/coding-tag.factory';
import type {
  CodingCodeDocument, CodingEventDocument, CodingLinkDocument, CodingStaticDocument, CodingTagDocument, CodingTagGroupDocument,
} from '../database/coding-databases';
import type { CodingItem } from './coding-elements.service';

/** Todo lo de una secuencia de codificación que se exporta. */
export interface CodingExportData {
  events: readonly CodingEventDocument[];
  codes: readonly CodingCodeDocument[];
  tags: readonly CodingTagDocument[];
  tagGroups: readonly CodingTagGroupDocument[];
}

// -- XML (el formato de la referencia: ALL_INSTANCES + ROWS) ------------------------------

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** `<tag>valor</tag>` con sangría; sin hijos ni texto queda `<tag/>`, como xmlbuilder. */
function element(name: string, depth: number, content: string | readonly string[] | number): string {
  const pad = '  '.repeat(depth);
  if (Array.isArray(content)) {
    return content.length ? `${pad}<${name}>\n${content.join('\n')}\n${pad}</${name}>` : `${pad}<${name}/>`;
  }
  const text = String(content);
  return text === '' ? `${pad}<${name}/>` : `${pad}<${name}>${escapeXml(text)}</${name}>`;
}

/** `#rrggbb` a partir de hex (con o sin alfa), `rgb()` o `rgba()`; `null` si no se entiende. */
export function normalizeColorToHex(color: string): string | null {
  const text = (color ?? '').trim();
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(text);
  if (rgb) return '#' + [rgb[1], rgb[2], rgb[3]].map((v) => Math.max(0, Math.min(255, Math.round(Number(v)))).toString(16).padStart(2, '0')).join('');
  const hex = /^#?([a-f\d]{6})(?:[a-f\d]{2})?$/i.exec(text);
  return hex ? `#${hex[1].toLowerCase()}` : null;
}

/**
 * XML de eventos como el de la referencia: cada evento con su inicio, fin,
 * código y etiquetas, y la lista de códigos con su color (R, G, B de 0 a 65535).
 * Dentro de un mismo código, un evento no empieza antes de que termine el anterior
 * (+0,1 s) y un evento sin duración dura 0,5 s.
 */
export function buildCodingXml(data: CodingExportData, fallbackName = 'Untitled'): string {
  const codeNames = new Map(data.codes.map((code) => [code._id, code.name]));
  const tagsById = new Map(data.tags.map((tag) => [tag._id, tag]));
  const groupsById = new Map(data.tagGroups.map((group) => [group._id, group]));
  const lastEndByCode = new Map<string, number>();
  const instances = [...data.events].sort((a, b) => a.startTime - b.startTime).map((event, index) => {
    let start = event.startTime / 1000;
    const lastEnd = lastEndByCode.get(event.codeId);
    if (lastEnd !== undefined && start < lastEnd) start = lastEnd + 0.1;
    let end = event.endTime / 1000;
    if (start >= end) end = start + 0.5;
    lastEndByCode.set(event.codeId, end);
    const labels = event.tagIds.flatMap((tagId) => {
      const tag = tagsById.get(tagId);
      if (!tag) return [];
      const group = tag.groupId ? groupsById.get(tag.groupId) : null;
      return [element('label', 3, [element('text', 4, tag.name), ...(group ? [element('group', 4, group.name)] : [])])];
    });
    return element('instance', 2, [
      element('ID', 3, index + 1), element('start', 3, start), element('end', 3, end),
      element('code', 3, codeNames.get(event.codeId) ?? ''), ...labels,
    ]);
  });
  const rows = data.codes.map((code) => {
    const hex = normalizeColorToHex(String((code.options as Record<string, any>)['color']?.color ?? ''));
    const rgb = hex ? /^#([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex) : null;
    return element('row', 2, [
      element('code', 3, code.name || fallbackName),
      ...(rgb ? ['R', 'G', 'B'].map((channel, i) => element(channel, 3, Number.parseInt(rgb[i + 1], 16) / 255 * 65535)) : []),
    ]);
  });
  return element('file', 0, [element('ALL_INSTANCES', 1, instances), element('ROWS', 1, rows)]);
}

// -- CSV (resumen: cuántos eventos hay por código, etiqueta y grupo) ----------------------

const sanitizeName = (text: string | undefined) => (text ?? '').replace(/(\r\n|\n|\r|,)/g, '-');

/**
 * CSV de resumen como el de la referencia: una fila por código con el total de
 * eventos y cuántos llevan cada etiqueta y cada grupo de etiquetas, y una fila
 * final con los totales.
 */
export function buildCodingCsv(data: CodingExportData, fallbackName = 'Untitled'): string {
  const header: string[] = ['Code', 'Total'];
  const rowOfCode = new Map<string, number>();
  const columnOf = new Map<string, number>();
  const rows: (string | number)[][] = data.codes.map(() => []);
  data.codes.forEach((code, index) => {
    if (rowOfCode.has(code._id)) return;
    rowOfCode.set(code._id, index);
    rows[index].push(sanitizeName(code.name) || fallbackName);
  });
  data.tags.forEach((tag, index) => {
    if (columnOf.has(tag._id)) return;
    columnOf.set(tag._id, index + 2);
    header.push(sanitizeName(tag.name) || fallbackName);
  });
  let groupIndex = 0;
  for (const tag of data.tags) {
    const group = tag.groupId ? data.tagGroups.find((item) => item._id === tag.groupId) : null;
    if (!group || columnOf.has(group._id)) continue;
    columnOf.set(group._id, groupIndex + data.tags.length + 2);
    groupIndex += 1;
    header.push(sanitizeName(group.name) || fallbackName);
  }
  rows.forEach((row) => row.push(...new Array<number>(header.length - 1).fill(0)));
  const totals = new Array<number>(header.length).fill(0);
  const tagsById = new Map(data.tags.map((tag) => [tag._id, tag]));
  for (const event of data.events) {
    const rowIndex = rowOfCode.get(event.codeId);
    if (rowIndex === undefined) continue;
    const row = rows[rowIndex];
    (row[1] as number) += 1;
    totals[1] += 1;
    for (const tagId of event.tagIds) {
      const tag = tagsById.get(tagId);
      if (!tag) continue;
      const column = columnOf.get(tagId)!;
      (row[column] as number) += 1;
      totals[column] += 1;
      const groupColumn = tag.groupId ? columnOf.get(tag.groupId) : undefined;
      if (groupColumn === undefined) continue;
      (row[groupColumn] as number) += 1;
      totals[groupColumn] += 1;
    }
  }
  return [header, ...rows, ['', ...totals.slice(1)]].map((row) => row.join(',')).join('\n');
}

// -- Plantilla de códigos (.coding: los códigos, etiquetas y paneles, sin eventos) --------

export const CodingTemplateExtension = 'coding';
const TemplateVersion = 1;

export interface CodingTemplate {
  version: number;
  codes: CodingCodeDocument[];
  tagGroups: CodingTagGroupDocument[];
  tags: CodingTagDocument[];
  statics: CodingStaticDocument[];
  links: CodingLinkDocument[];
}

export function buildCodingTemplate(data: { codes: readonly CodingCodeDocument[]; tagGroups: readonly CodingTagGroupDocument[]; tags: readonly CodingTagDocument[]; statics: readonly CodingStaticDocument[]; links: readonly CodingLinkDocument[] }): string {
  const template: CodingTemplate = {
    version: TemplateVersion,
    codes: structuredClone([...data.codes]), tagGroups: structuredClone([...data.tagGroups]), tags: structuredClone([...data.tags]),
    statics: structuredClone([...data.statics]), links: structuredClone([...data.links]),
  };
  return JSON.stringify(template, null, 2);
}

export function parseCodingTemplate(text: string): CodingTemplate {
  let data: Partial<CodingTemplate>;
  try {
    data = JSON.parse(text) as Partial<CodingTemplate>;
  } catch {
    throw new Error('La plantilla no es un archivo válido');
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.codes)) throw new Error('La plantilla no tiene códigos');
  return {
    version: data.version ?? TemplateVersion, codes: data.codes, tagGroups: data.tagGroups ?? [], tags: data.tags ?? [],
    statics: data.statics ?? [], links: data.links ?? [],
  };
}

/** Lo que ya hay en la secuencia, para no repetirlo al cargar una plantilla. */
export interface ExistingCodingItems {
  codes: readonly CodingCodeDocument[];
  tagGroups: readonly CodingTagGroupDocument[];
  tags: readonly CodingTagDocument[];
  links: readonly CodingLinkDocument[];
}

/**
 * Elementos nuevos de una plantilla para esta secuencia, con ids nuevos. Lo que
 * ya existe con el mismo nombre (código, grupo, etiqueta de ese grupo) no se
 * repite: se reutiliza para enlazar. Los códigos nuevos van al final del orden.
 */
export function applyCodingTemplate(template: CodingTemplate, timeline: CodingTimelineRef, existing: ExistingCodingItems): { items: CodingItem[]; added: number } {
  const items: CodingItem[] = [];
  const idMap = new Map<string, string>();
  const codesByName = new Map(existing.codes.map((code) => [code.name, code]));
  const groupsByName = new Map(existing.tagGroups.map((group) => [group.name, group]));
  const tagKey = (groupId: string, name: string) => JSON.stringify([groupId, name]);
  const tagsByKey = new Map(existing.tags.map((tag) => [tagKey(tag.groupId, tag.name), tag]));
  let added = 0;
  const attach = <T extends { timelineIds: string[] }>(item: T): T => (item.timelineIds.includes(timeline._id) ? item : { ...item, timelineIds: [...item.timelineIds, timeline._id] });

  for (const group of template.tagGroups) {
    const found = groupsByName.get(group.name);
    if (found) { idMap.set(group._id, found._id); const linked = attach(found); if (linked !== found) items.push(linked); continue; }
    const created = createCodingTagGroup({ ...structuredClone(group), importId: undefined }, timeline);
    idMap.set(group._id, created._id); groupsByName.set(created.name, created); items.push(created); added += 1;
  }
  const mapGroup = (id: string) => (id ? (idMap.get(id) ?? '') : '');
  for (const tag of template.tags) {
    const groupId = mapGroup(tag.groupId);
    const found = tagsByKey.get(tagKey(groupId, tag.name));
    if (found) { idMap.set(tag._id, found._id); const linked = attach(found); if (linked !== found) items.push(linked); continue; }
    const created = createCodingTag({ ...structuredClone(tag), groupId }, timeline);
    idMap.set(tag._id, created._id); tagsByKey.set(tagKey(groupId, created.name), created); items.push(created); added += 1;
  }
  let order = existing.codes.length;
  for (const code of template.codes) {
    const tagGroupIds = (code.tagGroupIds ?? []).map(mapGroup).filter(Boolean);
    const found = codesByName.get(code.name);
    if (found) { idMap.set(code._id, found._id); const linked = attach(found); if (linked !== found) items.push(linked); continue; }
    const created = createCodingCode({ ...structuredClone(code), order, originalOrder: order, tagGroupIds }, timeline);
    order += 1;
    idMap.set(code._id, created._id); codesByName.set(created.name, created); items.push(created); added += 1;
  }
  for (const item of template.statics) {
    items.push(createCodingStatic(structuredClone(item), timeline));
    added += 1;
  }
  const existingLinks = new Set(existing.links.map((link) => JSON.stringify([link.options?.['sourceId']?.selected, link.options?.['destinationId']?.selected])));
  for (const link of template.links) {
    const source = idMap.get(link.options?.['sourceId']?.selected);
    const destination = idMap.get(link.options?.['destinationId']?.selected);
    if (!source || !destination || existingLinks.has(JSON.stringify([source, destination]))) continue;
    const options = structuredClone(link.options) as Record<string, any>;
    options['sourceId'] = { ...options['sourceId'], selected: source };
    options['destinationId'] = { ...options['destinationId'], selected: destination };
    items.push(createCodingLink({ ...structuredClone(link), options } as Partial<CodingLinkDocument>, timeline));
    added += 1;
  }
  return { items, added };
}
