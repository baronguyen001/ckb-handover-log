import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { ccc } from '@ckb-ccc/ccc';
import { setup, fund, commit } from './devnet-support.mjs';
import { documentHash, photoHash } from '../src/document.ts';
import {
  buildHandover,
  buildReturn,
  buildClose,
  buildRemove,
  decodeData,
  encodeData,
  signFrozen,
  listRecords,
  PLAIN_CELLS,
} from '../src/record.ts';
import { makeExchange, parseExchange, renterSign, saveDraft, shopSign } from '../src/exchange.ts';
const { client, deployment } = await setup(process.argv.filter((a) => a !== '--')[2]);
const shop = new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(randomBytes(32)));
const renter = new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(randomBytes(32)));
await fund(client, await shop.getRecommendedAddress());
await fund(client, await renter.getRecommendedAddress());
const s = (await shop.getRecommendedAddressObj()).script;
const r = (await renter.getRecommendedAddressObj()).script;
const photoData = `data:image/jpeg;base64,${btoa(String.fromCharCode(255, 216, 1, 255, 217))}`;
const photoDigest = await photoHash(photoData);
let checks = 0;
const check = (ok, label) => {
  assert.ok(ok, label);
  checks++;
  console.log(`ok ${label}`);
};
const doc = (kind = 'handover', handoverHash) => ({
  v: 1,
  kind,
  salt: ccc.hexFrom(randomBytes(32)),
  item: { name: 'Camera', serial: 'LOCAL-01' },
  checklist: [{ label: 'Lens', ok: true, note: '' }],
  photos: [
    { name: 'lens.jpg', slot: 'lens', sha256: photoDigest, marks: [{ x: 250, y: 600, note: 'Existing scratch' }] },
  ],
  note: 'Local test',
  createdAt: new Date().toISOString(),
  ...(kind === 'handover' ? {} : { handoverHash }),
});
async function both(tx, document) {
  const file = makeExchange(
    tx,
    document,
    [{ name: 'lens.jpg', data: photoData }],
    await shop.getRecommendedAddress(),
    await renter.getRecommendedAddress(),
  );
  const saved = saveDraft(file);
  const imported = await parseExchange(JSON.stringify(file));
  const renterSigned = await renterSign(renter, deployment, imported);
  const returned = await parseExchange(JSON.stringify(renterSigned));
  const signed = await shopSign(shop, returned, saved);
  check(signed.hash() === tx.hash(), 'hash unchanged after two signatures and file round trips');
  return signed;
}
const current = async (type) => (await listRecords(client, deployment, s)).find((c) => c.cellOutput.type.eq(type));
async function reject(tx, code, label) {
  let reason = '';
  try {
    await client.sendTransaction(tx);
  } catch (error) {
    reason = `${error.message} ${JSON.stringify(error.data ?? '')}`;
  }
  if (!new RegExp(`error code ${code}\\b`).test(reason)) console.log(reason.slice(0, 1000));
  check(new RegExp(`error code ${code}\\b`).test(reason), `${label} (${code})`);
}
const handover = doc();
const create = await buildHandover(shop, deployment, handover, r);
const type = create.outputs.find((o) => o.type).type;
await commit(client, await both(create, handover));
let cell = await current(type);
check(cell && decodeData(cell.outputData).state === 1, 'handover OUT');
// Invalid transactions bypass frontend guards to exercise contract validation.
const missing = await buildClose(shop, deployment, cell, doc('close', documentHash(handover)));
missing.outputsData[0] = encodeData({ ...decodeData(missing.outputsData[0]), state: 2 });
await reject(await signFrozen(shop, missing), 17, 'shop-only return rejected');
const changed = await buildClose(shop, deployment, cell, doc('close', documentHash(handover)));
changed.outputsData[0] = encodeData({
  ...decodeData(changed.outputsData[0]),
  handoverHash: ccc.hexFrom(randomBytes(32)),
});
await reject(await signFrozen(shop, changed), 19, 'changed handover hash rejected');
const removeOpen = ccc.Transaction.from({ cellDeps: [deployment.vm.cellDep, deployment.handover.cellDep] });
removeOpen.addInput(cell);
await removeOpen.completeFeeBy(shop, undefined, PLAIN_CELLS);
await reject(await signFrozen(shop, removeOpen), 21, 'OUT removal rejected');
const returned = doc('return', documentHash(handover));
await commit(client, await both(await buildReturn(shop, deployment, cell, returned, r), returned));
cell = await current(type);
check(decodeData(cell.outputData).state === 2, 'return RETURNED');
await commit(client, await signFrozen(shop, await buildRemove(shop, deployment, cell)));
check(!(await current(type)), 'remove RETURNED');
const second = doc();
const create2 = await buildHandover(shop, deployment, second, r);
const type2 = create2.outputs.find((o) => o.type).type;
await commit(client, await both(create2, second));
cell = await current(type2);
check(decodeData(cell.outputData).state === 1, 'second handover OUT');
await commit(
  client,
  await signFrozen(shop, await buildClose(shop, deployment, cell, doc('close', documentHash(second)))),
);
cell = await current(type2);
check(decodeData(cell.outputData).state === 3, 'close CLOSED_BY_SHOP');
await commit(client, await signFrozen(shop, await buildRemove(shop, deployment, cell)));
check(!(await current(type2)), 'remove CLOSED_BY_SHOP');
console.log(`${checks} devnet checks passed`);
process.exit(0);
