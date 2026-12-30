import type { Document, Photo } from './document.ts';
import { button, element } from './ui.ts';
import { photoImage } from './photo-view.ts';
import { conditionChanges, slotLabel } from './condition-changes.ts';
export function comparison(
  target: HTMLElement,
  before: { document: Document; photos: Photo[] },
  after: { document: Document; photos: Photo[] },
): void {
  let selected = 0;
  let side = false;
  const showChanges = () => {
    target.append(element('h3', 'What changed'));
    const changes = conditionChanges(before.document, after.document);
    if (!changes.length) target.append(element('p', 'No differences recorded'));
    else {
      const list = element('ul');
      list.className = 'condition-differences';
      list.append(...changes.map((message) => element('li', message)));
      target.append(list);
    }
  };
  const render = () => {
    target.replaceChildren(element('h2', 'Compare pickup and return'));
    const info = before.document.photos[selected];
    if (!info) {
      target.append(element('p', 'No pickup photos to compare.'));
      showChanges();
      return;
    }
    const earlier = before.photos.find((p) => p.name === info.name);
    const ordinal = before.document.photos.slice(0, selected).filter((p) => p.slot === info.slot).length;
    const next = after.document.photos.filter((p) => p.slot === info.slot)[ordinal];
    const later = after.photos.find((p) => p.name === next?.name);
    const stage = element('div');
    stage.className = side ? 'compare side' : 'compare';
    if (earlier && later) {
      const first = photoImage(earlier);
      first.classList.add('before');
      const last = photoImage(later);
      last.classList.add('after');
      stage.append(last, first);
      if (!side) {
        const divider = element('span');
        divider.className = 'compare-divider';
        stage.append(divider);
        const slider = element('input');
        slider.type = 'range';
        slider.min = '0';
        slider.max = '100';
        slider.value = '50';
        slider.setAttribute('aria-label', 'Compare pickup and return photos');
        slider.oninput = () => stage.style.setProperty('--split', `${slider.value}%`);
        stage.append(slider);
      }
    } else stage.append(element('p', later ? 'Pickup photo is missing.' : 'Take a new return photo in this position.'));
    const labels = element('div');
    labels.className = 'between actions';
    labels.append(
      element('span', `Pickup · ${slotLabel(info.slot)}`),
      element('span', `Return · ${slotLabel(info.slot)}`),
    );
    target.append(
      stage,
      labels,
      button(side ? 'Use slider' : 'View side by side', () => {
        side = !side;
        render();
      }),
    );
    const thumbs = element('div');
    thumbs.className = 'thumb-strip';
    before.document.photos.forEach((p, index) => {
      const tab = button(slotLabel(p.slot), () => {
        selected = index;
        render();
      });
      tab.setAttribute('aria-pressed', String(selected === index));
      thumbs.append(tab);
    });
    target.append(thumbs);
    showChanges();
    target.append(element('p', 'Photos show condition. They do not prove who caused damage.'));
  };
  render();
}
