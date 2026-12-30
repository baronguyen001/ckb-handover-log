import { ccc } from '@ckb-ccc/ccc';

export type Checklist = { label: string; ok: boolean; note: string };
export const SLOTS = ['front', 'back', 'screen', 'lens', 'accessories', 'other'] as const;
export type Slot = (typeof SLOTS)[number];
export type Mark = { x: number; y: number; note: string };
export type PhotoInfo = { name: string; slot: Slot; sha256: string; marks: Mark[] };
export type Document = {
  v: 1;
  kind: 'handover' | 'return' | 'close';
  salt: string;
  item: { name: string; serial: string };
  checklist: Checklist[];
  photos: PhotoInfo[];
  note: string;
  createdAt: string;
  handoverHash?: string;
};
export type Photo = { name: string; data: string };
export const MAX_FILE = 24 * 1024 * 1024;
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object.');
  return value as Record<string, unknown>;
}
export function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const data = object(value);
  return `{${Object.keys(data)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(data[key])}`)
    .join(',')}}`;
}
const hex32 = (v: unknown) => typeof v === 'string' && /^0x[0-9a-f]{64}$/.test(v);
function text(v: unknown, max = 2000): asserts v is string {
  if (typeof v !== 'string' || v.length > max) throw new Error('Text is missing or too long.');
}
export function readDocument(value: unknown): Document {
  const d = object(value);
  if (d.v !== 1 || typeof d.kind !== 'string' || !['handover', 'return', 'close'].includes(d.kind) || !hex32(d.salt))
    throw new Error('Invalid document version, action or salt.');
  const keys = [
    'v',
    'kind',
    'salt',
    'item',
    'checklist',
    'photos',
    'note',
    'createdAt',
    ...(d.kind === 'handover' ? [] : ['handoverHash']),
  ];
  if (Object.keys(d).sort().join() !== keys.sort().join()) throw new Error('Unexpected document fields.');
  const item = object(d.item);
  text(item.name, 200);
  text(item.serial, 200);
  if (!item.name.trim() || Object.keys(item).sort().join() !== 'name,serial') throw new Error('Enter an item name.');
  text(d.note);
  text(d.createdAt, 40);
  if (!Number.isFinite(Date.parse(d.createdAt))) throw new Error('Invalid document time.');
  if (d.kind !== 'handover' && !hex32(d.handoverHash)) throw new Error('Missing handover hash.');
  if (!Array.isArray(d.checklist) || d.checklist.length > 40 || !Array.isArray(d.photos) || d.photos.length > 6)
    throw new Error('Too many checklist items or photos.');
  for (const entry of d.checklist) {
    const row = object(entry);
    text(row.label, 200);
    text(row.note);
    if (typeof row.ok !== 'boolean' || Object.keys(row).sort().join() !== 'label,note,ok')
      throw new Error('Invalid checklist item.');
  }
  const names = new Set<string>();
  const slots = new Set<string>();
  for (const entry of d.photos) {
    const photo = object(entry);
    text(photo.name, 200);
    if (
      Object.keys(photo).sort().join() !== 'marks,name,sha256,slot' ||
      !hex32(photo.sha256) ||
      names.has(photo.name) ||
      !SLOTS.includes(photo.slot as Slot) ||
      (photo.slot !== 'other' && slots.has(String(photo.slot)))
    )
      throw new Error('Invalid or duplicate photo.');
    if (!Array.isArray(photo.marks) || photo.marks.length > 10) throw new Error('Use at most 10 marks per photo.');
    for (const entry of photo.marks) {
      const mark = object(entry);
      if (
        Object.keys(mark).sort().join() !== 'note,x,y' ||
        ![mark.x, mark.y].every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 1000)
      )
        throw new Error('Mark positions must be integers from 0 to 1000.');
      text(mark.note, 200);
    }
    names.add(photo.name);
    slots.add(String(photo.slot));
  }
  return d as Document;
}
export function documentHash(doc: Document): ccc.Hex {
  return ccc.hashCkb(new TextEncoder().encode(canonical(readDocument(doc))));
}
export async function photoHash(data: string): Promise<string> {
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length > 3_000_000)
    throw new Error('Photo must be a small JPEG.');
  const bytes = Uint8Array.from(atob(data.slice(23)), (c) => c.charCodeAt(0));
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217)
    throw new Error('Photo is not a JPEG.');
  return ccc.hexFrom(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}
export async function verifyPhotos(doc: Document, photos: Photo[]): Promise<string[]> {
  const issues: string[] = [];
  if (photos.length !== doc.photos.length) issues.push('Photo count changed');
  for (const expected of doc.photos) {
    const photo = photos.find((p) => p.name === expected.name);
    try {
      if (!photo || (await photoHash(photo.data)) !== expected.sha256) issues.push(`Photo changed: ${expected.name}`);
    } catch {
      issues.push(`Photo invalid: ${expected.name}`);
    }
  }
  return issues;
}
export function documentDiff(a: Document, b: Document): string[] {
  const changes: string[] = [];
  const visit = (x: unknown, y: unknown, path: string) => {
    if (canonical(x ?? null) === canonical(y ?? null)) return;
    if (x && y && typeof x === 'object' && typeof y === 'object') {
      for (const k of new Set([...Object.keys(x), ...Object.keys(y)]))
        visit((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], path ? `${path}.${k}` : k);
    } else changes.push(path);
  };
  visit(a, b, '');
  return changes;
}
export async function resizePhoto(file: File): Promise<Photo> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 15 * 1024 * 1024)
    throw new Error('Choose JPEG, PNG or WebP up to 15 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 80_000_000) throw new Error('Image dimensions are too large.');
    const ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * ratio);
    canvas.height = Math.round(bitmap.height * ratio);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { name: file.name.replace(/\.[^.]+$/, '') + '.jpg', data: canvas.toDataURL('image/jpeg', 0.82) };
  } finally {
    bitmap.close();
  }
}
