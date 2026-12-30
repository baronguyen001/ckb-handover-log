import { byId, type Wallet } from './ui.ts';

export function shortAddress(address: string): string {
  return address.length > 14 ? `${address.slice(0, 8)}...${address.slice(-6)}` : address;
}
export function showWalletPanel(open: boolean): void {
  byId('wallet-panel').hidden = !open;
  byId('wallet-toggle').setAttribute('aria-expanded', String(open));
}
export function renderWalletButton(wallet: Wallet, busy: boolean): void {
  const toggle = byId<HTMLButtonElement>('wallet-toggle');
  const address = byId('address').textContent ?? '';
  const connected = !!wallet.signer && address.startsWith('ckt1');
  toggle.textContent = connected ? shortAddress(address) : 'Wallet';
  toggle.title = connected ? address : 'Open wallet options';
  toggle.disabled = busy || wallet.busy;
}
export function setupWalletPanel(wallet: Wallet): void {
  byId('wallet-toggle').onclick = () => {
    const open = byId('wallet-panel').hidden;
    showWalletPanel(open);
    if (open && !wallet.signer) byId<HTMLButtonElement>('connect').click();
  };
  byId('wallet-close').onclick = () => {
    showWalletPanel(false);
    byId('wallet-toggle').focus();
  };
  // The open panel covers the record tabs, so a click anywhere else puts it away.
  // Capture phase: runs before the click handler, so a handler that opens the panel still wins.
  document.addEventListener(
    'click',
    (event) => {
      const path = event.composedPath();
      if (path.includes(byId('wallet-panel')) || path.includes(byId('wallet-toggle'))) return;
      showWalletPanel(false);
    },
    true,
  );
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !byId('wallet-panel').hidden) {
      showWalletPanel(false);
      byId('wallet-toggle').focus();
    }
  });
}
