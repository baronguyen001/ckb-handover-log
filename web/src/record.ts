import { ccc } from '@ckb-ccc/ccc';
import { documentHash, type Document } from './document.ts';

export type Code = { codeHash: ccc.Hex; hashType: ccc.HashType; cellDep: ccc.CellDepLike };
export type Deployment = { network: 'testnet'; vm: Code; handover: Code };
export type Action = 'handover' | 'return' | 'close' | 'remove';
export const ZERO = `0x${'00'.repeat(32)}` as ccc.Hex;
export const PLAIN_CELLS = { scriptLenRange: [0, 1], outputDataLenRange: [0, 1] } satisfies Parameters<
  ccc.Signer['findCells']
>[0];
export type RecordData = { state: 1 | 2 | 3; handoverHash: ccc.Hex; closingHash: ccc.Hex };
export function encodeData(d: RecordData): ccc.Hex {
  if (![1, 2, 3].includes(d.state) || ![d.handoverHash, d.closingHash].every((h) => /^0x[0-9a-f]{64}$/.test(h)))
    throw new Error('Invalid record data.');
  return ccc.hexFrom(ccc.bytesConcat([1, d.state], d.handoverHash, d.closingHash));
}
export function decodeData(value: ccc.BytesLike): RecordData {
  const b = ccc.bytesFrom(value);
  if (b.length !== 66 || b[0] !== 1 || ![1, 2, 3].includes(b[1])) throw new Error('Invalid record data.');
  const d = {
    state: b[1] as 1 | 2 | 3,
    handoverHash: ccc.hexFrom(b.slice(2, 34)),
    closingHash: ccc.hexFrom(b.slice(34)),
  };
  if (d.handoverHash === ZERO || (d.state === 1 ? d.closingHash !== ZERO : d.closingHash === ZERO))
    throw new Error('Invalid record hashes.');
  return d;
}
export function recordType(dep: Deployment, id: ccc.Hex, shop: ccc.Hex, renter: ccc.Hex): ccc.Script {
  if (![id, shop, renter].every((h) => /^0x[0-9a-f]{64}$/.test(h)) || shop === renter)
    throw new Error('Invalid record identity.');
  return ccc.Script.from({
    codeHash: dep.vm.codeHash,
    hashType: dep.vm.hashType,
    args: ccc.hexFrom(
      ccc.bytesConcat('0x0000', dep.handover.codeHash, ccc.hashTypeToBytes(dep.handover.hashType), id, shop, renter),
    ),
  });
}
export function recordArgs(dep: Deployment, type: ccc.Script): { id: ccc.Hex; shop: ccc.Hex; renter: ccc.Hex } {
  const b = ccc.bytesFrom(type.args);
  if (b.length !== 131) throw new Error('Invalid record args.');
  const result = {
    id: ccc.hexFrom(b.slice(35, 67)),
    shop: ccc.hexFrom(b.slice(67, 99)),
    renter: ccc.hexFrom(b.slice(99)),
  };
  if (!type.eq(recordType(dep, result.id, result.shop, result.renter)))
    throw new Error('Record belongs to another deployment.');
  return result;
}
export function checkNetwork(signer: ccc.Signer): void {
  if (signer.client.addressPrefix !== 'ckt') throw new Error('Wrong network. Connect a testnet wallet.');
}
// Only locks that always check a signature count as consent. Anyone-can-pay and unknown locks fail closed.
const CONSENT_LOCKS = [
  { known: ccc.KnownScript.Secp256k1Blake160, argsLength: 20, witnessLength: 65 },
  { known: ccc.KnownScript.JoyId, argsLength: 22, witnessLength: 1000 },
] as const;
export async function requireConsentLock(client: ccc.Client, lock: ccc.Script) {
  for (const option of CONSENT_LOCKS) {
    const script = await client.getKnownScript(option.known).catch(() => undefined);
    if (
      script &&
      lock.codeHash === script.codeHash &&
      lock.hashType === script.hashType &&
      ccc.bytesFrom(lock.args).length === option.argsLength
    ) {
      return { cellDeps: script.cellDeps, witnessLength: option.witnessLength };
    }
  }
  throw new Error(
    'Unsupported consent lock. Use a JoyID or standard CKB secp256k1 address; anyone-can-pay and unknown locks are refused.',
  );
}
// Same cell deps and witness size as the renter's wallet would add, so its signature does not change the draft.
// A JoyID sub key needs extra data only that wallet has; checkRenter then asks for a new draft instead of signing.
export async function prepareRenter(tx: ccc.Transaction, client: ccc.Client, lock: ccc.Script): Promise<void> {
  const { cellDeps, witnessLength } = await requireConsentLock(client, lock);
  await tx.prepareSighashAllWitness(lock, witnessLength, client);
  await tx.addCellDepInfos(client, cellDeps);
}
export async function plainCell(client: ccc.Client, lock: ccc.Script): Promise<ccc.Cell> {
  await requireConsentLock(client, lock);
  for await (const cell of client.findCells({
    script: lock,
    scriptType: 'lock',
    scriptSearchMode: 'exact',
    filter: PLAIN_CELLS,
    withData: true,
  })) {
    if (!cell.cellOutput.type && cell.outputData === '0x') return cell;
  }
  throw new Error('The renter needs one plain, spendable CKB cell.');
}
export async function buildRecord(
  shop: ccc.Signer,
  dep: Deployment,
  action: Action,
  doc?: Document,
  renterLock?: ccc.Script,
  previous?: ccc.Cell,
): Promise<ccc.Transaction> {
  checkNetwork(shop);
  if (dep.network !== 'testnet') throw new Error('Testnet deployment required.');
  const lock = (await shop.getRecommendedAddressObj()).script;
  const tx = ccc.Transaction.from({ cellDeps: [dep.vm.cellDep, dep.handover.cellDep] });
  let type: ccc.Script;
  let old: RecordData | undefined;
  if (action !== 'handover') {
    if (!previous?.cellOutput.type) throw new Error('Select a live record.');
    previous = await shop.client.getCellLive(previous.outPoint, true);
    if (!previous?.cellOutput.type) throw new Error('Record is no longer live. Refresh.');
    const args = recordArgs(dep, previous.cellOutput.type);
    if (args.shop !== lock.hash() || !previous.cellOutput.lock.eq(lock))
      throw new Error('Connect the shop wallet for this record.');
    old = decodeData(previous.outputData);
    type = previous.cellOutput.type;
    if (action === 'remove' ? old.state === 1 : old.state !== 1)
      throw new Error('This action is not allowed in the current record state.');
    if ((action === 'return' || renterLock) && renterLock?.hash() !== args.renter)
      throw new Error('Renter address does not match the record.');
    tx.addInput(previous);
  } else {
    if (!renterLock) throw new Error('Enter the renter address.');
    type = recordType(dep, ZERO, lock.hash(), renterLock.hash());
  }
  if (action !== 'remove') {
    if (!doc || doc.kind !== action || (old && doc.handoverHash !== old.handoverHash))
      throw new Error('Document action or handover hash does not match.');
    tx.addOutput(
      { lock, type, ...(previous ? { capacity: previous.cellOutput.capacity } : {}) },
      encodeData({
        state: action === 'handover' ? 1 : action === 'return' ? 2 : 3,
        handoverHash: old?.handoverHash ?? documentHash(doc),
        closingHash: action === 'handover' ? ZERO : documentHash(doc),
      }),
    );
  }
  if (action === 'handover' || action === 'return') {
    const renter = await plainCell(shop.client, renterLock!);
    tx.addInput(renter);
    tx.addOutput(renter.cellOutput.clone(), '0x');
    await prepareRenter(tx, shop.client, renterLock!);
  }
  await tx.completeInputsByCapacity(shop, undefined, PLAIN_CELLS);
  await tx.completeFeeBy(shop, undefined, PLAIN_CELLS);
  if (action === 'handover') {
    const index = tx.outputs.findIndex((o) => o.type?.eq(type));
    if (index < 0 || !tx.inputs[0]) throw new Error('Wallet removed the record.');
    tx.outputs[index].type = recordType(dep, ccc.hashTypeId(tx.inputs[0], index), lock.hash(), renterLock!.hash());
  }
  return tx;
}
export const buildHandover = (s: ccc.Signer, d: Deployment, doc: Document, renter: ccc.Script) =>
  buildRecord(s, d, 'handover', doc, renter);
