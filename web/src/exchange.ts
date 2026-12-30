import { ccc } from '@ckb-ccc/ccc';
import { MAX_FILE, object, readDocument, verifyPhotos, documentHash, type Document, type Photo } from './document.ts';
import { type Action, snapshot, checkShopDraft, signFrozen, checkRenter, type Deployment } from './record.ts';
export type Exchange = {
  format: 'ckb-handover-v1';
  network: 'testnet';
  stage: 'draft' | 'renter-signed';
  action: Action;
  shop: string;
  renter: string;
  document: Document;
  photos: Photo[];
  tx: string;
  draftHash: string;
};
export function transaction(file: Exchange): ccc.Transaction {
  return ccc.Transaction.fromBytes(file.tx as ccc.Hex);
}
export function makeExchange(
  tx: ccc.Transaction,
  document: Document,
  photos: Photo[],
  shop: string,
  renter: string,
): Exchange {
  return {
    format: 'ckb-handover-v1',
    network: 'testnet',
    stage: 'draft',
    action: document.kind,
    shop,
    renter,
    document,
    photos,
    tx: ccc.hexFrom(tx.toBytes()),
    draftHash: tx.hash(),
  };
}
export async function parseExchange(text: string): Promise<Exchange> {
  if (new TextEncoder().encode(text).length > MAX_FILE) throw new Error('Exchange file exceeds 24 MB.');
  const f = object(JSON.parse(text));
  if (
    f.format !== 'ckb-handover-v1' ||
    f.network !== 'testnet' ||
    !['draft', 'renter-signed'].includes(String(f.stage)) ||
    !['handover', 'return', 'close'].includes(String(f.action))
  )
    throw new Error('Choose a handover testnet exchange JSON file.');
  for (const key of ['shop', 'renter'])
    if (typeof f[key] !== 'string' || f[key].length > 300 || !f[key].startsWith('ckt1'))
      throw new Error('Invalid party address.');
  const doc = readDocument(f.document);
  if (doc.kind !== f.action || !Array.isArray(f.photos) || f.photos.length > 6)
    throw new Error('Document action or photo list does not match.');
  const names = new Set();
  for (const p of f.photos) {
    const photo = object(p);
    if (
      typeof photo.name !== 'string' ||
      typeof photo.data !== 'string' ||
      names.has(photo.name) ||
      Object.keys(photo).sort().join() !== 'data,name'
    )
      throw new Error('Invalid photo attachment.');
    names.add(photo.name);
  }
  const issues = await verifyPhotos(doc, f.photos as Photo[]);
  if (issues.length) throw new Error(issues.join('\n'));
  if (typeof f.tx !== 'string' || !/^0x[0-9a-f]+$/.test(f.tx) || f.tx.length > 1_000_000)
    throw new Error('Invalid transaction encoding.');
  const file = f as Exchange;
  const tx = transaction(file);
  if (tx.inputs.length > 100 || tx.outputs.length > 100 || tx.witnesses.length > 110 || tx.hash() !== file.draftHash)
    throw new Error('Transaction hash or size does not match the draft.');
  return file;
}
export function saveDraft(file: Exchange): { hash: string; body: string; documentHash: string } {
  return { hash: file.draftHash, body: snapshot(transaction(file)), documentHash: documentHash(file.document) };
}
export async function renterSign(signer: ccc.Signer, dep: Deployment, file: Exchange): Promise<Exchange> {
  if (file.stage !== 'draft') throw new Error('This file was already signed.');
  const checked = await parseExchange(JSON.stringify(file));
  const tx = transaction(checked);
  const shop = (await ccc.Address.fromString(file.shop, signer.client)).script;
  const renter = (await ccc.Address.fromString(file.renter, signer.client)).script;
  await checkRenter(signer, dep, tx, checked.document, checked.action, shop, renter);
  const signed = await signFrozen(signer, tx);
  return { ...checked, stage: 'renter-signed', tx: ccc.hexFrom(signed.toBytes()) };
}
export async function shopSign(
  signer: ccc.Signer,
  file: Exchange,
  saved: ReturnType<typeof saveDraft>,
): Promise<ccc.Transaction> {
  const checked = await parseExchange(JSON.stringify(file));
  if (checked.stage !== 'renter-signed' || documentHash(checked.document) !== saved.documentHash)
    throw new Error('Expected the renter-signed original document.');
  if (!(await signer.getAddressObjs()).some((a) => a.toString() === checked.shop))
    throw new Error('Connect the shop wallet from this draft.');
  const tx = transaction(checked);
  checkShopDraft(tx, saved);
  return signFrozen(signer, tx);
}
export function downloadExchange(file: Exchange): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `handover-${file.action}-${file.stage}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function readExchangeFile(file: File): Promise<Exchange> {
  if (
    file.size > MAX_FILE ||
    !/\.json$/i.test(file.name) ||
    !['', 'application/json', 'text/plain'].includes(file.type)
  )
    throw new Error('Choose a JSON exchange file up to 24 MB.');
  return parseExchange(await file.text());
}
