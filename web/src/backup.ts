import { object } from './document.ts';
import { readRental, sameRental, type Rental } from './store.ts';

export const MAX_BACKUP = 128 * 1024 * 1024;
export async function encodeBackup(rentals: Rental[]): Promise<string> {
  const items = await Promise.all(rentals.map(readRental));
  const body = JSON.stringify({ format: 'handover-log-backup-v1', rentals: items });
  if (new TextEncoder().encode(body).length > MAX_BACKUP)
    throw new Error('Backup exceeds 128 MB. Export exchange files separately.');
  return body;
}
export async function decodeBackup(text: string): Promise<Rental[]> {
  if (new TextEncoder().encode(text).length > MAX_BACKUP) throw new Error('Backup exceeds 128 MB.');
  const data = object(JSON.parse(text));
  if (
    Object.keys(data).sort().join() !== 'format,rentals' ||
    data.format !== 'handover-log-backup-v1' ||
    !Array.isArray(data.rentals) ||
    data.rentals.length > 1000
  )
    throw new Error('Choose a Handover Log backup.');
  const checked: Rental[] = [];
  for (const [index, row] of data.rentals.entries()) {
    try {
      checked.push(await readRental(row));
    } catch (error) {
      throw new Error(`Backup item ${index + 1}: ${error instanceof Error ? error.message : 'Invalid item'}`);
    }
  }
  if (new Set(checked.map((r) => r.id)).size !== checked.length)
    throw new Error('Backup contains duplicate rental IDs.');
  return checked;
}
export type RestorePlan = { additions: Rental[]; conflicts: Rental[]; identical: number };
export function planRestore(existing: Rental[], incoming: Rental[]): RestorePlan {
  const plan: RestorePlan = { additions: [], conflicts: [], identical: 0 };
  for (const row of incoming) {
    const old = existing.find((r) => r.id === row.id);
    if (!old) plan.additions.push(row);
    else if (sameRental(old, row)) plan.identical++;
    else plan.conflicts.push(row);
  }
  return plan;
}
export function restoreItems(plan: RestorePlan, choice: 'skip' | 'keep-both'): Rental[] {
  return [
    ...plan.additions,
    ...(choice === 'keep-both' ? plan.conflicts.map((r) => ({ ...r, id: crypto.randomUUID() })) : []),
  ];
}
export function downloadText(body: string, name: string): void {
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
