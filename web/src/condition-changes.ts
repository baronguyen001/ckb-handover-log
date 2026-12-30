import type { Document, PhotoInfo } from './document.ts';

export function slotLabel(slot: string): string {
  return slot.charAt(0).toUpperCase() + slot.slice(1);
}
function photoLabel(photo: PhotoInfo | undefined, index: number): string {
  return photo ? `${slotLabel(photo.slot)} photo` : `Photo ${index + 1}`;
}
export function describeDocumentChanges(paths: string[], before: Document, after: Document): string[] {
  const messages = paths.map((path) => {
    const parts = path.split('.');
    const index = Number(parts[1]);
    if (parts[0] === 'photos' && Number.isInteger(index)) {
      const previous = before.photos[index];
      const next = after.photos[index];
      const label = photoLabel(next ?? previous, index);
      if (parts[2] === 'marks') {
        const mark = Number(parts[3]);
        if (Number.isInteger(mark)) {
          const name = `${label}, mark ${mark + 1}`;
          if (parts[4] === 'note') return `${name}: note changed`;
          if (parts[4] === 'x' || parts[4] === 'y') return `${name}: position changed`;
          return `${name} was ${next?.marks[mark] ? 'added' : 'removed'}`;
        }
        return `${label}: marks changed`;
      }
      return `${label} was ${!next ? 'removed' : !previous ? 'added' : 'edited'}`;
    }
    if (parts[0] === 'checklist' && Number.isInteger(index)) {
      const previous = before.checklist[index];
      const next = after.checklist[index];
      const label = next?.label || previous?.label || `Checklist item ${index + 1}`;
      if (parts[2] === 'note') return `${label}: note changed`;
      if (parts[2] === 'ok') return `${label}: status changed`;
      if (parts[2] === 'label') return `Checklist item ${index + 1}: label changed`;
      return `${label} was ${next ? 'added' : 'removed'}`;
    }
    return (
      (
        {
          'item.serial': 'Serial number changed',
          'item.name': 'Camera name changed',
          item: 'Camera details changed',
          note: 'Shared condition notes changed',
          createdAt: 'Document time changed',
          kind: 'Document action changed',
          salt: 'Document identity changed',
          handoverHash: 'Pickup reference changed',
          v: 'Document version changed',
          photos: 'Photo list changed',
          checklist: 'Checklist changed',
        } as Record<string, string>
      )[path] ?? 'Document contents changed'
    );
  });
  return [...new Set(messages)];
}
export function conditionChanges(before: Document, after: Document): string[] {
  if (after.kind === 'close') return ['Closed without the renter. No return condition was agreed.'];
  const messages: string[] = [];
  for (let index = 0; index < Math.max(before.checklist.length, after.checklist.length); index++) {
    const previous = before.checklist[index];
    const next = after.checklist[index];
    const label = next?.label || previous?.label || `Checklist item ${index + 1}`;
    if (!previous) {
      messages.push(`${label}: added to the checklist.`);
      continue;
    }
    if (!next) {
      messages.push(`${label}: removed from the checklist.`);
      continue;
    }
    if (previous.label !== next.label)
      messages.push(`Checklist item ${index + 1}: ${previous.label} changed to ${next.label}.`);
    if (previous.ok !== next.ok)
      messages.push(
        `${label}: ${previous.ok ? 'Checked' : 'Issue'} at pickup; ${next.ok ? 'Checked' : 'Issue'} at return.`,
      );
    if (previous.note !== next.note)
      messages.push(`${label}: note changed from ${previous.note || 'no note'} to ${next.note || 'no note'}.`);
  }
  for (const [index, photo] of after.photos.entries()) {
    const occurrence = after.photos.slice(0, index).filter((p) => p.slot === photo.slot).length;
    const previous = before.photos.filter((p) => p.slot === photo.slot)[occurrence];
    for (const [markIndex, mark] of photo.marks.entries()) {
      const old = previous?.marks.find((m) => m.x === mark.x && m.y === mark.y);
      if (!old)
        messages.push(
          `${slotLabel(photo.slot)} photo, mark ${markIndex + 1}: newly recorded${mark.note ? ` · ${mark.note}` : ''}.`,
        );
      else if (old.note !== mark.note)
        messages.push(
          `${slotLabel(photo.slot)} photo, mark ${markIndex + 1}: note changed to ${mark.note || 'no note'}.`,
        );
    }
  }
  if (before.note !== after.note) messages.push(`Shared condition notes changed to ${after.note || 'no note'}.`);
  return messages;
}
