import type { Document } from './document.ts';
import type { ChainState } from './rentals.ts';

export function isDone(state: ChainState | undefined): boolean {
  return state === 'returned' || state === 'closed' || state === 'removed';
}
export function isEditingReturn(kind: Document['kind'] | undefined, state: ChainState | undefined): boolean {
  return (kind === 'return' || kind === 'close') && !isDone(state);
}
export function recordedMessage(action: Document['kind'] | 'remove'): string {
  return {
    handover: 'Pickup recorded on chain. Both of you should keep the signed file.',
    return: 'Return recorded on chain. Both of you should keep the signed file.',
    close: 'Record closed by the shop. The renter did not sign.',
    remove: 'Record removed. The CKB is back in your wallet.',
  }[action];
}
