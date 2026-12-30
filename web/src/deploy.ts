import { ccc } from '@ckb-ccc/ccc';
import config from './deployment.testnet.json';
import { PLAIN_CELLS } from './record.ts';
import { Wallet, byId, ckb, element, readableError, signAndSend, trackTransaction } from './ui.ts';

const status = byId('status');
const fileInput = byId<HTMLInputElement>('bytecode');
const publish = byId<HTMLButtonElement>('publish');
let bytes: Uint8Array | undefined;
let pending = false;
const wallet = new Wallet(update);

function render(): void {
  publish.disabled = pending || wallet.busy || !wallet.signer || !bytes;
  fileInput.disabled = pending;
  byId<HTMLButtonElement>('connect').disabled = pending || wallet.busy;
  if (!bytes) return;
  const lock = currentLock;
  const capacity = lock ? ccc.CellOutput.from({ lock }, ccc.hexFrom(bytes)).capacity : undefined;
  byId('file-info').textContent =
    `${bytes.length.toLocaleString('en-US')} bytes. ${capacity === undefined ? 'Connect a wallet to calculate the exact locked capacity.' : `Code cell will lock ${ckb(capacity)}. Transaction fee is additional.`}`;
}
let currentLock: ccc.Script | undefined;
async function update(): Promise<void> {
  currentLock = undefined;
  if (wallet.signer) {
    await wallet.assertTestnet();
    currentLock = (await wallet.signer.getRecommendedAddressObj()).script;
    await wallet.balance();
  }
  render();
}

fileInput.onchange = () => {
  void (async () => {
    bytes = undefined;
    byId('result').textContent = '';
    byId('file-info').textContent = '';
    try {
      const file = fileInput.files?.[0];
      if (!file) {
        render();
        return;
      }
      // Avoid allocating a transaction larger than CKB's transaction size limit.
      if (file.size === 0 || file.size > 450_000)
        throw new Error('Choose a nonempty handover.bc file smaller than 450,001 bytes.');
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch (error) {
      status.textContent = readableError(error);
    }
    render();
  })();
};

publish.onclick = () => {
  void (async () => {
    if (pending || !wallet.signer || !bytes) return;
    const signer = wallet.signer;
    const code = bytes;
    pending = true;
    render();
    byId('result').textContent = '';
    try {
      status.textContent = 'Preparing code cellâ€¦';
      await wallet.assertTestnet(signer);
      const { script: lock } = await signer.getRecommendedAddressObj();
      const tx = ccc.Transaction.from({});
      tx.addOutput({ lock }, ccc.hexFrom(code));
      await tx.completeInputsByCapacity(signer, undefined, PLAIN_CELLS);
      await tx.completeFeeBy(signer, undefined, PLAIN_CELLS);
      const index = tx.outputs.findIndex(
        (output, i) => !output.type && output.lock.eq(lock) && tx.outputsData[i] === ccc.hexFrom(code),
      );
      if (index < 0) throw new Error('Wallet preparation removed the code output.');
      if (wallet.signer !== signer) throw new Error('Wallet changed. Reconnect before publishing.');
      await wallet.assertTestnet(signer);
      status.textContent = 'Waiting for signatureâ€¦';
      const hash = await signAndSend(signer, tx);
      await trackTransaction(hash, status);
      const deployment = {
        ...config,
        handover: {
          codeHash: ccc.hashCkb(code),
          hashType: 'data1',
          cellDep: { outPoint: { txHash: hash, index }, depType: 'code' },
        },
      };
      byId('result').textContent = JSON.stringify(deployment, null, 2);
      byId('result-label').textContent =
        'Committed. Paste this complete JSON into src/deployment.testnet.json and rebuild the app. Keep the code cell live; spending it makes this deployment unavailable.';
      await wallet.balance();
    } catch (error) {
      status.append(element('p', `Failed: ${readableError(error)}`));
    } finally {
      pending = false;
      render();
    }
  })();
};
render();
