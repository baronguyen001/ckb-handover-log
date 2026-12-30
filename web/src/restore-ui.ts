import {
  MAX_BACKUP,
  encodeBackup,
  decodeBackup,
  planRestore,
  restoreItems,
  downloadText,
  type RestorePlan,
} from './backup.ts';
import type { App } from './app-state.ts';
import { byId, element } from './ui.ts';
export function setupBackup(app: App): void {
  let plan: RestorePlan | undefined;
  byId('backup').onclick = () => {
    void app.run(async () => {
      if (!app.store) throw new Error('Browser storage is not ready.');
      if (app.active) await app.save();
      downloadText(
        await encodeBackup(await app.store.all()),
        `handover-log-backup-${new Date().toISOString().slice(0, 10)}.json`,
      );
      byId('status').textContent =
        'Backup downloaded. Keep it somewhere safe; it includes private shop notes and photos.';
    });
  };
  byId<HTMLInputElement>('restore').onchange = () => {
    void app.run(async () => {
      plan = undefined;
      const file = byId<HTMLInputElement>('restore').files?.[0];
      if (!file) return;
      if (file.size > MAX_BACKUP) throw new Error('Backup exceeds 128 MB.');
      if (app.active) await app.save();
      const incoming = await decodeBackup(await file.text());
      plan = planRestore(app.rentals, incoming);
      byId('restore-summary').textContent =
        `${incoming.length} items checked. ${plan.additions.length} new; ${plan.conflicts.length} different copies; ${plan.identical} already saved. Nothing has been written yet. Existing rentals will be kept.`;
      const rows = byId('restore-items');
      rows.replaceChildren();
      for (const row of incoming)
        rows.append(
          element(
            'p',
            `${row.editor?.document.item.name ?? row.files[0]?.document.item.name ?? 'Rental'} · ${row.renterName || 'Unnamed renter'} · ${plan.conflicts.includes(row) ? 'Different copy: choose skip or keep both' : plan.additions.includes(row) ? 'New item' : 'Already saved'}`,
          ),
        );
      byId('restore-panel').hidden = false;
      byId('shop-screen').hidden = true;
      byId('status').textContent = 'Backup checked. Review the items and choose how to restore.';
    });
  };
  for (const [id, choice] of [
    ['restore-skip', 'skip'],
    ['restore-both', 'keep-both'],
  ] as const)
    byId(id).onclick = () => {
      void app.run(async () => {
        if (!plan || !app.store) return;
        const rows = restoreItems(plan, choice);
        await app.store.putMany(rows);
        app.rentals = await app.store.all();
        plan = undefined;
        app.views.clear();
        byId('restore-panel').hidden = true;
        byId('shop-screen').hidden = false;
        app.render();
        byId('status').textContent =
          `${rows.length} rentals restored. Load records from chain to check their current state.`;
        byId<HTMLInputElement>('restore').value = '';
      });
    };
  byId('restore-cancel').onclick = () => {
    plan = undefined;
    byId('restore-panel').hidden = true;
    byId('shop-screen').hidden = false;
    byId<HTMLInputElement>('restore').value = '';
  };
}
