import { canonical, documentHash, object, readDocument, verifyPhotos, type Document, type Photo } from './document.ts';
import { parseExchange, saveDraft, type Exchange } from './exchange.ts';
import { checkFileRecord } from './file-check.ts';

export type LocalDraft = { document: Document; photos: Photo[] };
export type Rental = {
  id: string;
  renterName: string;
  dueDate: string;
  privateNote: string;
  renterAddress: string;
  updatedAt: string;
  editor?: LocalDraft;
  files: Exchange[];
  originals: Exchange[];
  txHashes: string[];
  recordType?: string;
  sample?: true;
};
const fields = [
  'id',
  'renterName',
  'dueDate',
  'privateNote',
  'renterAddress',
  'updatedAt',
  'editor',
  'files',
  'originals',
  'txHashes',
  'recordType',
  'sample',
];
function string(value: unknown, max: number): asserts value is string {
  if (typeof value !== 'string' || value.length > max) throw new Error('Invalid saved text.');
}
export function validDue(value: string): boolean {
  if (value === '') return true;
  const time = Date.parse(value);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
  );
}
export async function readRental(value: unknown): Promise<Rental> {
  const row = object(value);
  if (Object.keys(row).some((key) => !fields.includes(key)))
    throw new Error('Unexpected rental fields. No keys may be stored.');
  for (const [key, max] of [
    ['id', 100],
    ['renterName', 200],
    ['dueDate', 10],
    ['privateNote', 2000],
    ['renterAddress', 300],
    ['updatedAt', 40],
  ] as const)
    string(row[key], max);
  if (!row.id || !validDue(row.dueDate as string) || !Number.isFinite(Date.parse(row.updatedAt as string)))
    throw new Error('Invalid rental identity or date.');
  if (row.sample !== undefined && row.sample !== true) throw new Error('Invalid sample label.');
  if (
    row.recordType !== undefined &&
    (typeof row.recordType !== 'string' || !/^0x[0-9a-f]{300,500}$/.test(row.recordType))
  )
    throw new Error('Invalid record reference.');
  if (
    !Array.isArray(row.txHashes) ||
    row.txHashes.length > 100 ||
    !row.txHashes.every((h) => typeof h === 'string' && /^0x[0-9a-f]{64}$/.test(h))
  )
    throw new Error('Invalid transaction history.');
  for (const key of ['files', 'originals']) {
    if (!Array.isArray(row[key]) || row[key].length > 30) throw new Error('Invalid saved file list.');
    for (const file of row[key]) {
      if (
        Object.keys(object(file)).sort().join() !==
        'action,document,draftHash,format,network,photos,renter,shop,stage,tx'
      )
        throw new Error('Unexpected exchange fields in backup.');
      await parseExchange(JSON.stringify(file));
      checkFileRecord(file as Exchange);
      if (key === 'originals' && file.stage !== 'draft') throw new Error('Original signing draft is invalid.');
    }
    if (key === 'originals' && new Set(row[key].map((f) => f.draftHash)).size !== row[key].length)
      throw new Error('Duplicate original drafts.');
  }
  if (row.editor !== undefined) {
    const editor = object(row.editor);
    if (Object.keys(editor).sort().join() !== 'document,photos') throw new Error('Invalid saved editor.');
    const draft = object(editor.document);
    const item = object(draft.item);
    // Local drafts may have an empty camera name. Preserve it; signed documents still require a real name.
    const doc = readDocument({ ...draft, item: { ...item, name: item.name === '' ? 'Draft' : item.name } });
    if (!Array.isArray(editor.photos) || editor.photos.length > 6) throw new Error('Invalid saved photos.');
    for (const photo of editor.photos) {
      if (Object.keys(object(photo)).sort().join() !== 'data,name') throw new Error('Invalid photo fields.');
      string(photo.name, 200);
      string(photo.data, 3_000_000);
    }
    const issues = await verifyPhotos(doc, editor.photos as Photo[]);
    if (issues.length) throw new Error(issues.join('; '));
  }
  return structuredClone(row) as Rental;
}
export function newRental(): Rental {
  return {
    id: crypto.randomUUID(),
    renterName: '',
    dueDate: '',
    privateNote: '',
    renterAddress: '',
    updatedAt: new Date().toISOString(),
    files: [],
    originals: [],
    txHashes: [],
  };
}
export function originalDraft(rental: Rental, file: Exchange): ReturnType<typeof saveDraft> {
  const original = rental.originals.find((f) => f.draftHash === file.draftHash);
  if (!original) throw new Error('Original shop draft is missing. Restore the shop backup made before signing.');
  return saveDraft(original);
}
export class RentalStore {
  private db: IDBDatabase;
  private constructor(db: IDBDatabase) {
    this.db = db;
  }
  static async open(factory: IDBFactory = globalThis.indexedDB, name = 'handover-log-v1'): Promise<RentalStore> {
    if (!factory) throw new Error('Browser storage is unavailable. Allow site storage and reload.');
    return new Promise((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('rentals', { keyPath: 'id' });
      request.onerror = () => reject(new Error('Browser storage is unavailable. Allow site storage and try again.'));
      request.onblocked = () => reject(new Error('Close other Handover Log tabs and retry.'));
      request.onsuccess = () => resolve(new RentalStore(request.result));
    });
  }
  async all(): Promise<Rental[]> {
    const raw = await new Promise<unknown[]>((resolve, reject) => {
      const tx = this.db.transaction('rentals');
      const request = tx.objectStore('rentals').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const checked: Rental[] = [];
    for (const row of raw) checked.push(await readRental(row));
    return checked;
  }
  async put(rental: Rental): Promise<void> {
    await this.putMany([rental]);
  }
  async putMany(rentals: Rental[]): Promise<void> {
    const checked = await Promise.all(rentals.map(readRental));
    await new Promise<void>((resolve, reject) => {
      const tx = this.db.transaction('rentals', 'readwrite');
      for (const row of checked) tx.objectStore('rentals').put(row);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () =>
        reject(new Error('Could not save. Browser storage may be full. Back up your files.'));
    });
  }
  close(): void {
    this.db.close();
  }
}
export function sameRental(a: Rental, b: Rental): boolean {
  return canonical(a) === canonical(b);
}
export function localHash(rental: Rental): string | undefined {
  return rental.files.find((f) => f.action === 'handover')
    ? documentHash(rental.files.find((f) => f.action === 'handover')!.document)
    : undefined;
}
