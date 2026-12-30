import { ccc, SignersController } from '@ckb-ccc/ccc';

export const clientOwner = ccc.ClientPublicTestnet.open();
export let client: ccc.Client = clientOwner.value;
export function useClient(value: ccc.Client): void {
  client = value;
}
export const explorer = 'https://pudge.explorer.nervos.org';
let vietnamese = false;
export function setUiLanguage(vi: boolean): void {
  vietnamese = vi;
}
const uiText = (vi: string, en: string) => (vietnamese ? vi : en);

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

export function ckb(capacity: bigint): string {
  const fraction = (capacity % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '');
  return `${capacity / 100_000_000n}${fraction ? `.${fraction}` : ''} CKB`;
}

export function readableError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  if (
    code === 4001 ||
    code === 'ACTION_REJECTED' ||
    /user.*(reject|denied|cancel)|wallet.*(reject|denied|cancel)|request.*(reject|denied|cancel)|reject.*(user|wallet)|4001/i.test(
      text,
    )
  ) {
    return uiText(
      'Yêu cầu ký đã bị huỷ. Chưa gửi giao dịch mới.',
      'The wallet request was rejected. No new transaction was sent.',
    );
  }
  if (/insufficient|not enough|capacity.*lack|balance.*low/i.test(text)) {
    return uiText(
      'Ví thiếu CKB testnet dạng plain cell để trả phí và dung lượng. Nhận CKB tại https://faucet.nervos.org.',
      'Low balance: more plain, spendable testnet CKB is needed for capacity, change, and fees. Get testnet CKB at https://faucet.nervos.org.',
    );
  }
  if (/network|chain.*mismatch/i.test(text))
    return vietnamese
      ? 'Sai mạng. Chọn testnet trong ví và nối lại.'
      : 'Wrong network. Select the wallet’s testnet network and reconnect.';
  return text;
}

export class Wallet {
  signer: ccc.Signer | undefined;
  busy = false;
  private controller = new SignersController();
  private unsubscribe: (() => void) | undefined;
  constructor(private changed: () => Promise<void>) {
    byId<HTMLButtonElement>('connect').onclick = () => {
      void this.discover();
    };
  }
  async selectSigner(signer: ccc.Signer): Promise<void> {
    await this.choose(signer);
  }

  private async discover(): Promise<void> {
    const panel = byId('wallet-options');
    panel.replaceChildren(element('p', uiText('Đang tìm ví…', 'Looking for wallets…')));
    byId<HTMLButtonElement>('connect').disabled = true;
    try {
      await this.controller.refresh(
        client,
        (wallets) => {
          panel.replaceChildren();
          // One passkey wallet offers many address types. Lead with native CKB, fold the rest away.
          const others = element('details');
          const otherButtons = element('div');
          otherButtons.className = 'actions';
          others.append(element('summary', uiText('Loại địa chỉ khác', 'Other address types')), otherButtons);
          for (const wallet of wallets)
            for (const info of wallet.signers) {
              if (info.signer instanceof ccc.SignerDummy) continue;
              const button = element('button', `${wallet.name} · ${info.name}`);
              button.onclick = () => {
                void this.choose(info.signer);
              };
              (info.signer.type === ccc.SignerType.CKB ? panel : otherButtons).append(button);
            }
          if (otherButtons.childElementCount) panel.append(others);
          if (!panel.childElementCount)
            panel.append(
              element(
                'p',
                uiText(
                  'Chưa tìm thấy ví hỗ trợ. Mở ví tương thích CCC và thử lại.',
                  'No supported wallet found. Open a CCC-compatible wallet and try again.',
                ),
              ),
            );
        },
        {
          name: 'CKB handover · testnet',
          icon: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"%3E%3Ctext x="4" y="25" font-size="26"%3E%2B%3C/text%3E%3C/svg%3E',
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
    // Remove the other choices while a connection request is in progress.
    byId('wallet-options').replaceChildren();
    this.signer = undefined;
    byId('balance').textContent = '';
    this.unsubscribe?.();
    try {
      await this.changed();
      await signer.connect();
      await this.assertTestnet(signer);
      this.signer = signer;
      byId('address').textContent = await signer.getRecommendedAddress();
      this.unsubscribe = signer.onReplaced(() => {
        this.signer = undefined;
        byId('address').textContent = uiText(
          'Ví đã đổi. Nối lại để nạp địa chỉ testnet.',
          'Wallet changed. Reconnect to load its testnet address.',
        );
        byId('balance').textContent = '';
        void this.changed().catch((error: unknown) => {
          byId('status').textContent = readableError(error);
        });
      });
    } catch (error) {
      byId('status').textContent = readableError(error);
      byId('address').textContent = uiText('Chưa nối ví.', 'Wallet not connected.');
    } finally {
      this.busy = false;
      byId<HTMLButtonElement>('connect').disabled = false;
      try {
        await this.changed();
      } catch (error) {
        byId('status').textContent = readableError(error);
      }
    }
  }

  async assertTestnet(signer = this.signer): Promise<void> {
    if (!signer || signer.client !== client || !(await signer.getRecommendedAddress()).startsWith('ckt1')) {
      throw new Error('Wrong network. Connect a testnet wallet.');
    }
  }

  async balance(): Promise<void> {
    if (this.signer)
      byId('balance').textContent =
        uiText('Số dư: ', 'Balance: ') +
        ckb(await this.signer.getBalance()) +
        uiText(' (gồm dung lượng đang khoá)', ' (includes locked capacity)');
  }
}

/** Poll without releasing the spending lock on a timeout or RPC outage. */
export async function trackTransaction(hash: ccc.Hex, status: HTMLElement): Promise<void> {
  const link = element('a', uiText('Xem giao dịch', 'View transaction'));
  link.href = `${explorer}/transaction/${hash}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const message = element('span', uiText('Đã gửi. Chờ xác nhận. ', 'Sent. Waiting for commitment. '));
  status.replaceChildren(message, link);
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
      const tx = await client.getTransaction(hash);
      if (tx?.status === 'committed') {
        message.textContent = uiText('Đã xác nhận. ', 'Committed. ');
        return;
      }
      if (tx?.status === 'rejected')
        throw new TransactionRejected(
          tx.reason || 'Transaction rejected by the node. The inputs may have already been spent.',
        );
      message.textContent = uiText('Đã gửi. Chờ xác nhận. ', 'Sent. Waiting for commitment. ');
    } catch (error) {
      if (error instanceof TransactionRejected) throw error;
      message.textContent =
        uiText(
          'Đã gửi, chưa lấy được xác nhận; các nút vẫn khoá. ',
          'Sent. Confirmation unavailable; actions remain locked. ',
        ) + readableError(error);
    }
  }
}
class TransactionRejected extends Error {}

/** Sign an already completed transaction and refuse wallet changes to its body. */
export async function signAndSend(signer: ccc.Signer, tx: ccc.Transaction): Promise<ccc.Hex> {
  const bodyHash = tx.hash();
  const signed = await signer.signOnlyTransaction(tx);
  if (signed.hash() !== bodyHash) throw new Error('Wallet changed the completed transaction. Nothing was sent.');
  return client.sendTransaction(signed);
}
