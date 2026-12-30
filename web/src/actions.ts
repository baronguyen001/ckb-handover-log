import { pickupFile, rememberFile } from './rental-files.ts';
export { pickupFile } from './rental-files.ts';
import { prepareFile } from './prepare.ts';
import { ccc } from '@ckb-ccc/ccc';
import type { App } from './app-state.ts';
import { byId, button, client, trackTransaction, readableError } from './ui.ts';
import { documentHash, documentDiff } from './document.ts';
import { showProgress } from './progress.ts';
import { buildRecord, checkShopDraft, signFrozen } from './record.ts';
import { downloadExchange, shopSign, readExchangeFile, transaction } from './exchange.ts';
import { originalDraft } from './store.ts';
import { typeKey } from './chain.ts';
import { comparison } from './comparison.ts';
import { checkFileRecord } from './file-check.ts';
import { isDone, isEditingReturn, recordedMessage } from './action-state.ts';
import { describeDocumentChanges } from './condition-changes.ts';

async function finishRecorded(app: App, action: 'handover' | 'return' | 'close' | 'remove'): Promise<void> {
  app.recordedStatus = recordedMessage(action);
  try {
    await app.refresh();
  } catch (error) {
    byId('status').textContent = `${app.recordedStatus} The list could not be refreshed. ${readableError(error)}`;
    return;
  }
  byId('status').textContent = app.recordedStatus;
}

