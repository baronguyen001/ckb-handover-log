import { ccc } from '@ckb-ccc/ccc';
import type { App } from './app-state.ts';
import { byId, client } from './ui.ts';
import { newRental, type Rental } from './store.ts';
import { listRecords, recordArgs } from './record.ts';
import { inspectRental, typeKey } from './chain.ts';
import { transaction } from './exchange.ts';

export async function refreshRecords(app: App): Promise<void> {
  const deployment = app.deployment;
  if (!deployment)
    throw new Error('Chain records are unavailable until the shop configures this app. Local drafts still work.');
  if (!app.store) throw new Error('Browser storage is not ready.');
  app.views.clear();
  let address = byId<HTMLInputElement>('shop-address').value.trim();
  if (!address) {
    const signer = await app.signer();
    address = await signer.getRecommendedAddress();
    byId<HTMLInputElement>('shop-address').value = address;
  }
  const lock = (await ccc.Address.fromString(address, client)).script;
  const cells = await listRecords(client, deployment, lock);
  const discovered: Rental[] = [];
  for (const cell of cells) {
    const key = typeKey(cell);
    const match = app.rentals.find(
      (r) =>
        r.recordType === key ||
        r.files.some(
          (f) =>
            f.action === 'handover' &&
            transaction(f).outputs.some((o) => o.type && ccc.hexFrom(o.type.toBytes()) === key),
        ),
    );
    if (!match) {
      const row = newRental();
      row.recordType = key;
      row.txHashes = [cell.outPoint.txHash];
      discovered.push(row);
    }
  }
  await app.store.putMany(discovered);
  app.rentals.push(...discovered);
  const views = new Map(app.views);
  for (const rental of app.rentals) {
    if (rental.files.length && !rental.files.some((f) => f.shop === address)) continue;
    views.set(rental.id, await inspectRental(client, deployment, rental, cells));
  }
  app.views = views;
  app.render();
  byId('status').textContent =
    app.recordedStatus ?? 'Records loaded from the node. Chain state takes priority over saved files.';
}
export async function loadHistory(app: App): Promise<void> {
  const deployment = app.deployment;
  const hash = byId<HTMLInputElement>('lookup').value.trim();
  if (!deployment || !app.store || !/^0x[0-9a-f]{64}$/i.test(hash))
    throw new Error('Enter a valid transaction hash in Technical details.');
  const result = await client.getTransaction(hash);
  if (!result || result.status !== 'committed') throw new Error('No confirmed transaction was found.');
  const cells: ccc.Cell[] = [];
  for (const [i, output] of result.transaction.outputs.entries()) {
    if (!output.type) continue;
    try {
      recordArgs(deployment, output.type);
    } catch {
      continue;
    }
    cells.push(
      ccc.Cell.from({
        outPoint: { txHash: hash, index: i },
        cellOutput: output,
        outputData: result.transaction.outputsData[i],
      }),
    );
  }
  // Removal has no record output. Resolve the consumed record instead.
  if (!cells.length)
    for (const input of result.transaction.inputs) {
      const old = await client.getCell(input.previousOutput);
      if (!old?.cellOutput.type) continue;
      try {
        recordArgs(deployment, old.cellOutput.type);
        cells.push(old);
      } catch {
        /* Unrelated input. */
      }
    }
  if (!cells.length) throw new Error('This transaction has no Handover Log record.');
  for (const cell of cells) {
    let row = app.rentals.find((r) => r.recordType === typeKey(cell));
    if (!row) {
      row = newRental();
      row.recordType = typeKey(cell);
      app.rentals.push(row);
    }
    if (!row.txHashes.includes(hash)) row.txHashes.push(hash);
    await app.store.put(row);
    byId<HTMLInputElement>('shop-address').value = ccc.Address.from({
      prefix: 'ckt',
      script: cell.cellOutput.lock,
    }).toString();
    app.select(row);
  }
  await refreshRecords(app);
}
