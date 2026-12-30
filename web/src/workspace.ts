import type { App } from './app-state.ts';
import { byId, button, element, details } from './ui.ts';
import { GROUPS, groupRental, matchesSearch, dueLabel } from './rentals.ts';
import { stateName } from './chain.ts';
import { review } from './review.ts';
import { renderActions, pickupFile } from './actions.ts';
import { decodeData } from './record.ts';
import { documentHash } from './document.ts';
import { comparison } from './comparison.ts';
import { isDone } from './action-state.ts';

export function renderWorkspace(app: App): void {
  const list = byId('rentals');
  list.replaceChildren();
  const query = byId<HTMLInputElement>('search').value;
  const filter = byId<HTMLSelectElement>('filter').value;
  byId('rental-count').textContent = String(app.rentals.length);
  const rentals = app.rentals
    .filter((r) => matchesSearch(r, query))
    .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || b.updatedAt.localeCompare(a.updatedAt));
  for (const group of GROUPS) {
    const rows = rentals.filter((r) => groupRental(r, app.views.get(r.id)?.state ?? 'unknown') === group);
    if (!rows.length || (filter !== 'all' && filter !== group)) continue;
    const heading = element('h3', `${group} · ${rows.length}`);
    heading.className = 'list-group-title';
    list.append(heading);
    for (const rental of rows) {
      const state = app.views.get(rental.id)?.state ?? 'unknown';
      const item = rental.editor?.document.item ?? rental.files[0]?.document.item;
      const open = button('', () => {
        void app.run(async () => {
          if (app.active) await app.save();
          app.select(rental);
        });
      });
      open.className = `rent-row${app.active?.id === rental.id ? ' selected' : ''}`;
      const content = element('span');
      content.className = 'rent-info';
      content.append(
        element('strong', item?.name || (rental.recordType ? 'Unknown camera' : 'New pickup')),
        element('span', rental.renterName || 'Renter name not entered'),
        element(
          'small',
          `${dueLabel(rental.dueDate)}${state === 'unknown' && rental.txHashes.length ? ' · Check chain status' : ''}`,
        ),
      );
      if (!rental.files.length && (rental.recordType || rental.txHashes.length))
        content.append(element('small', 'File missing on this device'));
      if (rental.sample) content.append(element('small', 'Sample data'));
      if (state === 'closed') content.append(element('small', 'Closed by the shop, renter did not sign'));
      const thumb = element('span');
      thumb.className = 'rental-thumb';
      const first = rental.editor?.photos[0] ?? rental.files[0]?.photos[0];
      if (first) {
        const image = element('img');
        image.src = first.data;
        image.alt = '';
        thumb.append(image);
      } else thumb.textContent = '—';
      open.append(thumb, content);
      list.append(open);
    }
  }
  if (!list.childElementCount) {
    const empty = element('div');
    empty.className = 'empty';
    empty.append(
      element('h3', app.rentals.length ? 'No rentals match' : 'No rentals yet'),
      element(
        'p',
        app.rentals.length
          ? 'Try another search or choose All rentals.'
          : 'Start a new pickup, restore a backup, or load your records from chain.',
      ),
    );
    list.append(empty);
  }
  byId('record-empty').hidden = !!app.active;
  byId('record-content').hidden = !app.active;
  if (!app.active) return;
  const rental = app.active;
  const view = app.views.get(rental.id);
  const done = isDone(view?.state);
  byId<HTMLFieldSetElement>('condition-fields').disabled = done;
  app.editor.setReadOnly(done);
  byId('add-check').hidden = done || (rental.editor?.document.kind ?? 'handover') !== 'handover';
  const pickup = pickupFile(app);
  byId('record-title').textContent = rental.editor?.document.item.name || pickup?.document.item.name || 'Rental record';
  byId('record-subtitle').textContent =
    `${rental.renterName || 'Renter name not entered'} · ${dueLabel(rental.dueDate)}`;
  byId('sample-badge').hidden = !rental.sample;
  byId('record-state').textContent = view
    ? stateName(view.state)
    : rental.txHashes.length
      ? 'Chain status not checked'
      : 'Local draft';
  const alert = byId('record-alert');
  const data = view?.cell ? decodeData(view.cell.outputData) : undefined;
  const missing =
    !!data &&
    (!rental.files.some((f) => documentHash(f.document) === data.handoverHash) ||
      (data.state !== 1 && !rental.files.some((f) => documentHash(f.document) === data.closingHash)));
  alert.textContent = missing
    ? 'File missing on this device. Load the original exchange file in Files to view the signed condition.'
    : view?.message ||
      (rental.txHashes.length && !view
        ? 'Load records from chain to check the current state. Saved files do not establish the current state.'
        : '');
  alert.hidden = !alert.textContent;
  const timeline = byId('timeline');
  timeline.replaceChildren();
  if (view?.events.length)
    for (const event of view.events) {
      const step = element('div');
      step.className = 'time-step';
      step.append(element('strong', event.title), element('span', event.time), details(element('p', event.hash)));
      timeline.append(step);
    }
  else
    for (const title of ['Condition draft', 'Renter signs', 'Shop finishes', 'Camera returned']) {
      const step = element('div');
      step.className = 'time-step pending';
      step.append(
        element('strong', title),
        element('span', title === 'Condition draft' ? 'Saved on this device' : 'Not confirmed'),
      );
      timeline.append(step);
    }
  const overview = byId('overview-document');
  overview.replaceChildren();
  if (pickup) {
    overview.append(element('p', 'Pickup document contents. Shop notes above are separate.'));
    review(overview, pickup);
  } else
    overview.append(
      element('h3', 'No pickup file on this device'),
      element('p', 'Open Condition to create a draft, or load the original file in Files.'),
    );
  const files = byId('file-list');
  files.replaceChildren();
  for (const file of [...rental.files].reverse())
    files.append(
      button(
        `${file.action === 'handover' ? 'Pickup' : file.action === 'return' ? 'Return' : 'Shop close'} · ${file.stage === 'draft' ? 'Draft' : 'Renter signed'} · ${new Date(file.document.createdAt).toLocaleDateString('en-GB')}`,
        () => {
          app.current = file;
          app.render();
          app.tab('files');
        },
      ),
    );
  if (!rental.files.length)
    files.append(element('p', 'No exchange files yet. Prepare a file after recording the condition.'));
  const panel = byId('shop-review');
  panel.replaceChildren();
  if (app.current) review(panel, app.current);
  if (pickup && rental.editor?.document.kind === 'return') {
    byId('comparison').hidden = false;
    comparison(byId('comparison'), pickup, rental.editor);
  }
  renderActions(app);
}
