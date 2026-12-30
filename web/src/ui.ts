import { ccc, SignersController } from '@ckb-ccc/ccc';
import { readableError } from './errors.ts';
export { readableError };
import { showProgress, hideProgress } from './progress.ts';
export const clientOwner = ccc.ClientPublicTestnet.open();
export let client: ccc.Client = clientOwner.value;
export function useClient(value: ccc.Client): void {
  client = value;
}
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element: ${id}`);
  return node as T;
}
export function button(text: string, action: () => void, primary = false): HTMLButtonElement {
  const node = element('button', text);
  node.type = 'button';
  node.onclick = action;
  if (primary) node.className = 'primary';
  return node;
}
export function details(...children: HTMLElement[]): HTMLDetailsElement {
  const node = element('details');
  node.className = 'technical';
  node.append(element('summary', 'Technical details'), ...children);
  return node;
}
export function ckb(capacity: bigint): string {
  const fraction = (capacity % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '');
  return `${capacity / 100_000_000n}${fraction ? `.${fraction}` : ''} CKB`;
}
export class Wallet {
  signer: ccc.Signer | undefined;
  busy = false;
  private controller = new SignersController();
  private unsubscribe: (() => void) | undefined;
  private changed: () => Promise<void>;
  constructor(changed: () => Promise<void>) {
    this.changed = changed;
    byId('connect').onclick = () => {
      void this.discover();
    };
  }
  async selectSigner(signer: ccc.Signer): Promise<void> {
    await this.choose(signer);
  }
  async discover(): Promise<void> {
    const panel = byId('wallet-options');
    panel.replaceChildren(element('p', 'Looking for wallets...'));
    byId<HTMLButtonElement>('connect').disabled = true;
    try {
      await this.controller.refresh(
        client,
        (wallets) => {
          panel.replaceChildren();
          const others = element('details');
          const otherButtons = element('div');
          otherButtons.className = 'actions';
          others.append(element('summary', 'Other wallets and address types'), otherButtons);
          let first = false;
          for (const wallet of wallets)
            for (const info of wallet.signers) {
              if (info.signer instanceof ccc.SignerDummy) continue;
              const joy = info.signer instanceof ccc.JoyId.CkbSigner;
              const choice = button(joy ? 'JoyID Passkey · CKB' : `${wallet.name} · ${info.name}`, () => {
                void this.choose(info.signer);
              });
              (joy ? panel : otherButtons).append(choice);
              if (joy) first = true;
            }
          if (otherButtons.childElementCount) panel.append(others);
          if (!first)
            panel.prepend(
              element('p', 'Choose a wallet. Only JoyID CKB and standard CKB addresses can sign as renter.'),
            );
        },
        {
          name: 'Handover Log',
          icon: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"%3E%3Cpath d="M4 7h24v21H4z" fill="%23834323"/%3E%3C/svg%3E',
        },
      );
    } catch (error) {
      panel.replaceChildren(element('p', readableError(error)));
    } finally {
      byId<HTMLButtonElement>('connect').disabled = this.busy;
    }
  }
  private async choose(signer: ccc.Signer): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    byId<HTMLButtonElement>('connect').disabled = true;
    byId('wallet-options').replaceChildren();
    this.signer = undefined;
    this.unsubscribe?.();
    byId('balance').textContent = '';
    try {
      await this.changed();
      await signer.connect();
      await this.assertTestnet(signer);
      this.signer = signer;
      byId('address').textContent = await signer.getRecommendedAddress();
      this.unsubscribe = signer.onReplaced(() => {
        this.signer = undefined;
        byId('address').textContent = 'Wallet changed. Reconnect before signing.';
        byId('balance').textContent = '';
        void this.changed().catch((e: unknown) => {
          byId('status').textContent = readableError(e);
        });
      });
    } catch (error) {
      byId('status').textContent = readableError(error);
      byId('address').textContent = 'Wallet not connected.';
    } finally {
      this.busy = false;
      byId<HTMLButtonElement>('connect').disabled = false;
      await this.changed();
    }
  }
  async assertTestnet(signer = this.signer): Promise<void> {
    if (!signer || signer.client !== client || !(await signer.getRecommendedAddress()).startsWith('ckt1'))
      throw new Error('Wrong network. Connect a testnet wallet.');
  }
  async balance(): Promise<void> {
    if (this.signer)
      byId('balance').textContent = `Balance: ${ckb(await this.signer.getBalance())} (includes locked capacity)`;
  }
}
/** Keep actions locked while a sent transaction has an uncertain outcome. */
export async function trackTransaction(hash: ccc.Hex, status: HTMLElement): Promise<void> {
  status.textContent = 'Sent. Waiting for the network to confirm...';
  showProgress(2, hash);
  try {
    await waitForCommit(hash, status);
  } finally {
    hideProgress();
  }
}
async function waitForCommit(hash: ccc.Hex, status: HTMLElement): Promise<void> {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
      const result = await client.getTransaction(hash);
      if (result?.status === 'committed') {
        status.textContent = 'Confirmed on chain.';
        return;
      }
      if (result?.status === 'rejected')
        throw new TransactionRejected(result.reason || 'The network rejected this transaction.');
      status.textContent = 'Sent. Waiting for the network to confirm...';
    } catch (error) {
      if (error instanceof TransactionRejected) throw error;
      status.textContent = 'Sent, but confirmation is unavailable. Actions stay locked. ' + readableError(error);
    }
  }
}
class TransactionRejected extends Error {}
export async function signAndSend(signer: ccc.Signer, tx: ccc.Transaction): Promise<ccc.Hex> {
  const bodyHash = tx.hash();
  const signed = await signer.signOnlyTransaction(tx);
  if (signed.hash() !== bodyHash) throw new Error('Wallet changed the completed transaction. Nothing was sent.');
  return client.sendTransaction(signed);
}
