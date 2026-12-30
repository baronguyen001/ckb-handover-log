import { canonical, type Checklist } from './document.ts';

export const DEFAULT_ITEMS = ['Camera body', 'Screen', 'Lens', 'Battery', 'Charger', 'Memory card', 'Strap'];
export function freshChecklist(items: readonly { label: string }[]): Checklist[] {
  return items.map(({ label }) => ({ label, ok: false, note: '' }));
}
// Closing alone happens without the camera, so the shop has nothing to check off.
export function followUpChecklist(kind: 'return' | 'close', pickup: readonly { label: string }[]): Checklist[] {
  return kind === 'return' ? freshChecklist(pickup) : [];
}
export function uncheckedWithoutNotes(items: Checklist[]): string[] {
  return items.filter((item) => !item.ok && !item.note.trim()).map((item) => item.label || 'Unnamed item');
}
export function checklistAcknowledgement(items: Checklist[]): string {
  return canonical(items);
}