export const buildReturn = (s: ccc.Signer, d: Deployment, cell: ccc.Cell, doc: Document, renter: ccc.Script) =>
  buildRecord(s, d, 'return', doc, renter, cell);
export const buildClose = (s: ccc.Signer, d: Deployment, cell: ccc.Cell, doc: Document) =>
  buildRecord(s, d, 'close', doc, undefined, cell);
export const buildRemove = (s: ccc.Signer, d: Deployment, cell: ccc.Cell) =>
  buildRecord(s, d, 'remove', undefined, undefined, cell);
export function snapshot(tx: ccc.Transaction): string {
  return JSON.stringify({
    inputs: tx.inputs.map((i) => ccc.hexFrom(i.toBytes())),
    outputs: tx.outputs.map((o) => ccc.hexFrom(o.toBytes())),
    outputsData: tx.outputsData,
  });
}
export function checkShopDraft(tx: ccc.Transaction, saved: { body: string; hash: string }): void {
  if (snapshot(tx) !== saved.body || tx.hash() !== saved.hash)
    throw new Error('Transaction differs from the saved shop draft. Nothing will be signed.');
}
export async function freshInputs(client: ccc.Client, tx: ccc.Transaction): Promise<ccc.Cell[]> {
  const seen = new Set<string>();
  const cells: ccc.Cell[] = [];
  for (const input of tx.inputs) {
    const key = ccc.hexFrom(input.previousOutput.toBytes());
    if (seen.has(key)) throw new Error('Duplicate input.');
    seen.add(key);
    const cell = await client.getCellLive(input.previousOutput, true);
    if (!cell) throw new Error('An input was spent or could not be found. Ask for a new draft.');
    input.cellOutput = cell.cellOutput;
    input.outputData = cell.outputData;
    cells.push(cell);
  }
  return cells;
}
export async function checkRenter(
  signer: ccc.Signer,
  dep: Deployment,
  tx: ccc.Transaction,
  doc: Document,
  action: Action,
  shop: ccc.Script,
  renter: ccc.Script,
): Promise<void> {
  checkNetwork(signer);
  if (dep.network !== 'testnet') throw new Error('Wrong network.');
  const addresses = await signer.getAddressObjs();
  if (!addresses.some((a) => a.script.eq(renter)))
    throw new Error('Connected wallet does not match the renter address.');
  await requireConsentLock(signer.client, renter);
  if (!['handover', 'return'].includes(action) || doc.kind !== action) throw new Error('Invalid renter action.');
  const cells = await freshInputs(signer.client, tx);
  const owned = cells.filter((c) => addresses.some((a) => a.script.eq(c.cellOutput.lock)));
  if (
    owned.length !== 1 ||
    !owned[0].cellOutput.lock.eq(renter) ||
    owned[0].cellOutput.type ||
    owned[0].outputData !== '0x'
  )
    throw new Error('Expected exactly one plain renter input.');
  const refunds = tx.outputs
    .map((o, i) => ({ o, data: tx.outputsData[i] }))
    .filter(({ o }) => addresses.some((a) => a.script.eq(o.lock)));
  if (
    refunds.length !== 1 ||
    !refunds[0].o.lock.eq(renter) ||
    refunds[0].o.capacity !== owned[0].cellOutput.capacity ||
    refunds[0].o.type ||
    refunds[0].data !== '0x'
  )
    throw new Error('Renter must receive the full capacity back in one plain output.');
  if (tx.outputsData.length !== tx.outputs.length || tx.headerDeps.length)
    throw new Error('Unexpected transaction layout.');
  if (cells.some((c) => !c.cellOutput.lock.eq(renter) && !c.cellOutput.lock.eq(shop)))
    throw new Error('Unexpected input owner.');
  if (!cells.some((c) => c.cellOutput.lock.eq(shop))) throw new Error('Shop input is missing.');
  const records = tx.outputs.map((o, i) => ({ o, data: tx.outputsData[i], i })).filter(({ o }) => o.type);
  if (records.length !== 1) throw new Error('Expected exactly one record output.');
  const { o, data, i } = records[0];
  const args = recordArgs(dep, o.type!);
  const state = decodeData(data);
  if (args.shop !== shop.hash() || args.renter !== renter.hash() || !o.lock.eq(shop))
    throw new Error('Record party addresses do not match.');
  const typed = cells.filter((c) => c.cellOutput.type);
  if (action === 'handover') {
    if (
      typed.length ||
      state.state !== 1 ||
      args.id !== ccc.hashTypeId(tx.inputs[0], i) ||
      state.handoverHash !== documentHash(doc)
    )
      throw new Error('Handover record does not match the displayed document.');
  } else {
    if (typed.length !== 1 || !typed[0].cellOutput.type!.eq(o.type!) || !typed[0].cellOutput.lock.eq(shop))
      throw new Error('Return input record does not match.');
    const old = decodeData(typed[0].outputData);
    if (
      old.state !== 1 ||
      state.state !== 2 ||
      old.handoverHash !== state.handoverHash ||
      doc.handoverHash !== old.handoverHash ||
      state.closingHash !== documentHash(doc)
    )
      throw new Error('Return record does not match the displayed document.');
  }
  if (tx.outputs.some((o) => !o.lock.eq(shop) && !o.lock.eq(renter))) throw new Error('Unexpected output owner.');
  const before = tx.hash();
  const prepared = await signer.prepareTransaction(tx.clone());
  if (prepared.hash() !== before || ccc.hexFrom(prepared.toBytes()) !== ccc.hexFrom(tx.toBytes()))
    throw new Error('Renter dependencies or witnesses were not fully prepared. Ask for a new draft.');
  if ((await tx.getFee(signer.client)) < tx.estimateFee(await signer.client.getFeeRate()))
    throw new Error('Draft fee does not cover both wallets.');
}
export async function signFrozen(signer: ccc.Signer, tx: ccc.Transaction): Promise<ccc.Transaction> {
  checkNetwork(signer);
  const hash = tx.hash();
  const prepared = await signer.prepareTransaction(tx.clone());
  if (prepared.hash() !== hash || ccc.hexFrom(prepared.toBytes()) !== ccc.hexFrom(tx.toBytes()))
    throw new Error('Wallet preparation changed the draft. Rebuild before signing.');
  const signed = await signer.signOnlyTransaction(tx.clone());
  if (signed.hash() !== hash) throw new Error('Wallet changed the transaction while signing.');
  // Each signer may only change its own input-group witnesses.
  const locks = (await signer.getAddressObjs()).map((a) => a.script);
  for (let i = 0; i < Math.max(tx.witnesses.length, signed.witnesses.length); i++) {
    const input = tx.inputs[i];
    const lock = input ? (await signer.client.getCell(input.previousOutput))?.cellOutput.lock : undefined;
    if ((!lock || !locks.some((l) => l.eq(lock))) && signed.witnesses[i] !== tx.witnesses[i])
      throw new Error('Wallet changed another party witness.');
  }
  return signed;
}
export async function listRecords(client: ccc.Client, dep: Deployment, lock: ccc.Script): Promise<ccc.Cell[]> {
  const cells: ccc.Cell[] = [];
  for await (const cell of client.findCells({
    script: lock,
    scriptType: 'lock',
    scriptSearchMode: 'exact',
    withData: true,
  })) {
    if (!cell.cellOutput.type) continue;
    try {
      recordArgs(dep, cell.cellOutput.type);
      decodeData(cell.outputData);
      cells.push(cell);
    } catch {
      /* Other typed cells are not records. */
    }
  }
  return cells;
}
