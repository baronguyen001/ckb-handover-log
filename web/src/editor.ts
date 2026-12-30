import { ccc } from '@ckb-ccc/ccc';
import { readDocument, documentHash, type Document, type Checklist, type Slot } from './document.ts';
import type { LocalDraft } from './store.ts';
import { byId, button, element } from './ui.ts';
import { PhotoEditor } from './photo-editor.ts';
import { DEFAULT_ITEMS, followUpChecklist, freshChecklist } from './checklist.ts';

export class ConditionEditor {
  readonly photos: PhotoEditor;
  private base: Document;
  private rows: Checklist[] = [];
  private required: Slot[] | undefined;
  private pickup?: Document;
  private changed: () => void;
  private readOnly = false;
  constructor(changed: () => void) {
    this.changed = changed;
    this.base = this.empty();
    this.photos = new PhotoEditor(byId('photo-editor'), changed);
    byId('add-check').onclick = () => {
      if (this.rows.length < 40) {
        this.rows.push({ label: '', ok: false, note: '' });
        this.renderRows();
        changed();
      }
    };
    for (const id of ['item-name', 'item-serial', 'note']) byId(id).oninput = changed;
  }
  private empty(): Document {
    return {
      v: 1,
      kind: 'handover',
      salt: ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32))),
      item: { name: '', serial: '' },
      checklist: freshChecklist(DEFAULT_ITEMS.map((label) => ({ label }))),
      photos: [],
      note: '',
      createdAt: new Date().toISOString(),
    };
  }
  load(draft?: LocalDraft, pickup?: Document): void {
    this.base = structuredClone(draft?.document ?? this.empty());
    this.pickup = pickup;
    this.required = this.base.kind === 'return' && pickup ? pickup.photos.map((p) => p.slot) : undefined;
    this.rows = structuredClone(this.base.checklist);
    byId<HTMLInputElement>('item-name').value = this.base.item.name;
    byId<HTMLInputElement>('item-serial').value = this.base.item.serial;
    byId<HTMLTextAreaElement>('note').value = this.base.note;
    this.photos.load(this.base.photos, draft?.photos, this.required);
    const returning = this.base.kind !== 'handover';
    byId<HTMLInputElement>('item-name').readOnly = returning;
    byId<HTMLInputElement>('item-serial').readOnly = returning;
    byId('add-check').hidden = returning;
    byId('editor-heading').textContent =
      this.base.kind === 'return'
        ? 'Record the return condition'
        : this.base.kind === 'close'
          ? 'Record the shop closing note'
          : 'Record the pickup condition';
    byId('editor-help').textContent =
      this.base.kind === 'return'
        ? 'Use the pickup checklist and photo positions. Take every return photo again.'
        : this.base.kind === 'close'
          ? 'Explain why you are closing without the renter. This note does not record a return condition.'
          : 'Check the camera together. Add photos, then mark any existing scratches.';
    this.renderRows();
  }
  startReturn(pickup: Document, kind: 'return' | 'close'): void {
    const doc: Document = {
      ...this.empty(),
      kind,
      item: structuredClone(pickup.item),
      checklist: followUpChecklist(kind, pickup.checklist),
      handoverHash: documentHash(pickup),
    };
    this.load({ document: doc, photos: [] }, pickup);
    if (kind === 'return')
      this.photos.load(
        [],
        [],
        pickup.photos.map((p) => p.slot),
      );
  }
  async read(validate = true): Promise<LocalDraft> {
    const { infos, photos } = await this.photos.read();
    const doc: Document = {
      ...this.base,
      item: {
        name: byId<HTMLInputElement>('item-name').value.trim(),
        serial: byId<HTMLInputElement>('item-serial').value.trim(),
      },
      checklist: structuredClone(this.rows),
      photos: infos,
      note: byId<HTMLTextAreaElement>('note').value,
    };
    if (validate && this.required && !this.photos.complete(this.required))
      throw new Error('Take a new photo in every pickup position before preparing the return.');
    if (
      validate &&
      doc.kind === 'return' &&
      this.pickup &&
      infos.some((p) => this.pickup!.photos.some((old) => p.sha256 === old.sha256))
    )
      throw new Error('A pickup photo was reused. Take new photos for the return.');
    return { document: validate ? readDocument(doc) : doc, photos };
  }
  setReadOnly(value: boolean): void {
    if (this.readOnly === value) return;
    this.readOnly = value;
    this.photos.setReadOnly(value);
  }
  private renderRows(): void {
    const target = byId('checklist');
    target.replaceChildren();
    for (const [index, row] of this.rows.entries()) {
      const line = element('div');
      line.className = 'check-row';
      const okLabel = element('label');
      okLabel.className = 'check-target';
      const ok = element('input');
      ok.type = 'checkbox';
      ok.checked = row.ok;
      ok.setAttribute('aria-label', `${row.label || 'Item'} checked`);
      ok.onchange = () => {
        row.ok = ok.checked;
        this.changed();
      };
      okLabel.append(ok);
      const name = element('input');
      name.value = row.label;
      name.maxLength = 200;
      name.setAttribute('aria-label', `Checklist item ${index + 1}`);
      name.readOnly = this.base.kind !== 'handover';
      name.oninput = () => {
        row.label = name.value;
        this.changed();
      };
      const note = element('input');
      note.value = row.note;
      note.maxLength = 2000;
      note.placeholder = 'Condition note';
      note.setAttribute('aria-label', `${row.label || 'Item'} condition note`);
      note.dataset.note = '';
      note.oninput = () => {
        row.note = note.value;
        this.changed();
      };
      line.append(okLabel, name, note);
      if (this.base.kind === 'handover')
        line.append(
          button('Remove', () => {
            this.rows.splice(index, 1);
            this.renderRows();
            this.changed();
          }),
        );
      target.append(line);
    }
  }
}
