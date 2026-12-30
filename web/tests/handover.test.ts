import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ccc } from '@ckb-ccc/ccc';
import {
  canonical,
  documentHash,
  documentDiff,
  photoHash,
  verifyPhotos,
  readDocument,
  type Document,
} from '../src/document.ts';
import {
  buildHandover,
  buildReturn,
  buildClose,
  buildRemove,
  checkRenter,
  checkShopDraft,
  decodeData,
  encodeData,
  freshInputs,
  recordArgs,
  recordType,
  prepareRenter,
  requireConsentLock,
  signFrozen,
  snapshot,
  ZERO,
  PLAIN_CELLS,
  type Deployment,
} from '../src/record.ts';
import { makeExchange, parseExchange, transaction, renterSign, shopSign, saveDraft } from '../src/exchange.ts';
import { readDeployment } from '../src/config.ts';
import config from '../src/deployment.testnet.json' with { type: 'json' };
const hash = (b: string): ccc.Hex => `0x${b.repeat(32)}`;
const dep = (b: string): ccc.CellDepLike => ({ outPoint: { txHash: hash(b), index: 0 }, depType: 'code' });
const deployment: Deployment = {
  network: 'testnet',
  vm: { codeHash: hash('33'), hashType: 'type', cellDep: dep('44') },
  handover: { codeHash: hash('55'), hashType: 'data1', cellDep: dep('66') },
};
function doc(kind: Document['kind'] = 'handover', handoverHash?: string): Document {
  return {
    v: 1,
    kind,
    salt: hash('77'),
    item: { name: 'Camera', serial: 'A1' },
    checklist: [{ label: 'Lens', ok: true, note: '' }],
    photos: [],
    note: '',
    createdAt: '2026-12-30T00:00:00.000Z',
    ...(kind === 'handover' ? {} : { handoverHash }),
  };
}
type Filter = Parameters<ccc.Signer['findCells']>[0];
class FakeClient {
  addressPrefix = 'ckt';
  cells: ccc.Cell[] = [];
  filters: Filter[] = [];
  liveCalls = 0;
  async getFeeRate() {
    return 1000n;
  }
  async getCellDeps(infos: ccc.CellDepInfo[]) {
    return infos.map((i) => ccc.CellDep.from(i.cellDep));
  }
  async getKnownScript(kind: ccc.KnownScript) {
    return {
      codeHash:
        kind === ccc.KnownScript.Secp256k1Blake160
          ? hash('11')
          : kind === ccc.KnownScript.JoyId
            ? hash('aa')
            : hash('22'),
      hashType: 'type' as const,
      cellDeps: [{ cellDep: dep('88') }],
    };
  }
  async getCell(p: ccc.OutPointLike) {
    return this.cells.find((c) => c.outPoint.eq(p));
  }
  async getCellLive(p: ccc.OutPointLike) {
    this.liveCalls++;
    return this.getCell(p);
  }
  async *findCells(key: ccc.ClientIndexerSearchKeyLike) {
    const f = key.filter ?? {};
    this.filters.push(f);
    for (const c of this.cells) {
      if (!c.cellOutput.lock.eq(key.script)) continue;
      if (f.scriptLenRange && c.cellOutput.type) continue;
      if (f.outputDataLenRange && c.outputData !== '0x') continue;
      yield c;
    }
  }
}
class TestSigner extends ccc.SignerCkbPrivateKey {
  override async getAddressObjs() {
    return [await this.getRecommendedAddressObj()];
  }
}
let next = 1;
function cell(lock: ccc.Script, type?: ccc.Script, data: ccc.Hex = '0x', capacity = 2000_00000000n) {
  return ccc.Cell.from({
    outPoint: { txHash: hash((next++ % 250).toString(16).padStart(2, '0')), index: 0 },
    cellOutput: { lock, type, capacity },
    outputData: data,
  });
}
async function fixture() {
  const fake = new FakeClient();
  const client = fake as unknown as ccc.Client;
  const shop = new TestSigner(client, ccc.hexFrom(randomBytes(32)));
  const renter = new TestSigner(client, ccc.hexFrom(randomBytes(32)));
  const s = (await shop.getRecommendedAddressObj()).script;
  const r = (await renter.getRecommendedAddressObj()).script;
  fake.cells.push(cell(s), cell(s), cell(r));
  const document = doc();
  const tx = await buildHandover(shop, deployment, document, r);
  const check = () => checkRenter(renter, deployment, tx, document, 'handover', s, r);
  return { fake, client, shop, renter, s, r, document, tx, check };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function previous(f: Fixture, state: 1 | 2 | 3 = 1) {
  const i = f.tx.outputs.findIndex((o) => o.type);
  const o = f.tx.outputs[i];
  const data = decodeData(f.tx.outputsData[i]);
  data.state = state;
  if (state !== 1) data.closingHash = hash('99');
  const c = cell(o.lock, o.type, encodeData(data), o.capacity);
  f.fake.cells.push(c);
  return c;
}
test('canonical JSON sorts nested keys and hashes UTF-8', () => {
  assert.equal(canonical({ z: 'Hà Nội', a: [{ b: 2, a: true }] }), '{"a":[{"a":true,"b":2}],"z":"Hà Nội"}');
  const d = doc();
  assert.equal(documentHash(d), documentHash(Object.fromEntries(Object.entries(d).reverse()) as Document));
  assert.equal(documentHash(d), ccc.hashCkb(new TextEncoder().encode(canonical(d))));
  assert.throws(() => canonical({ x: undefined }));
  assert.throws(() => canonical(NaN));
});
test('document schema refuses unsupported fields and malformed values', () => {
  for (const bad of [
    { ...doc(), salt: '0x01' },
    { ...doc(), extra: 1 },
    { ...doc(), checklist: [{ label: 'x', ok: 1, note: '' }] },
    { ...doc(), photos: Array(7).fill({ name: 'x', sha256: hash('11') }) },
  ])
    assert.throws(() => readDocument(bad));
});
test('one image byte change identifies the photo and checklist diff identifies the item', async () => {
  const image = (b: number) => `data:image/jpeg;base64,${btoa(String.fromCharCode(255, 216, b, 255, 217))}`;
  const p = { name: 'lens.jpg', data: image(1) };
  const d = doc();
  d.photos = [{ name: p.name, slot: 'lens', sha256: await photoHash(p.data), marks: [] }];
  assert.deepEqual(await verifyPhotos(d, [p]), []);
  assert.deepEqual(await verifyPhotos(d, [{ ...p, data: image(2) }]), ['Photo changed: lens.jpg']);
  assert.deepEqual(documentDiff(d, { ...d, checklist: [{ ...d.checklist[0], note: 'scratch' }] }), [
    'checklist.0.note',
  ]);
});
test('record data is 66 bytes and type args are 131 bytes with completed Type ID', async () => {
  const f = await fixture();
  const i = f.tx.outputs.findIndex((o) => o.type);
  const t = f.tx.outputs[i].type!;
  assert.equal(ccc.bytesFrom(t.args).length, 131);
  assert.equal(ccc.bytesFrom(f.tx.outputsData[i]).length, 66);
  assert.deepEqual(recordArgs(deployment, t), {
    id: ccc.hashTypeId(f.tx.inputs[0], i),
    shop: f.s.hash(),
    renter: f.r.hash(),
  });
  assert.deepEqual(decodeData(f.tx.outputsData[i]), {
    state: 1,
    handoverHash: documentHash(f.document),
    closingHash: ZERO,
  });
  assert.throws(() => recordType(deployment, ZERO, f.s.hash(), f.s.hash()));
  assert.throws(() => decodeData('0x00'));
});
test('handover prepares and funds both wallets, uses only PLAIN_CELLS', async () => {
  const f = await fixture();
  await f.check();
  assert.equal(f.tx.inputs.length, 2);
  assert.equal(f.tx.outputs.length, 3);
  assert.ok((await f.tx.getFee(f.client)) >= f.tx.estimateFee(1000n));
  for (const lock of [f.s, f.r]) {
    const i = await f.tx.findInputIndexByLock(lock, f.client);
    assert.equal(ccc.bytesFrom(f.tx.getWitnessArgs(i!)!.lock!).length, 65);
  }
  for (const d of [dep('44'), dep('66'), dep('88')]) assert.ok(f.tx.cellDeps.some((a) => a.eq(d)));
  assert.ok(f.fake.filters.every((f) => JSON.stringify(f) === JSON.stringify(PLAIN_CELLS)));
});
test('return preserves identity and handover hash', async () => {
  const f = await fixture();
  const c = await previous(f);
  const d = doc('return', documentHash(f.document));
  const tx = await buildReturn(f.shop, deployment, c, d, f.r);
  await checkRenter(f.renter, deployment, tx, d, 'return', f.s, f.r);
  assert.ok(tx.outputs[0].type!.eq(c.cellOutput.type!));
  assert.equal(tx.outputs[0].capacity, c.cellOutput.capacity);
  assert.deepEqual(decodeData(tx.outputsData[0]), {
    state: 2,
    handoverHash: documentHash(f.document),
    closingHash: documentHash(d),
  });
});
test('close requires only shop; remove releases closed capacity; OUT removal refused', async () => {
  const f = await fixture();
  const c = await previous(f);
  const tx = await buildClose(f.shop, deployment, c, doc('close', documentHash(f.document)));
  assert.equal(decodeData(tx.outputsData[0]).state, 3);
  assert.ok(tx.inputs.every((i) => i.cellOutput!.lock.eq(f.s)));
  const closed = await previous(f, 3);
  const remove = await buildRemove(f.shop, deployment, closed);
  assert.ok(remove.outputs.every((o) => !o.type));
  assert.equal(remove.getOutputsCapacity() + (await remove.getFee(f.client)), closed.cellOutput.capacity);
  await assert.rejects(buildRemove(f.shop, deployment, c), /not allowed/);
  await assert.rejects(buildClose(f.shop, deployment, closed, doc('close', documentHash(f.document))), /not allowed/);
});
test('file export/import between both signatures preserves transaction hash and renter witness', async () => {
  const f = await fixture();
  const file = makeExchange(
    f.tx,
    f.document,
    [],
    await f.shop.getRecommendedAddress(),
    await f.renter.getRecommendedAddress(),
  );
  const saved = saveDraft(file);
  const signed = await renterSign(f.renter, deployment, await parseExchange(JSON.stringify(file)));
  const renterTx = transaction(signed);
  const i = await renterTx.findInputIndexByLock(f.r, f.client);
  const witness = renterTx.witnesses[i!];
  const final = await shopSign(f.shop, await parseExchange(JSON.stringify(signed)), saved);
  assert.equal(final.hash(), f.tx.hash());
  assert.equal(final.witnesses[i!], witness);
  assert.notEqual(witness, f.tx.witnesses[i!]);
  assert.equal((await f.shop.prepareTransaction(renterTx.clone())).hash(), f.tx.hash());
});
const attacks: [string, (f: Fixture) => void | Promise<void>, RegExp][] = [
  [
    'mainnet client',
    (f) => {
      f.fake.addressPrefix = 'ckb';
    },
    /network/,
  ],
  [
    'zero renter inputs',
    (f) => {
      f.tx.inputs = f.tx.inputs.filter((i) => !i.cellOutput?.lock.eq(f.r));
    },
    /exactly one/,
  ],
  [
    'two renter inputs',
    (f) => {
      const c = cell(f.r);
      f.fake.cells.push(c);
      f.tx.addInput(c);
    },
    /exactly one/,
  ],
  [
    'typed renter input',
    (f) => {
      f.fake.cells.find((c) => c.cellOutput.lock.eq(f.r))!.cellOutput.type = f.tx.outputs[0].type;
    },
    /plain renter input/,
  ],
  [
    'data renter input',
    (f) => {
      f.fake.cells.find((c) => c.cellOutput.lock.eq(f.r))!.outputData = '0x01';
    },
    /plain renter input/,
  ],
  [
    'reduced refund',
    (f) => {
      f.tx.outputs.find((o) => o.lock.eq(f.r))!.capacity--;
    },
    /full capacity/,
  ],
  [
    'typed refund',
    (f) => {
      f.tx.outputs.find((o) => o.lock.eq(f.r))!.type = f.tx.outputs[0].type;
    },
    /plain output/,
  ],
  [
    'data refund',
    (f) => {
      f.tx.outputsData[f.tx.outputs.findIndex((o) => o.lock.eq(f.r))] = '0x01';
    },
    /plain output/,
  ],
  [
    'split refund',
    (f) => {
      f.tx.addOutput({ lock: f.r, capacity: 61_00000000n });
    },
    /full capacity/,
  ],
  [
    'edited document',
    (f) => {
      f.document.note = 'modified';
    },
    /displayed document/,
  ],
  [
    'wrong record renter',
    (f) => {
      const a = recordArgs(deployment, f.tx.outputs[0].type!);
      f.tx.outputs[0].type = recordType(deployment, a.id, a.shop, hash('aa'));
    },
    /party addresses/,
  ],
  [
    'wrong record shop',
    (f) => {
      const a = recordArgs(deployment, f.tx.outputs[0].type!);
      f.tx.outputs[0].type = recordType(deployment, a.id, hash('aa'), a.renter);
    },
    /party addresses/,
  ],
  [
    'wrong record lock',
    (f) => {
      f.tx.outputs[0].lock = f.r;
    },
    /full capacity/,
  ],
  [
    'two record outputs',
    (f) => {
      f.tx.addOutput(f.tx.outputs[0].clone(), f.tx.outputsData[0]);
    },
    /one record output/,
  ],
  [
    'missing renter dependency',
    (f) => {
      f.tx.cellDeps = f.tx.cellDeps.filter((d) => !d.eq(dep('88')));
    },
    /not fully prepared/,
  ],
  [
    'missing renter witness',
    async (f) => {
      const i = await f.tx.findInputIndexByLock(f.r, f.client);
      f.tx.witnesses[i!] = '0x';
    },
    /not fully prepared/,
  ],
  [
    'forged metadata',
    (f) => {
      f.tx.inputs.find((i) => i.cellOutput?.lock.eq(f.r))!.cellOutput = f.tx.inputs
        .find((i) => i.cellOutput?.lock.eq(f.r))!
        .cellOutput!.clone();
      f.tx.inputs.find((i) => i.cellOutput?.lock.eq(f.r))!.cellOutput!.capacity = 1n;
      f.tx.outputs.find((o) => o.lock.eq(f.r))!.capacity = 1n;
    },
    /full capacity/,
  ],
  [
    'duplicate input',
    (f) => {
      f.tx.inputs.push(f.tx.inputs[0].clone());
    },
    /Duplicate input/,
  ],
  [
    'spent input',
    (f) => {
      f.fake.cells = f.fake.cells.filter((c) => !c.outPoint.eq(f.tx.inputs[0].previousOutput));
    },
    /spent/,
  ],
  [
    'missing shop input',
    (f) => {
      f.tx.inputs = f.tx.inputs.filter((i) => i.cellOutput?.lock.eq(f.r));
    },
    /Shop input/,
  ],
  [
    'wrong type ID',
    (f) => {
      const a = recordArgs(deployment, f.tx.outputs[0].type!);
      f.tx.outputs[0].type = recordType(deployment, hash('ab'), a.shop, a.renter);
    },
    /displayed document/,
  ],
  [
    'insufficient fee',
    (f) => {
      f.tx.outputs.find((o) => o.lock.eq(f.s) && !o.type)!.capacity += 100000n;
    },
    /fee/,
  ],
];
for (const [name, attack, pattern] of attacks)
  test(`renter refuses ${name}`, async () => {
    const f = await fixture();
    await attack(f);
    await assert.rejects(f.check(), pattern);
  });
test('renter refuses wrong connected wallet and action', async () => {
  const f = await fixture();
  await assert.rejects(checkRenter(f.shop, deployment, f.tx, f.document, 'handover', f.s, f.r), /Connected wallet/);
  await assert.rejects(checkRenter(f.renter, deployment, f.tx, f.document, 'close', f.s, f.r), /action/);
});
for (const kind of ['anyone-can-pay', 'unknown', 'wrong args'])
  test(`refuses ${kind} consent lock`, async () => {
    const f = await fixture();
    const bad = ccc.Script.from({
      ...f.r,
      codeHash: kind === 'anyone-can-pay' ? hash('22') : kind === 'unknown' ? hash('99') : f.r.codeHash,
      args: kind === 'wrong args' ? '0x01' : f.r.args,
    });
    await assert.rejects(requireConsentLock(f.client, bad), /Unsupported consent lock/);
    await assert.rejects(buildHandover(f.shop, deployment, f.document, bad), /Unsupported consent lock/);
  });
for (const field of ['inputs', 'outputs', 'outputsData', 'cellDeps'])
  test(`shop refuses changed ${field}`, async () => {
    const f = await fixture();
    const saved = { body: snapshot(f.tx), hash: f.tx.hash() };
    const tx = f.tx.clone();
    if (field === 'inputs') tx.inputs.reverse();
    if (field === 'outputs') tx.outputs[0].capacity++;
    if (field === 'outputsData') tx.outputsData[0] = '0x01';
    if (field === 'cellDeps') tx.cellDeps.push(ccc.CellDep.from(dep('aa')));
    assert.throws(() => checkShopDraft(tx, saved), /saved shop draft/);
  });
test('shop refuses changed original document', async () => {
  const f = await fixture();
  const file = makeExchange(
    f.tx,
    f.document,
    [],
    await f.shop.getRecommendedAddress(),
    await f.renter.getRecommendedAddress(),
  );
  const saved = saveDraft(file);
  const signed = await renterSign(f.renter, deployment, file);
  signed.document.note = 'changed';
  await assert.rejects(shopSign(f.shop, signed, saved), /original document/);
});
test('second signer cannot add a dependency after first signature', async () => {
  const f = await fixture();
  const signed = await signFrozen(f.renter, f.tx);
  class Changing extends TestSigner {
    override async prepareTransaction(value: ccc.TransactionLike) {
      const tx = await super.prepareTransaction(value);
      tx.addCellDeps(dep('aa'));
      return tx;
    }
  }
  const bad = new Changing(f.client, ccc.hexFrom(randomBytes(32)));
  await assert.rejects(signFrozen(bad, signed), /preparation changed/);
});
test('exchange refuses oversized, malformed, mainnet and changed hash files', async () => {
  await assert.rejects(parseExchange('x'.repeat(24 * 1024 * 1024 + 1)), /24 MB/);
  await assert.rejects(parseExchange('{}'), /exchange JSON/);
  const f = await fixture();
  const file = makeExchange(
    f.tx,
    f.document,
    [],
    await f.shop.getRecommendedAddress(),
    await f.renter.getRecommendedAddress(),
  );
  await assert.rejects(parseExchange(JSON.stringify({ ...file, network: 'mainnet' })), /testnet/);
  await assert.rejects(parseExchange(JSON.stringify({ ...file, draftHash: ZERO })), /hash/);
});
test('input resolver calls live node for every input', async () => {
  const f = await fixture();
  f.fake.liveCalls = 0;
  await freshInputs(f.client, f.tx);
  assert.equal(f.fake.liveCalls, f.tx.inputs.length);
});
test('deployment stays disabled until handover code supplied', async () => {
  const empty = { codeHash: null, hashType: null, cellDep: null };
  assert.equal(readDeployment({ ...config, handover: empty }), undefined);
  const { readFile } = await import('node:fs/promises');
  const binary = await readFile(new URL('../../contract/dist/handover.bc', import.meta.url));
  assert.equal(readDeployment(config)?.handover.codeHash, ccc.hashCkb(binary));
  assert.ok(readDeployment(deployment));
  assert.throws(() => readDeployment({ ...deployment, network: 'mainnet' }), /Wrong network/);
});
test('JoyID renter: the real CCC JoyID signer does not change a draft prepared by the shop', async () => {
  const f = await fixture();
  const lock = ccc.Script.from({ codeHash: hash('aa'), hashType: 'type', args: `0x0001${'cd'.repeat(20)}` });
  const joy = new ccc.JoyId.CkbSigner(f.client, 'test', 'https://example.invalid/icon.png');
  const address = ccc.Address.from({ prefix: 'ckt', script: lock });
  Object.assign(joy, { connection: { keyType: 'main_key', publicKey: '00', address: address.toString() } });
  const renterCell = cell(lock);
  f.fake.cells.push(renterCell);
  const tx = ccc.Transaction.from({ inputs: [renterCell], outputs: [renterCell.cellOutput], outputsData: ['0x'] });
  await prepareRenter(tx, f.client, lock);
  const prepared = await joy.prepareTransaction(tx.clone());
  assert.equal(ccc.hexFrom(prepared.toBytes()), ccc.hexFrom(tx.toBytes()));
  assert.equal(ccc.bytesFrom(tx.getWitnessArgs(0)!.lock!).length, 1000);
  await assert.rejects(
    requireConsentLock(f.client, ccc.Script.from({ ...lock, args: '0x01' })),
    /Unsupported consent lock/,
  );
});
