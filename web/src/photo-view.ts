import { element, button } from './ui.ts';
import type { Photo, PhotoInfo } from './document.ts';
import { slotLabel } from './condition-changes.ts';

export function photoImage(photo: Photo, info?: PhotoInfo): HTMLElement {
  const stage = element('div');
  stage.className = 'photo-stage';
  const image = element('img');
  image.src = photo.data;
  image.alt = info ? `${info.slot}: ${photo.name}` : photo.name;
  stage.append(image);
  for (const [index, mark] of (info?.marks ?? []).entries()) {
    const pin = element('span', String(index + 1));
    pin.className = 'pin';
    pin.style.left = `${mark.x / 10}%`;
    pin.style.top = `${mark.y / 10}%`;
    pin.title = mark.note;
    stage.append(pin);
  }
  return stage;
}
export function zoomPhoto(photo: Photo, info?: PhotoInfo): void {
  const dialog = element('dialog');
  dialog.className = 'photo-dialog';
  const title = element('h2', info ? `${info.slot} · ${photo.name}` : photo.name);
  dialog.append(
    button('Close photo', () => dialog.close()),
    title,
    photoImage(photo, info),
  );
  for (const [index, mark] of (info?.marks ?? []).entries())
    dialog.append(element('p', `${index + 1}. ${mark.note || 'Marked area'}`));
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
export function gallery(photos: Photo[], infos: PhotoInfo[]): HTMLElement {
  const target = element('div');
  target.className = 'photo-grid';
  if (!photos.length) target.append(element('p', 'No photos were included in this document.'));
  for (const photo of photos) {
    const info = infos.find((p) => p.name === photo.name);
    const figure = element('figure');
    const open = button('', () => zoomPhoto(photo, info));
    open.className = 'photo-open';
    open.setAttribute('aria-label', `Enlarge ${info?.slot ?? ''} photo`);
    open.append(photoImage(photo, info));
    figure.append(
      open,
      element(
        'figcaption',
        `${info ? slotLabel(info.slot) : ''}${info?.marks.length ? ` · ${info.marks.length} ${info.marks.length === 1 ? 'mark' : 'marks'}` : ''}`,
      ),
    );
    target.append(figure);
  }
  return target;
}
