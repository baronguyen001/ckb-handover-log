// A floating card for the waits around a transaction. It sits on <body> because <main> is inert while busy.
export const STEPS = ['Sign in your wallet', 'Sending', 'Waiting for confirmation'] as const;
export type Step = 0 | 1 | 2;
const EXPLORER = 'https://testnet.explorer.nervos.org/transaction/';

let card: HTMLElement | undefined;
let timer: ReturnType<typeof setInterval> | undefined;

function child(parent: HTMLElement, tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}

export function showProgress(step: Step, hash?: string): void {
  hideProgress();
  card = child(document.body, 'div', 'progress-card');
  card.setAttribute('role', 'status');
  const head = child(card, 'div', 'progress-head');
  child(head, 'span', 'spinner').setAttribute('aria-hidden', 'true');
  child(head, 'strong', '', STEPS[step]);
  const elapsed = child(head, 'span', 'progress-time', '0 s');
  const list = child(card, 'ol', 'progress-steps');
  STEPS.forEach((label, index) => child(list, 'li', index < step ? 'done' : index === step ? 'now' : '', label));
  child(
    card,
    'p',
    'hint',
    step === 0 ? 'Finish in the wallet window.' : 'This usually takes under a minute. Keep this page open.',
  );
  if (hash) {
    const link = child(card, 'a', '', 'View the transaction') as HTMLAnchorElement;
    link.href = EXPLORER + hash;
    link.target = '_blank';
    link.rel = 'noopener';
  }
  const started = Date.now();
  timer = setInterval(() => {
    elapsed.textContent = `${Math.round((Date.now() - started) / 1000)} s`;
  }, 1000);
}

export function hideProgress(): void {
  clearInterval(timer);
  card?.remove();
  card = undefined;
}
