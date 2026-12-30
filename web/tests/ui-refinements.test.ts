import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ccc } from '@ckb-ccc/ccc';
import { documentDiff, documentHash, photoHash, type Document, type PhotoInfo } from '../src/document.ts';
import {
  DEFAULT_ITEMS,
  followUpChecklist,
  freshChecklist,
  uncheckedWithoutNotes,
  checklistAcknowledgement,
} from '../src/checklist.ts';
import { conditionChanges, describeDocumentChanges, slotLabel } from '../src/condition-changes.ts';
import { groupRental } from '../src/rentals.ts';
import { newRental } from '../src/store.ts';
import { makeExchange, parseExchange } from '../src/exchange.ts';
import { prepareFile } from '../src/prepare.ts';
import { isDone, isEditingReturn, recordedMessage } from '../src/action-state.ts';
import { shortAddress } from '../src/wallet-panel.ts';
import { editedFilePreview, friendlyFileIssue, verificationKind } from '../src/verification-result.ts';
import type { App } from '../src/app-state.ts';

const hash = (byte: string): ccc.Hex => `0x${byte.repeat(32)}`;
const photo = (slot: PhotoInfo['slot'] = 'front'): PhotoInfo => ({
  name: `${slot}.jpg`,
  slot,
  sha256: hash('11'),
  marks: [{ x: 200, y: 300, note: 'Existing scratch' }],
});
function doc(): Document {
  return {
    v: 1,
    kind: 'handover',
    salt: hash('22'),
    item: { name: 'Camera', serial: 'A1' },
    checklist: [{ label: 'Lens', ok: true, note: 'Checked at pickup' }],
    photos: [photo()],
    note: '',
    createdAt: '2026-12-30T12:00:00.000Z',
  };
}
function exchange(document = doc()) {
  const tx = ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: hash('33'), index: 0 } }] });
  return makeExchange(tx, document, [], `ckt1${'a'.repeat(40)}`, `ckt1${'b'.repeat(40)}`);
}
test('new pickup and return checklists start unchecked, retain labels and clear pickup notes', () => {
  const pickup = doc().checklist;
  const original = structuredClone(pickup);
  assert.deepEqual(freshChecklist(pickup), [{ label: 'Lens', ok: false, note: '' }]);
  assert.deepEqual(pickup, original);
  const defaults = freshChecklist(DEFAULT_ITEMS.map((label) => ({ label })));
  assert.equal(defaults.length, 7);
  assert.ok(defaults.every((item) => !item.ok && item.note === ''));
});
test('only unchecked items without a meaningful note require issue acknowledgement', () => {
  assert.deepEqual(
    uncheckedWithoutNotes([
      { label: 'Body', ok: false, note: '' },
      { label: 'Screen', ok: false, note: '  ' },
      { label: 'Lens', ok: false, note: 'Scratch recorded' },
      { label: 'Battery', ok: true, note: '' },
    ]),
    ['Body', 'Screen'],
  );
});
test('preparing unchecked items asks inline before requesting a wallet, and consent is tied to the checklist', async () => {
  const draft = { document: doc(), photos: [] };
  draft.document.checklist = freshChecklist(draft.document.checklist);
  let walletRequests = 0;
  let confirmation: { body: string; work: () => Promise<void> } | undefined;
  const app = {
    active: newRental(),
    deployment: {},
    save: async () => {},
    editor: { read: async () => structuredClone(draft) },
    signer: async () => {
      walletRequests++;
      throw new Error('Test wallet boundary');
    },
    confirmAction: (_title: string, body: string, _label: string, work: () => Promise<void>) => {
      confirmation = { body, work };
    },
  } as unknown as App;
  await prepareFile(app);
  assert.equal(walletRequests, 0);
  assert.match(confirmation!.body, /Lens/);
  assert.match(confirmation!.body, /recorded as "Issue"/);
  const first = confirmation!;
  draft.document.checklist.push({ label: 'Charger', ok: false, note: '' });
  await first.work();
  assert.equal(walletRequests, 0);
  assert.match(confirmation!.body, /Charger/);
  await assert.rejects(confirmation!.work(), /Test wallet boundary/);
  assert.equal(walletRequests, 1);
  assert.ok(draft.document.checklist.every((row) => !row.ok));
});
test('a closing note never claims that the shop checked the camera', () => {
  assert.deepEqual(followUpChecklist('close', doc().checklist), []);
  assert.deepEqual(conditionChanges(doc(), { ...doc(), kind: 'close', checklist: [], photos: [] }), [
    'Closed without the renter. No return condition was agreed.',
  ]);
  assert.ok(followUpChecklist('return', doc().checklist).every((row) => !row.ok));
});
test('adding a note or checking an item changes its acknowledgement fingerprint', () => {
  const rows = freshChecklist(doc().checklist);
  const first = checklistAcknowledgement(rows);
  rows[0].note = 'Issue checked with renter';
  assert.notEqual(checklistAcknowledgement(rows), first);
  rows[0].ok = true;
  assert.deepEqual(uncheckedWithoutNotes(rows), []);
});
test('only a prepared exchange moves a local draft to Waiting for renter', () => {
  const row = newRental();
  row.editor = { document: doc(), photos: [] };
  assert.equal(groupRental(row, 'unknown'), 'Drafts');
  row.files = [exchange()];
  assert.equal(groupRental(row, 'unknown'), 'Waiting for renter');
  assert.equal(groupRental(row, 'out'), 'Out on rent');
  assert.equal(groupRental(row, 'returned'), 'Done');
  row.files = [];
  row.recordType = 'known chain reference';
  assert.equal(groupRental(row, 'unknown'), 'Waiting for renter');
  row.txHashes = [hash('12')];
  assert.equal(groupRental(row, 'unknown'), 'Status not checked');
  assert.equal(groupRental(row, 'returned'), 'Done');
});
test('edited file paths become photo, mark, checklist and serial descriptions', () => {
  const before = doc();
  before.photos.push(photo('back'));
  const after = structuredClone(before);
  after.photos[0].marks[0].note = 'Changed';
  after.photos[1].sha256 = hash('44');
  after.checklist[0].note = 'Changed';
  after.item.serial = 'A2';
  assert.deepEqual(
    describeDocumentChanges(
      ['photos.0.marks.0.note', 'photos.1.sha256', 'checklist.0.note', 'item.serial'],
      before,
      after,
    ),
    ['Front photo, mark 1: note changed', 'Back photo was edited', 'Lens: note changed', 'Serial number changed'],
  );
  assert.ok(
    describeDocumentChanges(documentDiff(before, after), before, after).every(
      (text) => !/photos\.|checklist\.|item\./.test(text),
    ),
  );
});
test('mark movement is deduplicated and every other path gets readable wording', () => {
  const before = doc();
  const after = structuredClone(before);
  after.photos[0].marks.push({ x: 400, y: 500, note: '' });
  assert.deepEqual(
    describeDocumentChanges(['photos.0.marks.0.x', 'photos.0.marks.0.y', 'photos.0.marks.1'], before, after),
    ['Front photo, mark 1: position changed', 'Front photo, mark 2 was added'],
  );
  const messages = describeDocumentChanges(
    ['kind', 'salt', 'createdAt', 'handoverHash', 'v', 'photos', 'checklist', 'unknown.deep.path'],
    before,
    after,
  );
  assert.ok(messages.every((message) => !message.includes('.')));
});
test('What changed lists checklist differences and newly recorded marks', () => {
  const before = doc();
  const after = structuredClone(before);
  after.checklist[0].ok = false;
  after.checklist[0].note = 'Small scratch';
  after.photos[0].marks.push({ x: 600, y: 700, note: 'New scratch' });
  assert.deepEqual(conditionChanges(before, after), [
    'Lens: Checked at pickup; Issue at return.',
    'Lens: note changed from Checked at pickup to Small scratch.',
    'Front photo, mark 2: newly recorded · New scratch.',
  ]);
});
test('What changed ignores fresh photo bytes, action, time and document identity when condition is unchanged', () => {
  const before = doc();
  const after = structuredClone(before);
  after.kind = 'return';
  after.salt = hash('55');
  after.createdAt = '2026-12-31T12:00:00.000Z';
  after.handoverHash = documentHash(before);
  after.photos[0].sha256 = hash('66');
  after.photos[0].name = 'new-return.jpg';
  assert.deepEqual(conditionChanges(before, after), []);
});
test('What changed works without photos and matches repeated other-photo positions separately', () => {
  const before = doc();
  const after = structuredClone(before);
  before.photos = [];
  after.photos = [];
  after.checklist[0].note = '';
  assert.deepEqual(conditionChanges(before, after), ['Lens: note changed from Checked at pickup to no note.']);
  before.photos = [photo('other'), { ...photo('other'), name: 'second.jpg', marks: [] }];
  after.photos = structuredClone(before.photos);
  after.checklist = structuredClone(before.checklist);
  after.photos[1].marks.push({ x: 200, y: 300, note: 'Second photo only' });
  assert.deepEqual(conditionChanges(before, after), ['Other photo, mark 1: newly recorded · Second photo only.']);
});
test('edited photo preview keeps original document hashes and the normal exchange parser still refuses it', async () => {
  const jpeg = (byte: number) => `data:image/jpeg;base64,${btoa(String.fromCharCode(255, 216, byte, 255, 217))}`;
  const document = doc();
  document.photos = [{ ...photo('back'), sha256: await photoHash(jpeg(1)) }];
  const file = exchange(document);
  file.photos = [{ name: 'back.jpg', data: jpeg(2) }];
  const body = JSON.stringify(file);
  await assert.rejects(parseExchange(body), /Photo changed/);
  const preview = await editedFilePreview(new File([body], 'edited.json', { type: 'application/json' }));
  assert.deepEqual(preview!.document, document);
  assert.equal(preview!.photos[0].data, jpeg(2));
  assert.equal(
    friendlyFileIssue(new Error('Photo changed: back.jpg'), preview!.document),
    'Edited: Back photo was edited',
  );
  await assert.rejects(parseExchange(JSON.stringify(preview)), /Photo changed/);
});
test('verification results have distinct match, edited and not-yet-on-chain states', () => {
  assert.equal(verificationKind('Matches the record on chain'), 'match');
  assert.equal(verificationKind('Edited: Front photo was edited'), 'edited');
  assert.equal(verificationKind('Not on chain yet'), 'pending');
  assert.equal(verificationKind('Chain check unavailable'), 'neutral');
});
test('completed records are read-only, return editing has its own action state, and success text is specific', () => {
  for (const state of ['returned', 'closed', 'removed'] as const) {
    assert.ok(isDone(state));
    assert.ok(!isEditingReturn('return', state));
  }
  assert.ok(isEditingReturn('return', 'out'));
  assert.ok(isEditingReturn('close', 'out'));
  assert.ok(!isEditingReturn('close', 'closed'));
  assert.ok(!isEditingReturn('handover', 'out'));
  assert.equal(recordedMessage('handover'), 'Pickup recorded on chain. Both of you should keep the signed file.');
  assert.equal(recordedMessage('return'), 'Return recorded on chain. Both of you should keep the signed file.');
  assert.equal(recordedMessage('close'), 'Record closed by the shop. The renter did not sign.');
  assert.equal(recordedMessage('remove'), 'Record removed. The CKB is back in your wallet.');
});
test('wallet labels use the first eight and last six characters; photo labels start with a capital', () => {
  assert.equal(shortAddress('ckt1abcd1234567890uvwxyz'), 'ckt1abcd...uvwxyz');
  for (const slot of ['front', 'back', 'screen', 'lens', 'accessories', 'other'])
    assert.match(slotLabel(slot), /^[A-Z][a-z]+$/);
});