async function send(app: App, close = false): Promise<void> {
  const rental = app.active;
  const file = app.current;
  if (!rental || !file) return;
  const previous = await client.getTransaction(transaction(file).hash());
  if (previous?.status === 'committed')
    throw new Error('This record is already confirmed. Load records from chain to continue.');
  if (rental.txHashes.includes(file.draftHash) && previous?.status !== 'rejected')
    throw new Error(
      'This transaction was already submitted. Load records from chain and wait for its result before signing again.',
    );
  const signer = await app.signer();
  const saved = originalDraft(rental, file);
  let signed: ccc.Transaction;
  showProgress(0);
  if (close) {
    if (file.action !== 'close' || file.stage !== 'draft') throw new Error('Choose the original shop closing draft.');
    if (documentHash(file.document) !== saved.documentHash) throw new Error('Closing document changed.');
    const tx = transaction(file);
    checkShopDraft(tx, saved);
    if (!(await signer.getAddressObjs()).some((a) => a.toString() === file.shop))
      throw new Error('Connect the matching shop wallet.');
    signed = await signFrozen(signer, tx);
  } else signed = await shopSign(signer, file, saved);
  if (app.wallet.signer !== signer) throw new Error('Wallet changed. Nothing was sent.');
  // Persist the exact hash before broadcasting so reload never permits a second spend while confirmation is uncertain.
  const hash = signed.hash();
  if (!rental.txHashes.includes(hash)) rental.txHashes.push(hash);
  await app.store!.put(rental);
  app.views.set(rental.id, { state: 'pending', message: 'Transaction is awaiting confirmation.', events: [] });
  app.render();
  showProgress(1);
  await client.sendTransaction(signed);
  await trackTransaction(hash, byId('status'));
  await finishRecorded(app, file.action);
}
function beginReturn(app: App, kind: 'return' | 'close'): void {
  const pickup = pickupFile(app);
  if (!pickup) {
    byId('status').textContent = 'File missing on this device. Load the pickup exchange file in Files first.';
    app.tab('files');
    return;
  }
  const saved = app.active?.editor;
  if (saved?.document.kind === kind && saved.document.handoverHash === documentHash(pickup.document)) {
    app.editor.load(saved, pickup.document);
    app.tab('condition');
    byId('status').textContent = 'Your saved condition draft is open. Continue where you left off.';
    return;
  }
  app.editor.startReturn(pickup.document, kind);
  app.current = undefined;
  byId<HTMLInputElement>('renter-address').value = pickup.renter;
  app.tab('condition');
  app.render();
  byId('status').textContent =
    kind === 'return'
      ? 'Return draft started. Take new photos in the pickup positions.'
      : 'Shop closing note started. The renter will not sign this note.';
  void app.run(() => app.save());
}
async function cancelReturn(app: App): Promise<void> {
  const pickup = pickupFile(app);
  if (!pickup || !app.active) return;
  app.editor.load({ document: pickup.document, photos: pickup.photos });
  app.current = [...app.active.files]
    .reverse()
    .find((f) => f.action === 'handover' && documentHash(f.document) === documentHash(pickup.document));
  await app.save();
  byId('comparison').hidden = true;
  byId('inline-confirm').hidden = true;
  app.tab('overview');
  byId('status').textContent = 'Cancelled. The pickup record is unchanged.';
}
export function renderActions(app: App): void {
  const target = byId('record-actions');
  target.replaceChildren();
  if (!app.active) return;
  const view = app.views.get(app.active.id);
  const done = isDone(view?.state);
  const returning = isEditingReturn(app.active.editor?.document.kind, view?.state);
  const closing = app.active.editor?.document.kind === 'close';
  const confirmed = app.current && view?.events.some((event) => event.hash === app.current!.draftHash);
  if (!done)
    target.append(
      button('Save draft', () => {
        void app.run(async () => {
          await app.save();
          byId('status').textContent = 'Saved on this device.';
        });
      }),
    );
  if (view?.state === 'out' && !returning) {
    target.append(button('Receive camera', () => beginReturn(app, 'return'), true));
    target.append(button('Close without renter', () => beginReturn(app, 'close')));
  }
  if (returning || !view || view.state === 'unknown')
    target.append(
      button(
        'Prepare file',
        () => {
          void app.run(() => prepareFile(app));
        },
        true,
      ),
    );
  if (returning)
    target.append(
      button(closing ? 'Cancel closing' : 'Cancel return', () => {
        void app.run(() => cancelReturn(app));
      }),
    );
  if (app.current) {
    target.append(
      button(app.current.stage === 'renter-signed' ? 'Download signed file' : 'Download draft', () =>
        downloadExchange(app.current!),
      ),
    );
    if (app.current.stage === 'renter-signed' && !confirmed && !done)
      target.append(
        button(
          'Shop: sign and send',
          () => {
            void app.run(() => send(app));
          },
          true,
        ),
      );
    if (app.current.action === 'close' && !confirmed && !done)
      target.append(
        button(
          'Shop: sign and close',
          () =>
            app.confirmAction(
              'Close without the renter?',
              'Only the shop signs this closing note. The record will say: Closed by the shop, renter did not sign.',
              'Sign and close',
              () => send(app, true),
            ),
          true,
        ),
      );
  }
  if (view?.cell && ['returned', 'closed'].includes(view.state))
    target.append(
      button('Remove record and recover CKB', () =>
        app.confirmAction(
          'Remove this closed record?',
          'The chain cell will be removed and its CKB returned to the shop. Keep a backup of the files before continuing.',
          'Remove and recover CKB',
          async () => {
            if (!app.deployment || !app.active) return;
            const signer = await app.signer();
            const cell = app.views.get(app.active.id)?.cell;
            if (!cell) throw new Error('Reload the live record first.');
            const tx = await buildRecord(signer, app.deployment, 'remove', undefined, undefined, cell);
            showProgress(0);
            const signed = await signFrozen(signer, tx);
            if (app.wallet.signer !== signer) throw new Error('Wallet changed.');
            const hash = signed.hash();
            app.active.txHashes.push(hash);
            app.active.recordType = typeKey(cell);
            await app.store!.put(app.active);
            app.views.set(app.active.id, {
              state: 'pending',
              message: 'Removal is awaiting confirmation.',
              events: [],
            });
            app.render();
            showProgress(1);
            await client.sendTransaction(signed);
            await trackTransaction(hash, byId('status'));
            await finishRecorded(app, 'remove');
          },
        ),
      ),
    );
  byId('next-step').textContent =
    view?.state === 'pending'
      ? 'Wait for network confirmation before continuing.'
      : returning
        ? closing
          ? 'Write why you are closing without the renter, then prepare the closing note.'
          : 'Check every item again and take new photos, then prepare the return file.'
        : confirmed
          ? view?.state === 'out'
            ? 'The pickup is confirmed. Open Receive camera when it comes back.'
            : 'The record is complete. Keep the files and a backup.'
          : app.current?.stage === 'renter-signed'
            ? 'The renter signed. The shop can check, sign and finish.'
            : app.current
              ? 'Give the file to the renter, then load their signed copy.'
              : 'Record the condition and save the draft on this device.';
  for (const node of target.querySelectorAll('button')) node.disabled = app.busy || view?.state === 'pending';
}
export function setupImport(app: App): void {
  byId<HTMLInputElement>('shop-import').onchange = () => {
    void app.run(async () => {
      if (!app.active) return;
      const input = byId<HTMLInputElement>('shop-import').files?.[0];
      if (!input) return;
      const file = await readExchangeFile(input);
      checkFileRecord(file);
      const rental = app.active;
      const expected = rental.originals.find((f) => f.draftHash === file.draftHash);
      if (expected) {
        const changes = documentDiff(expected.document, file.document);
        if (changes.length)
          throw new Error(`Edited: ${describeDocumentChanges(changes, expected.document, file.document).join('; ')}`);
        checkShopDraft(transaction(file), originalDraft(rental, file));
      }
      if (
        rental.recordType &&
        !transaction(file).outputs.some((o) => o.type && ccc.hexFrom(o.type.toBytes()) === rental.recordType)
      )
        throw new Error('This file belongs to another rental. Select its rental first.');
      rememberFile(rental.files, file);
      app.current = file;
      if (!rental.renterAddress) rental.renterAddress = file.renter;
      if (!rental.editor) {
        rental.editor = { document: file.document, photos: file.photos };
        app.editor.load(rental.editor);
      }
      await app.store!.put(rental);
      app.render();
      app.tab('files');
      byId('status').textContent = expected
        ? 'File matches the original shop draft. Review it before signing.'
        : 'File loaded. An original shop draft is still required to send a transaction.';
      const pickup = pickupFile(app);
      if (pickup && file.action === 'return') {
        byId('comparison').hidden = false;
        comparison(byId('comparison'), pickup, file);
      }
    });
  };
}
