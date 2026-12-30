import type { PhotoInfo, Slot } from './document.ts';

/** Keep empty positions empty when a partially photographed return draft is reopened. */
export function positionPhotos(infos: PhotoInfo[], slots: readonly Slot[]): (PhotoInfo | undefined)[] {
  return slots.map((slot, index) => {
    const occurrence = slots.slice(0, index).filter((previous) => previous === slot).length;
    return infos.filter((info) => info.slot === slot)[occurrence];
  });
}
