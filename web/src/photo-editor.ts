import { SLOTS, photoHash, resizePhoto, type Photo, type PhotoInfo, type Slot } from './document.ts';
import { button, element, readableError } from './ui.ts';
import { photoImage, zoomPhoto } from './photo-view.ts';
import { capturePhoto } from './camera.ts';
import { positionPhotos } from './photo-positions.ts';
import { slotLabel } from './condition-changes.ts';

type Entry = { slot: Slot; photo?: Photo; info?: PhotoInfo };
export class PhotoEditor {
  private entries: Entry[] = SLOTS.map((slot) => ({ slot }));
  private selected = 0;
  private marking = false;
  private locked = false;
  private readOnly = false;
  private message = '';
  private sequence = 0;
  private fixedSlots = false;
  private target: HTMLElement;
  private changed: () => void;
  constructor(target: HTMLElement, changed: () => void) {
    this.target = target;
    this.changed = changed;
    this.render();
  }
  load(infos: PhotoInfo[] = [], photos: Photo[] = [], required?: Slot[]): void {
    this.sequence++;
    this.fixedSlots = required !== undefined;
    const positioned = positionPhotos(infos, required ?? SLOTS);
    this.entries = (required ?? SLOTS).map((slot, i) => {
      const info = positioned[i];
      return {
        slot,
        info: info ? structuredClone(info) : undefined,
        photo: info ? photos.find((p) => p.name === info.name) : undefined,
      };
    });
    // Multiple other photos are allowed, up to six photos in total.
    if (!required)
      for (const info of infos.filter((p) => p.slot === 'other').slice(1))
        this.entries.push({
          slot: 'other',
          info: structuredClone(info),
          photo: photos.find((p) => p.name === info.name),
        });
    this.selected = 0;
    this.message = '';
    this.render();
  }
  async read(): Promise<{ infos: PhotoInfo[]; photos: Photo[] }> {
    const filled = this.entries.filter((e) => e.photo && e.info);
    return { infos: structuredClone(filled.map((e) => e.info!)), photos: structuredClone(filled.map((e) => e.photo!)) };
  }
  setLocked(value: boolean): void {
    this.locked = value;
    this.render();
  }
  setReadOnly(value: boolean): void {
    this.readOnly = value;
    if (value) this.marking = false;
    this.render();
  }
  complete(slots: Slot[]): boolean {
    return slots.every(
      (slot, index) =>
        this.entries[index]?.slot === slot && this.entries[index]?.info?.slot === slot && this.entries[index]?.photo,
    );
  }
  private render(): void {
    this.target.replaceChildren();
    const entry = this.entries[this.selected];
    if (!entry) {
      this.target.append(element('p', 'No photo positions were included at pickup.'));
      return;
    }
    const nav = element('div');
    nav.className = 'slot-tabs';
    this.entries.forEach((e, i) => {
      const tab = button(`${slotLabel(e.slot)}${e.photo ? ' · added' : ''}`, () => {
        this.selected = i;
        this.marking = false;
        this.render();
      });
      tab.setAttribute('aria-pressed', String(i === this.selected));
      nav.append(tab);
    });
    const stage = entry.photo ? photoImage(entry.photo, entry.info) : element('div');
    stage.classList.add('capture-stage');
    if (!entry.photo) {
      const guide = element('div');
      guide.className = 'alignment-frame';
      guide.append(
        element('strong', `Camera ${entry.slot}`),
        element('p', 'Keep the whole area inside the frame. Use even light.'),
      );
      stage.append(guide);
    }
    if (this.marking && entry.photo && !this.readOnly) {
      stage.classList.add('mark-mode');
      stage.tabIndex = 0;
      stage.setAttribute('role', 'button');
      stage.setAttribute('aria-label', 'Tap the photo to mark a scratch. Press Enter to mark the centre.');
      const add = (x: number, y: number) => {
        if (!entry.info || entry.info.marks.length >= 10) {
          this.message = 'Use at most 10 marks per photo.';
          this.render();
          return;
        }
        entry.info.marks.push({ x, y, note: '' });
        this.changed();
        this.render();
      };
      stage.onclick = (event) => {
        const rect = stage.getBoundingClientRect();
        add(
          Math.max(0, Math.min(1000, Math.round(((event.clientX - rect.left) / rect.width) * 1000))),
          Math.max(0, Math.min(1000, Math.round(((event.clientY - rect.top) / rect.height) * 1000))),
        );
      };
      stage.onkeydown = (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          add(500, 500);
        }
      };
    }
    const input = element('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.setAttribute('capture', 'environment');
    input.hidden = true;
    const accept = (file: File) => {
      const sequence = this.sequence;
      this.locked = true;
      this.message = 'Preparing photo...';
      this.render();
      void (async () => {
        try {
          if (!entry.photo && this.entries.filter((e) => e.photo).length >= 6)
            throw new Error('Use at most six photos. Remove one before adding another.');
          const photo = await resizePhoto(file);
          let suffix = 1;
          while (this.entries.some((other) => other !== entry && other.photo?.name === `${entry.slot}-${suffix}.jpg`))
            suffix++;
          photo.name = `${entry.slot}-${suffix}.jpg`;
          const sha256 = await photoHash(photo.data);
          if (sequence !== this.sequence) return;
          entry.photo = photo;
          entry.info = { name: photo.name, slot: entry.slot, sha256, marks: [] };
          this.message = 'Photo added. Tap Mark scratches to record an existing mark.';
          this.changed();
        } catch (error) {
          this.message = readableError(error);
        } finally {
          this.locked = false;
          this.render();
        }
      })();
    };
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) accept(file);
    };
    const tools = element('div');
    tools.className = 'actions';
    tools.append(
      button(
        entry.photo ? 'Retake photo' : `Take ${entry.slot} photo`,
        () => {
          void capturePhoto(entry.slot)
            .then((file) => {
              if (file) accept(file);
            })
            .catch((error) => {
              this.message = readableError(error);
              this.render();
            });
        },
        true,
      ),
      button('Choose new photo', () => input.click()),
    );
    if (entry.photo) {
      tools.append(
        button(this.marking ? 'Finish marking' : 'Mark scratches', () => {
          this.marking = !this.marking;
          this.render();
        }),
      );
      tools.append(button('Enlarge', () => zoomPhoto(entry.photo!, entry.info)));
      tools.append(
        button('Remove photo', () => {
          entry.photo = undefined;
          entry.info = undefined;
          this.changed();
          this.render();
        }),
      );
    }
    if (!this.fixedSlots && this.entries.length < 11)
      tools.append(
        button('Add other position', () => {
          this.entries.push({ slot: 'other' });
          this.selected = this.entries.length - 1;
          this.marking = false;
          this.render();
        }),
      );
    const strip = element('div');
    strip.className = 'thumb-strip';
    this.entries.forEach((e, index) => {
      const thumb = button('', () => {
        this.selected = index;
        this.marking = false;
        this.render();
      });
      thumb.setAttribute('aria-label', `View ${e.slot} photo ${index + 1}`);
      if (e.photo) {
        const image = element('img');
        image.src = e.photo.data;
        image.alt = e.slot;
        thumb.append(image);
      } else thumb.append(element('span', slotLabel(e.slot)));
      thumb.setAttribute('aria-pressed', String(index === this.selected));
      strip.append(thumb);
    });
    this.target.append(nav, stage, tools, input, strip);
    for (const [index, mark] of (entry.info?.marks ?? []).entries()) {
      const row = element('label');
      row.className = 'mark-row';
      const note = element('input');
      note.maxLength = 200;
      note.value = mark.note;
      note.placeholder = 'Describe this scratch';
      note.setAttribute('aria-label', `Mark ${index + 1} note`);
      note.oninput = () => {
        mark.note = note.value;
        this.changed();
      };
      row.append(
        element('span', `${index + 1}`),
        note,
        button('Remove', () => {
          entry.info!.marks.splice(index, 1);
          this.changed();
          this.render();
        }),
      );
      this.target.append(row);
    }
    const status = element('p', this.message || 'Up to six photos. Marks are included in the signed document.');
    status.className = 'hint';
    status.setAttribute('role', 'status');
    this.target.append(status);
    for (const node of this.target.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button,input'))
      node.disabled = this.locked || this.readOnly;
  }
}
