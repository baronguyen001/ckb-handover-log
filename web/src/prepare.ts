import { ccc } from '@ckb-ccc/ccc';
import type { App } from './app-state.ts';
import { byId, client, readableError } from './ui.ts';
import { renterAddressProblem } from './renter-address.ts';
import { documentHash } from './document.ts';
import { buildRecord, decodeData, requireConsentLock } from './record.ts';
import { makeExchange } from './exchange.ts';
import { pickupFile, rememberFile } from './rental-files.ts';
import { uncheckedWithoutNotes, checklistAcknowledgement } from './checklist.ts';
async function renterLock(app: App, address: string): Promise<ccc.Script> {
  try {
    const problem = renterAddressProblem(address);
    if (problem) throw new Error(problem);
    const lock = (await ccc.Address.fromString(address, client)).script;
    await requireConsentLock(client, lock);
    return lock;
  } catch (error) {
    app.tab('condition');
    byId('renter-address-status').textContent = readableError(error);
    byId('renter-address').scrollIntoView({ block: 'center' });
    byId('renter-address').focus();
    throw error;
  }
}
export async function prepareFile(app: App, acknowledged?: string): Promise<void> {
  if (!app.active || !app.deployment)
    throw new Error('File preparation is unavailable until the shop configures this app. You can save a local draft.');
  await app.save();
  const rental = app.active;
  const draft = await app.editor.read();
  const kind = draft.document.kind;
  const issues = uncheckedWithoutNotes(draft.document.checklist);
  const acknowledgement = checklistAcknowledgement(draft.document.checklist);
  if (kind !== 'close' && issues.length && acknowledgement !== acknowledged) {
    app.confirmAction(
      'Prepare with unchecked items?',
      `These items are unchecked and have no note: ${issues.join(', ')}. Unchecked items will be recorded as "Issue". Check them now, or continue if that is correct.`,
      'Prepare with issues',
      () => prepareFile(app, acknowledgement),
    );
    return;
  }
  // A typed address that can never work is reported before the wallet is asked for.
  if (rental.renterAddress && renterAddressProblem(rental.renterAddress)) await renterLock(app, rental.renterAddress);
  const signer = await app.signer();
  const view = app.views.get(rental.id);
  if (view?.state === 'pending')
    throw new Error('Wait for the previous transaction to confirm before preparing another file.');
  if (kind === 'handover' && ((rental.txHashes.length && !view?.retryAllowed) || view?.cell))
    throw new Error('This rental already has a chain record. Load its latest state first.');
  const cell = kind !== 'handover' ? view?.cell : undefined;
  if (kind !== 'handover' && (!cell || view?.state !== 'out'))
    throw new Error('Load the live rental record before preparing a return or closing note.');
  const pickup = pickupFile(app);
  if (kind !== 'handover') {
    if (!pickup || !cell) throw new Error('Load the original pickup file first.');
    draft.document.handoverHash = decodeData(cell.outputData).handoverHash;
    if (documentHash(pickup.document) !== draft.document.handoverHash)
      throw new Error('The pickup file differs from the chain record.');
  }
  draft.document.createdAt = new Date().toISOString();
  const renterAddress = rental.renterAddress || pickup?.renter || '';
  const lock = await renterLock(app, renterAddress);
  const tx = await buildRecord(signer, app.deployment, kind, draft.document, kind === 'close' ? undefined : lock, cell);
  if (app.wallet.signer !== signer) throw new Error('Wallet changed. Prepare the file again.');
  const file = makeExchange(tx, draft.document, draft.photos, await signer.getRecommendedAddress(), renterAddress);
  rememberFile(rental.originals, file);
  rememberFile(rental.files, file);
  rental.editor = draft;
  const record = tx.outputs.find((o) => o.type);
  if (record?.type) rental.recordType = ccc.hexFrom(record.type.toBytes());
  app.current = file;
  await app.store!.put(rental);
  app.render();
  app.tab('files');
  byId('status').textContent =
    kind === 'close'
      ? 'Closing note ready. Review it before the shop signs.'
      : 'Draft ready. Download the file and give it to the renter.';
}
