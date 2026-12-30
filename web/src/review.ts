import { ccc } from '@ckb-ccc/ccc';
import { documentHash } from './document.ts';
import { type Exchange, readExchangeFile, downloadExchange, renterSign } from './exchange.ts';
import type { Deployment } from './record.ts';
import { gallery } from './photo-view.ts';
import { byId, details, element, type Wallet } from './ui.ts';
import { verifyOnChain } from './chain.ts';
import { client } from './ui.ts';
import { checkFileRecord } from './file-check.ts';
import { editedFilePreview, friendlyFileIssue, showVerificationResult } from './verification-result.ts';
import { slotLabel } from './condition-changes.ts';
import { showProgress } from './progress.ts';

export function review(target: HTMLElement, file: Exchange): void {
  const doc = file.document;
  target.replaceChildren(
    element('h2', doc.item.name),
    element('p', `Serial number: ${doc.item.serial || 'Not specified'}`),
  );
  target.append(gallery(file.photos, doc.photos));
  const list = element('ul');
  list.className = 'review-checklist';
  for (const row of doc.checklist)
    list.append(element('li', `${row.label} · ${row.ok ? 'Checked' : 'Issue'}${row.note ? ` · ${row.note}` : ''}`));
  if (doc.checklist.length) target.append(element('h3', 'Camera and accessories'), list);
  target.append(element('p', doc.note || 'No shared condition notes.'));
  if (file.action === 'close')
    target.append(element('p', 'Shop-only closing note. The renter does not sign this note.'));
  for (const photo of doc.photos)
    for (const [index, mark] of photo.marks.entries())
      target.append(element('p', `${slotLabel(photo.slot)} · mark ${index + 1}: ${mark.note || 'Marked area'}`));
  target.append(
    details(
      element('p', `Shop: ${file.shop}`),
      element('p', `Renter: ${file.renter}`),
      element('p', `Document hash: ${documentHash(doc)}`),
      element('p', `Document time (self-reported): ${new Date(doc.createdAt).toLocaleString('en-GB')}`),
      element('p', `File stage: ${file.stage}`),
    ),
  );
}
export function setupRenter(
  wallet: Wallet,
  dep: Deployment | undefined,
  run: (work: () => Promise<void>) => Promise<void>,
  getSigner: () => Promise<ccc.Signer>,
): void {
  let current: Exchange | undefined;
  const consent = byId<HTMLInputElement>('consent');
  const sign = byId<HTMLButtonElement>('renter-sign');
  const download = byId<HTMLButtonElement>('renter-download');
  consent.onchange = () => {
    sign.disabled = !consent.checked || !current || current.stage !== 'draft' || current.action === 'close';
  };
  byId<HTMLInputElement>('renter-import').onchange = () => {
    void run(async () => {
      current = undefined;
      consent.checked = false;
      consent.disabled = false;
      sign.disabled = true;
      download.disabled = true;
      byId('renter-review').replaceChildren();
      byId('renter-confirmation').hidden = true;
      const file = byId<HTMLInputElement>('renter-import').files?.[0];
      if (!file) return;
      const checked = await readExchangeFile(file);
      current = checked;
      review(byId('renter-review'), checked);
      byId('confirmation-title').textContent =
        checked.action === 'return' ? 'Confirm the return condition' : 'Confirm the pickup condition';
      byId('confirmation-copy').textContent =
        checked.action === 'return'
          ? "You confirm the camera's condition at return. Your wallet will ask once. You pay nothing; the shop covers the network fee."
          : "You confirm the camera's condition at pickup. Your wallet will ask once. You pay nothing; the shop covers the network fee.";
      byId('renter-confirmation').hidden = checked.action === 'close' || checked.stage !== 'draft';
      download.disabled = checked.stage !== 'renter-signed';
      byId('status').textContent =
        checked.stage === 'renter-signed'
          ? 'This file is already signed. You can download a copy.'
          : 'File checked. Review every photo and checklist item before signing.';
    });
  };
  sign.onclick = () => {
    void run(async () => {
      if (!current || !consent.checked || current.stage !== 'draft' || current.action === 'close') return;
      if (!dep) throw new Error('Signing is unavailable until the shop configures this app.');
      const signer = await getSigner();
      await wallet.assertTestnet(signer);
      showProgress(0);
      const signed = await renterSign(signer, dep, current);
      if (wallet.signer !== signer) throw new Error('Wallet changed. Reload the original file before continuing.');
      current = signed;
      sign.disabled = true;
      consent.disabled = true;
      download.disabled = false;
      byId('renter-confirmation').hidden = true;
      byId('status').textContent =
        'You signed the condition document. Download the signed file and return it to the shop. Keep a copy.';
    });
  };
  download.onclick = () => {
    if (current?.stage === 'renter-signed') downloadExchange(current);
  };
}
export function setupVerifier(
  dep: Deployment | undefined,
  run: (work: () => Promise<void>) => Promise<void>,
  known: () => Exchange[],
): void {
  byId<HTMLInputElement>('verify-import').onchange = () => {
    void run(async () => {
      const target = byId('verify-result');
      showVerificationResult(target, 'Checking file...');
      byId('verify-review').replaceChildren();
      const input = byId<HTMLInputElement>('verify-import').files?.[0];
      if (!input) return;
      let file: Exchange;
      try {
        file = await readExchangeFile(input);
      } catch (error) {
        const preview = await editedFilePreview(input);
        if (preview) review(byId('verify-review'), preview);
        showVerificationResult(target, friendlyFileIssue(error, preview?.document));
        return;
      }
      review(byId('verify-review'), file);
      if (!dep) {
        try {
          checkFileRecord(file);
          showVerificationResult(target, 'Chain check unavailable. The shop has not configured this app.');
        } catch (error) {
          showVerificationResult(target, friendlyFileIssue(error, file.document));
        }
        return;
      }
      try {
        showVerificationResult(target, await verifyOnChain(client, dep, file, known()));
      } catch {
        showVerificationResult(
          target,
          'Chain check unavailable. Check your connection and try loading the file again.',
        );
      }
      byId('status').textContent = 'File check complete.';
    });
  };
}
