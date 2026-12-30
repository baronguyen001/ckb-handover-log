import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ccc } from '@ckb-ccc/ccc';
import { readFile, readdir } from 'node:fs/promises';
import { documentDiff, documentHash, photoHash, readDocument, type Document, type PhotoInfo } from '../src/document.ts';
import { decodeBackup, encodeBackup, planRestore, restoreItems } from '../src/backup.ts';
import { newRental, readRental, RentalStore, validDue, originalDraft } from '../src/store.ts';
import { groupRental, dueLabel, dayKey, matchesSearch } from '../src/rentals.ts';
import { makeExchange, parseExchange } from '../src/exchange.ts';
import { encodeData, recordType, ZERO, type Deployment } from '../src/record.ts';
import { inspectRental, verifyOnChain, typeKey } from '../src/chain.ts';
import { readableError } from '../src/ui.ts';
import { memoryIndexedDB } from './idb.ts';
import { positionPhotos } from '../src/photo-positions.ts';

const hash = (b: string): ccc.Hex => `0x${b.repeat(32)}`;
const photo = (slot: PhotoInfo['slot'] = 'front', name = `${slot}.jpg`): PhotoInfo => ({
  name,
  slot,
  sha256: hash('11'),
  marks: [{ x: 0, y: 1000, note: 'Existing scratch' }],
});
const doc = (): Document => ({
  v: 1,
  kind: 'handover',
  salt: hash('22'),
  item: { name: 'Camera', serial: 'UNIT-1' },
  checklist: [{ label: 'Body', ok: true, note: '' }],
  photos: [],
  note: '',
  createdAt: '2026-12-30T12:00:00.000Z',
});
const deployment: Deployment = {
  network: 'testnet',
  vm: {
    codeHash: hash('33'),
    hashType: 'type',
    cellDep: { outPoint: { txHash: hash('44'), index: 0 }, depType: 'code' },
  },
  handover: {
    codeHash: hash('55'),
    hashType: 'data1',
    cellDep: { outPoint: { txHash: hash('66'), index: 0 }, depType: 'code' },
  },
};
function fileFixture() {
  const document = doc();
  const type = recordType(deployment, hash('77'), hash('88'), hash('99'));
  const lock = ccc.Script.from({ codeHash: hash('aa'), hashType: 'type', args: `0x${'bb'.repeat(20)}` });
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: { txHash: hash('cc'), index: 0 } }],
    outputs: [{ lock, type, capacity: 1000_00000000n }],
    outputsData: [encodeData({ state: 1, handoverHash: documentHash(document), closingHash: ZERO })],
  });
  const file = makeExchange(tx, document, [], `ckt1${'a'.repeat(40)}`, `ckt1${'b'.repeat(40)}`);
  const cell = ccc.Cell.from({
    outPoint: { txHash: tx.hash(), index: 0 },
    cellOutput: tx.outputs[0],
    outputData: tx.outputsData[0],
  });
  return { file, tx, cell };
}
test('slots and marks accept both coordinate boundaries and repeated other positions', () => {
  const d = doc();
  d.photos = [photo(), photo('other', 'one.jpg'), photo('other', 'two.jpg')];
  assert.deepEqual(readDocument(d), d);
});
test('reopening a partial return keeps photo positions and repeated other slots correctly aligned', () => {
  const back = photo('back');
  const firstOther = photo('other', 'other-1.jpg');
  const secondOther = photo('other', 'other-2.jpg');
  assert.deepEqual(positionPhotos([back], ['front', 'back', 'screen']), [undefined, back, undefined]);
  assert.deepEqual(positionPhotos([back, firstOther, secondOther], ['other', 'front', 'back', 'other']), [
    firstOther,
    undefined,
    back,
    secondOther,
  ]);
});
for (const [label, value] of [
  ['fraction', 1.5],
  ['negative', -1],
  ['over limit', 1001],
  ['string', '12'],
  ['null', null],
] as const)
  test(`marks reject ${label} coordinates`, () => {
    const d = doc();
    d.photos = [photo()];
    (d.photos[0].marks[0] as unknown as Record<string, unknown>).x = value;
    assert.throws(() => readDocument(d), /integers/);
  });
