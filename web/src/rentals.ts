import type { Rental } from './store.ts';
export const GROUPS = [
  'Due today',
  'Status not checked',
  'Drafts',
  'Waiting for renter',
  'Out on rent',
  'Done',
] as const;
export type Group = (typeof GROUPS)[number];
export type ChainState = 'unknown' | 'pending' | 'out' | 'returned' | 'closed' | 'removed';
export function dayKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function dueLabel(due: string, now = new Date()): string {
  if (!due) return 'No return date';
  if (due < dayKey(now)) return 'Overdue';
  if (due === dayKey(now)) return 'Due today';
  return `Due ${new Date(`${due}T12:00:00`).toLocaleDateString('en-GB')}`;
}
export function groupRental(rental: Rental, state: ChainState, now = new Date()): Group {
  if (['returned', 'closed', 'removed'].includes(state)) return 'Done';
  if (state === 'out' && rental.dueDate && rental.dueDate <= dayKey(now)) return 'Due today';
  if (state === 'out') return 'Out on rent';
  if (state === 'pending') return 'Waiting for renter';
  // Something was sent before, so never guess its state from local files.
  if (rental.txHashes.length) return 'Status not checked';
  if (!rental.files.length && !rental.recordType) return 'Drafts';
  return 'Waiting for renter';
}
export function matchesSearch(rental: Rental, query: string): boolean {
  const item = rental.editor?.document.item ?? rental.files[0]?.document.item;
  return [rental.renterName, item?.name, item?.serial, rental.id]
    .join(' ')
    .toLowerCase()
    .includes(query.toLowerCase().trim());
}
