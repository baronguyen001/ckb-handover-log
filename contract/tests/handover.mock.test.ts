import { hexFrom, Transaction, hashTypeToBytes, hashTypeId } from '@ckb-ccc/core';
import { readFileSync } from 'fs';
import { Resource, Verifier, DEFAULT_SCRIPT_ALWAYS_SUCCESS, DEFAULT_SCRIPT_CKB_JS_VM } from 'ckb-testtool';

type RecordCell = { id?: number; state?: number; handover?: number; closing?: number; size?: number; version?: number; lock?: 'shop' | 'renter' | 'other' };
type Options = { inputs?: RecordCell[]; outputs?: (RecordCell | null)[]; shop?: boolean; renter?: boolean; wrongId?: boolean; argsLength?: number; sameParty?: boolean };

function build(options: Options = {}) {
  const { inputs = [], outputs = [], shop = true, renter = true, wrongId = false, argsLength = 131, sameParty = false } = options;
  const resource = Resource.default();
  const tx = Transaction.default();
  const vm = resource.deployCell(hexFrom(readFileSync(DEFAULT_SCRIPT_CKB_JS_VM)), tx, false);
  const shopLock = resource.deployCell(hexFrom(readFileSync(DEFAULT_SCRIPT_ALWAYS_SUCCESS)), tx, false);
  const renterLock = shopLock.clone(); renterLock.args = '0x01';
  const otherLock = shopLock.clone(); otherLock.args = '0x02';
  const locks = { shop: shopLock, renter: renterLock, other: otherLock };
  const contract = resource.deployCell(hexFrom(readFileSync('dist/handover.bc')), tx, false);
  if (shop) tx.inputs.push(Resource.createCellInput(resource.mockCell(shopLock)));
  if (renter) tx.inputs.push(Resource.createCellInput(resource.mockCell(renterLock)));
  if (!tx.inputs.length && !inputs.length) tx.inputs.push(Resource.createCellInput(resource.mockCell(otherLock)));
  const prefix = '0x0000' + contract.codeHash.slice(2) + hexFrom(hashTypeToBytes(contract.hashType)).slice(2);
  const makeType = (item: RecordCell) => {
    const type = vm.clone();
    let id = '0x' + (item.id ?? 1).toString(16).padStart(64, '0');
    if (!inputs.some((i) => (i.id ?? 1) === (item.id ?? 1)) && !wrongId) {
      id = hashTypeId(tx.inputs[0], outputs.findIndex((o) => o && (o.id ?? 1) === (item.id ?? 1)));
    }
    type.args = hexFrom((prefix + id.slice(2) + shopLock.hash().slice(2) + (sameParty ? shopLock : renterLock).hash().slice(2)).padEnd(2 + argsLength * 2, '0').slice(0, 2 + argsLength * 2));
    return type;
  };
  const data = (item: RecordCell) => {
    const bytes = new Uint8Array(item.size ?? 66);
    if (bytes.length > 0) bytes[0] = item.version ?? 1;
    if (bytes.length > 1) bytes[1] = item.state ?? 1;
    if (bytes.length > 2) bytes[2] = item.handover ?? 1;
    if (bytes.length > 34) bytes[34] = item.closing ?? 0;
    return hexFrom(bytes);
  };
  for (const item of inputs) tx.inputs.push(Resource.createCellInput(resource.mockCell(locks[item.lock ?? 'other'], makeType(item), data(item))));
  for (const item of outputs) {
    tx.outputs.push(Resource.createCellOutput(item ? locks[item.lock ?? 'shop'] : shopLock, item ? makeType(item) : undefined));
    tx.outputsData.push(item ? data(item) : '0x');
  }
  return Verifier.from(resource, tx);
}
const out = { state: 1 }, returned = { state: 2, closing: 1 }, closed = { state: 3, closing: 1 };

describe('handover type script', () => {
  test('creates a record', async () => { await build({ outputs: [out] }).verifySuccess(); });
  test('creates at a nonzero output index', async () => { await build({ outputs: [null, out] }).verifySuccess(); });
  test('returns a record', async () => { await build({ inputs: [out], outputs: [returned] }).verifySuccess(); });
  test('closes without renter', async () => { await build({ inputs: [out], outputs: [closed], renter: false }).verifySuccess(); });
  test.each([returned, closed])('removes a completed record', async (record) => { await build({ inputs: [record], renter: false }).verifySuccess(); });
  test.each([130, 132])('rejects args length %i', async (argsLength) => { await build({ outputs: [out], argsLength }).verifyFailure(10); });
  test('rejects identical parties', async () => { await build({ outputs: [out], sameParty: true }).verifyFailure(10); });
  test('rejects duplicate records before data', async () => { await build({ outputs: [{ size: 1 }, out] }).verifyFailure(11); });
  test.each([{ size: 65 }, { version: 2 }, { state: 0 }, { state: 4 }])('rejects invalid data', async (record) => { await build({ outputs: [record] }).verifyFailure(12); });
  test('checks removed input data', async () => { await build({ inputs: [{ size: 1 }] }).verifyFailure(12); });
  test.each([{ state: 2 }, { handover: 0 }, { closing: 1 }])('rejects unclean creation', async (record) => { await build({ outputs: [record], wrongId: true }).verifyFailure(13); });
  test('rejects wrong id', async () => { await build({ outputs: [out], wrongId: true }).verifyFailure(14); });
  test.each([[1, 1], [2, 1], [2, 2], [2, 3], [3, 1], [3, 2], [3, 3]])('rejects transition %i to %i', async (a, b) => { await build({ inputs: [{ state: a }], outputs: [{ state: b }] }).verifyFailure(15); });
  test.each([
    ['create', { outputs: [out], shop: false }],
    ['return', { inputs: [out], outputs: [returned], shop: false }],
    ['close', { inputs: [out], outputs: [closed], shop: false }],
    ['remove', { inputs: [returned], shop: false }],
  ] as [string, Options][])('requires shop for %s', async (_, options) => { await build(options).verifyFailure(16); });
  test.each([
    ['create', { outputs: [out], renter: false }],
    ['return', { inputs: [out], outputs: [returned], renter: false }],
  ] as [string, Options][])('requires renter for %s', async (_, options) => { await build(options).verifyFailure(17); });
  test('rejects output lock change', async () => { await build({ inputs: [out], outputs: [{ ...returned, lock: 'other' }] }).verifyFailure(18); });
  test('rejects changed handover hash', async () => { await build({ inputs: [out], outputs: [{ ...returned, handover: 2 }] }).verifyFailure(19); });
  test('requires closing hash', async () => { await build({ inputs: [out], outputs: [{ state: 2 }] }).verifyFailure(20); });
  test('cannot remove an open record', async () => { await build({ inputs: [out] }).verifyFailure(21); });
  test('updates two records with distinct ids', async () => { await build({ inputs: [out, { ...out, id: 2 }], outputs: [returned, { ...closed, id: 2 }] }).verifySuccess(); });
});