test('photo schema rejects missing fields, unknown fields, bad slots, too many marks and long notes', () => {
  for (const bad of [
    { name: 'front.jpg', sha256: hash('11') },
    { ...photo(), slot: 'top' },
    { ...photo(), extra: true },
    { ...photo(), marks: Array(11).fill({ x: 1, y: 1, note: '' }) },
    { ...photo(), marks: [{ x: 1, y: 1, note: 'x'.repeat(201) }] },
    { ...photo(), marks: [{ x: 1, y: 1 }] },
    { ...photo(), marks: [{ x: 1, y: 1, note: '', extra: true }] },
  ])
    assert.throws(() => readDocument({ ...doc(), photos: [bad] }));
  assert.throws(() => readDocument({ ...doc(), kind: ['handover'] }));
});
test('only other can repeat and all positions share the six-photo limit', () => {
  assert.throws(() => readDocument({ ...doc(), photos: [photo(), photo('front', 'duplicate.jpg')] }));
  assert.throws(() =>
    readDocument({ ...doc(), photos: Array.from({ length: 7 }, (_, i) => photo('other', `${i}.jpg`)) }),
  );
  assert.equal(
    readDocument({ ...doc(), photos: Array.from({ length: 6 }, (_, i) => photo('other', `${i}.jpg`)) }).photos.length,
    6,
  );
});
test('documentDiff identifies the exact changed mark and mark text participates in the hash', () => {
  const before = { ...doc(), photos: [photo()] };
  const after = structuredClone(before);
  after.photos[0].marks[0].note = 'Changed';
  assert.deepEqual(documentDiff(before, after), ['photos.0.marks.0.note']);
  assert.notEqual(documentHash(before), documentHash(after));
  after.photos[0].marks[0].x = 100;
  assert.deepEqual(documentDiff(before, after), ['photos.0.marks.0.x', 'photos.0.marks.0.note']);
});
test('IndexedDB rental store survives reopening with photos, files, original drafts and transaction hashes', async () => {
  const factory = memoryIndexedDB();
  const store = await RentalStore.open(factory);
  const { file, cell } = fileFixture();
  const row = newRental();
  row.renterName = 'Renter';
  row.dueDate = '2026-12-31';
  row.privateNote = 'Private';
  row.files = [file];
  row.originals = [file];
  row.recordType = typeKey(cell);
  row.txHashes = [cell.outPoint.txHash];
  row.editor = { document: doc(), photos: [] };
  await store.put(row);
  store.close();
  const reopened = await RentalStore.open(factory);
  assert.deepEqual(await reopened.all(), [row]);
  assert.equal(originalDraft(row, file).hash, file.draftHash);
  reopened.close();
});
test('backup roundtrip verifies JPEG bytes, signed marks and private rental notes', async () => {
  const row = newRental();
  const data = `data:image/jpeg;base64,${btoa(String.fromCharCode(255, 216, 1, 255, 217))}`;
  const document = doc();
  document.photos = [{ ...photo(), sha256: await photoHash(data) }];
  row.editor = { document, photos: [{ name: 'front.jpg', data }] };
  row.privateNote = 'Shop only';
  assert.deepEqual(await decodeBackup(await encodeBackup([row])), [row]);
  const bad = structuredClone(row);
  bad.editor!.photos[0].data = `data:image/jpeg;base64,${btoa(String.fromCharCode(255, 216, 2, 255, 217))}`;
  await assert.rejects(readRental(bad));
});
test('unfinished local drafts preserve an empty camera name without inventing signed data', async () => {
  const row = newRental();
  const document = doc();
  document.item.name = '';
  row.editor = { document, photos: [] };
  assert.equal((await readRental(row)).editor!.document.item.name, '');
  assert.throws(() => documentHash(document), /item name/);
});
test('restore validates every item before an atomic write; corrupt backup leaves existing data intact', async () => {
  const store = await RentalStore.open(memoryIndexedDB());
  const existing = newRental();
  await store.put(existing);
  const incoming = newRental();
  const text = JSON.stringify({
    format: 'handover-log-backup-v1',
    rentals: [incoming, { ...incoming, id: 'bad', dueDate: '2026-02-30' }],
  });
  await assert.rejects(decodeBackup(text), /item 2/);
  assert.deepEqual(await store.all(), [existing]);
  await assert.rejects(store.putMany([incoming, { ...incoming, id: 'bad', txHashes: ['invalid'] }]));
  assert.deepEqual(await store.all(), [existing]);
});
test('restore never silently overwrites: identical, new, skip and keep-both choices', async () => {
  const existing = newRental();
  const changed = { ...existing, privateNote: 'A different copy' };
  const fresh = newRental();
  const plan = planRestore([existing], [changed, fresh]);
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.additions.length, 1);
  assert.deepEqual(restoreItems(plan, 'skip'), [fresh]);
  const both = restoreItems(plan, 'keep-both');
  assert.equal(both.length, 2);
  assert.notEqual(both[1].id, existing.id);
  assert.equal(both[1].privateNote, changed.privateNote);
  assert.equal(planRestore([existing], [structuredClone(existing)]).identical, 1);
});
test('backup rejects malformed, duplicate and credential-bearing items', async () => {
  for (const text of [
    '{',
    '{}',
    JSON.stringify({
      format: 'handover-log-backup-v1',
      rentals: [newRental(), { ...newRental(), privateKey: 'do not store' }],
    }),
  ])
    await assert.rejects(decodeBackup(text));
  const row = newRental();
  await assert.rejects(
    decodeBackup(JSON.stringify({ format: 'handover-log-backup-v1', rentals: [row, row] })),
    /duplicate/,
  );
  await assert.rejects(readRental({ ...row, state: 'returned' }), /Unexpected/);
  await assert.rejects(readRental({ ...row, editor: { document: doc(), photos: [], keys: 'forbidden' } }));
});
test('backup rejects an edited exchange and refuses to invent the missing original draft', async () => {
  const { file } = fileFixture();
  const row = newRental();
  row.files = [file];
  assert.throws(() => originalDraft(row, file), /missing/);
  file.draftHash = ZERO;
  await assert.rejects(readRental(row), /hash/);
});
test('rental grouping gives confirmed chain state priority and covers due/overdue, waiting, out and done', () => {
  const now = new Date(2026, 11, 30, 12);
  const row = newRental();
  row.dueDate = '2026-12-30';
  assert.equal(groupRental(row, 'out', now), 'Due today');
  row.dueDate = '2026-12-29';
  assert.equal(groupRental(row, 'out', now), 'Due today');
  row.dueDate = '2026-12-31';
  assert.equal(groupRental(row, 'out', now), 'Out on rent');
  assert.equal(groupRental(row, 'unknown', now), 'Drafts');
  assert.equal(groupRental(row, 'pending', now), 'Waiting for renter');
  for (const state of ['returned', 'closed', 'removed'] as const) assert.equal(groupRental(row, state, now), 'Done');
  assert.equal(dayKey(now), '2026-12-30');
  assert.equal(dueLabel('2026-12-30', now), 'Due today');
  assert.equal(dueLabel('2026-12-29', now), 'Overdue');
  assert.equal(dueLabel('', now), 'No return date');
  assert.equal(dueLabel('2026-12-31', now), 'Due 31/12/2026');
  assert.ok(validDue('2028-02-29'));
  assert.ok(!validDue('2026-02-29'));
  assert.ok(!validDue('2026-13-01'));
  assert.ok(!validDue('bad'));
  row.renterName = 'Alice';
  assert.ok(matchesSearch(row, ' ALICE '));
  assert.ok(!matchesSearch(row, 'other'));
});
test('file checker distinguishes chain match, not-yet-committed and the exact edited document path', async () => {
  const { file, tx } = fileFixture();
  const client = { getTransaction: async () => ({ transaction: tx, status: 'committed' }) } as unknown as ccc.Client;
  assert.equal(await verifyOnChain(client, deployment, file), 'Matches the record on chain');
  const offline = { getTransaction: async () => undefined } as unknown as ccc.Client;
  assert.equal(await verifyOnChain(offline, deployment, file), 'Not on chain yet');
  const original = structuredClone(file);
  file.document.checklist[0].note = 'Edited';
  assert.equal(await verifyOnChain(client, deployment, file, [original]), 'Edited: Body: note changed');
  await parseExchange(JSON.stringify(file)); // The chain comparison must detect edits even when the file parses.
});
test('saved transaction hashes alone cannot establish that a rental is returned', async () => {
  const { file, cell } = fileFixture();
  const row = newRental();
  row.files = [file];
  row.txHashes = [cell.outPoint.txHash];
  row.recordType = typeKey(cell);
  const client = { getTransaction: async () => undefined } as unknown as ccc.Client;
  assert.equal((await inspectRental(client, deployment, row, [])).state, 'pending');
  const live = { getTransaction: async () => undefined, getCellLive: async () => cell } as unknown as ccc.Client;
  const view = await inspectRental(live, deployment, row, [cell]);
  assert.equal(view.state, 'out');
  assert.equal(view.cell, cell);
});
test('pending submission wins over an older live cell; only a node rejection allows rebuilding', async () => {
  const { file, cell } = fileFixture();
  const row = newRental();
  row.files = [file];
  row.txHashes = [hash('dd')];
  row.recordType = typeKey(cell);
  const pending = {
    getTransaction: async () => ({ status: 'pending' }),
    getCellLive: async () => cell,
  } as unknown as ccc.Client;
  assert.equal((await inspectRental(pending, deployment, row, [cell])).state, 'pending');
  const rejected = { getTransaction: async () => ({ status: 'rejected' }) } as unknown as ccc.Client;
  const view = await inspectRental(rejected, deployment, row, []);
  assert.equal(view.state, 'unknown');
  assert.equal(view.retryAllowed, true);
  const edited = structuredClone(row);
  edited.files[0].document.note = 'Edited after preparation';
  await assert.rejects(readRental(edited), /document differs/);
});
test('wallet popup and blur errors give the extension guidance', () => {
  for (const message of ['Cannot read properties of null (reading blur)', 'popup blocked', 'window could not open'])
    assert.match(readableError(new Error(message)), /Turn off popup-blocking extensions for this site/);
});
test('fresh node cells override a stale indexer after a return', async () => {
  const { file, cell, tx } = fileFixture();
  const returnedTx = tx.clone();
  returnedTx.outputsData[0] = encodeData({
    state: 2,
    handoverHash: documentHash(file.document),
    closingHash: hash('dd'),
  });
  const returned = ccc.Cell.from({
    outPoint: { txHash: returnedTx.hash(), index: 0 },
    cellOutput: returnedTx.outputs[0],
    outputData: returnedTx.outputsData[0],
  });
  const row = newRental();
  row.files = [file];
  row.recordType = typeKey(cell);
  row.txHashes = [returnedTx.hash()];
  const client = {
    getCellLive: async (point: ccc.OutPointLike) => (point.txHash === returnedTx.hash() ? returned : undefined),
    getTransaction: async (hash: string) =>
      hash === returnedTx.hash() ? { status: 'committed', transaction: returnedTx } : undefined,
    getCell: async () => undefined,
  } as unknown as ccc.Client;
  const view = await inspectRental(client, deployment, row, [cell]);
  assert.equal(view.state, 'returned');
  assert.equal(view.cell, returned);
});
test('UI source is English-only and avoids language branches and HTML injection', async () => {
  const root = new URL('../', import.meta.url);
  const files = [
    'index.html',
    'deploy.html',
    ...(await readdir(new URL('src/', root))).filter((n) => n.endsWith('.ts')).map((n) => `src/${n}`),
  ];
  for (const file of files) {
    const text = await readFile(new URL(file, root), 'utf8');
    assert.doesNotMatch(
      text,
      /[\u00c0-\u00c3\u00c8-\u00ca\u00cc\u00cd\u00d2-\u00d5\u00d9\u00da\u00dd\u00e0-\u00e3\u00e8-\u00ea\u00ec\u00ed\u00f2-\u00f5\u00f9\u00fa\u00fd\u0102\u0103\u0110\u0111\u0128\u0129\u0168\u0169\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9]/u,
      file,
    );
    assert.doesNotMatch(text, /setUiLanguage|\btr\s*\(|data-i18n|VI\s*\/\s*EN|innerHTML|\.confirm\(/, file);
    if (file.endsWith('.html')) assert.match(text, /lang="en"/);
  }
});
