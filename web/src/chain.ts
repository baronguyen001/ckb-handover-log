import { ccc } from '@ckb-ccc/ccc';
import { documentHash, documentDiff } from './document.ts';
import { transaction, type Exchange } from './exchange.ts';
import { decodeData, recordArgs, type Deployment } from './record.ts';
import type { ChainState } from './rentals.ts';
import type { Rental } from './store.ts';
import { describeDocumentChanges } from './condition-changes.ts';

export type ChainView = {
  state: ChainState;
  cell?: ccc.Cell;
  message: string;
  retryAllowed?: boolean;
  events: { title: string; time: string; hash: string }[];
};
export const typeKey = (cell: ccc.Cell) => ccc.hexFrom(cell.cellOutput.type!.toBytes());
export const stateName = (state: ChainState): string =>
  ({
    unknown: 'Chain status not checked',
    pending: 'Waiting for network confirmation',
    out: 'Out on rent',
    returned: 'Returned by both parties',
    closed: 'Closed by the shop, renter did not sign',
    removed: 'Record removed; CKB recovered',
  })[state];
export async function inspectRental(
  client: ccc.Client,
  dep: Deployment,
  rental: Rental,
  live: ccc.Cell[],
): Promise<ChainView> {
  const hashes = rental.files.filter((f) => f.action === 'handover').map((f) => documentHash(f.document));
  const listed = live.find(
    (c) => typeKey(c) === rental.recordType || hashes.includes(decodeData(c.outputData).handoverHash),
  );
  let cell = listed ? await client.getCellLive(listed.outPoint, true) : undefined;
  const lastHash = rental.txHashes.at(-1);
  if (!cell && rental.recordType && lastHash) {
    const latest = await client.getTransaction(lastHash);
    if (latest?.status === 'committed') {
      const index = latest.transaction.outputs.findIndex(
        (o) => o.type && ccc.hexFrom(o.type.toBytes()) === rental.recordType,
      );
      if (index >= 0) cell = await client.getCellLive({ txHash: lastHash, index }, true);
    }
  }
  const result: ChainView = { state: 'unknown', message: '', events: [] };
  if (lastHash && lastHash !== cell?.outPoint.txHash) {
    const last = await client.getTransaction(lastHash);
    if (!last || (last.status !== 'committed' && last.status !== 'rejected'))
      return {
        state: 'pending',
        message: 'A submitted transaction is not confirmed. Wait for its result before signing again.',
        events: [],
      };
  }
  let head: ccc.Hex | undefined;
  if (cell) {
    result.cell = cell;
    result.state =
      decodeData(cell.outputData).state === 1 ? 'out' : decodeData(cell.outputData).state === 2 ? 'returned' : 'closed';
    head = cell.outPoint.txHash;
  } else if (rental.txHashes.length) {
    head = rental.txHashes.at(-1) as ccc.Hex;
    const tx = await client.getTransaction(head);
    if (!tx || tx.status !== 'committed') {
      result.state = tx?.status === 'rejected' ? 'unknown' : 'pending';
      result.retryAllowed = tx?.status === 'rejected';
      result.message =
        tx?.status === 'rejected'
          ? 'The network rejected the last transaction. Check the record before trying again.'
          : 'The last transaction is not confirmed. Check again before signing.';
      return result;
    }
    const output = tx.transaction.outputs.find((o) => o.type && ccc.hexFrom(o.type.toBytes()) === rental.recordType);
    if (output) {
      result.message = 'The saved record is no longer live. Load its latest transaction to check what changed.';
    } else {
      for (const input of tx.transaction.inputs) {
        const old = await client.getCell(input.previousOutput);
        if (old?.cellOutput.type && typeKey(old) === rental.recordType) {
          recordArgs(dep, old.cellOutput.type);
          result.state = 'removed';
          break;
        }
      }
    }
  } else {
    result.message = rental.recordType
      ? 'No live record was found. The saved file is not proof of the current chain state.'
      : 'Local draft. No confirmed record has been found.';
  }
  const seen = new Set<string>();
  const key = cell ? typeKey(cell) : rental.recordType;
  for (let i = 0; head && i < 4 && !seen.has(head); i++) {
    seen.add(head);
    const tx = await client.getTransaction(head);
    if (!tx) break;
    const header = tx.blockHash ? await client.getHeaderByHash(tx.blockHash) : undefined;
    const index = tx.transaction.outputs.findIndex((o) => o.type && ccc.hexFrom(o.type.toBytes()) === key);
    const state =
      index < 0
        ? 'removed'
        : decodeData(tx.transaction.outputsData[index]).state === 1
          ? 'out'
          : decodeData(tx.transaction.outputsData[index]).state === 2
            ? 'returned'
            : 'closed';
    result.events.unshift({
      title: stateName(state),
      time: header ? new Date(Number(header.timestamp)).toLocaleString('en-GB') : 'Not confirmed',
      hash: head,
    });
    head = undefined;
    for (const input of tx.transaction.inputs) {
      const previous = await client.getCell(input.previousOutput);
      if (previous?.cellOutput.type && typeKey(previous) === key) {
        head = previous.outPoint.txHash;
        break;
      }
    }
  }
  if (
    cell &&
    rental.files.length &&
    rental.files.some(
      (f) =>
        documentHash(f.document) !==
        (f.action === 'handover' ? decodeData(cell.outputData).handoverHash : decodeData(cell.outputData).closingHash),
    )
  )
    result.message = 'Saved files differ from the chain. The chain state shown here takes priority.';
  return result;
}
export async function verifyOnChain(
  client: ccc.Client,
  dep: Deployment,
  file: Exchange,
  known: Exchange[] = [],
): Promise<string> {
  const tx = transaction(file);
  const index = tx.outputs.findIndex((o) => {
    if (!o.type) return false;
    try {
      recordArgs(dep, o.type);
      return true;
    } catch {
      return false;
    }
  });
  if (index < 0) return 'Edited: the file has no matching record.';
  const expected = decodeData(tx.outputsData[index]);
  const declared = file.action === 'handover' ? expected.handoverHash : expected.closingHash;
  if (documentHash(file.document) !== declared) {
    const original = known.find((f) => documentHash(f.document) === declared);
    return `Edited: ${original ? describeDocumentChanges(documentDiff(original.document, file.document), original.document, file.document).join('; ') : 'Document differs from the transaction record'}`;
  }
  const committed = await client.getTransaction(tx.hash());
  if (!committed || committed.status !== 'committed') return 'Not on chain yet';
  const output = committed.transaction.outputs[index];
  if (!output?.type?.eq(tx.outputs[index].type!) || committed.transaction.outputsData[index] !== tx.outputsData[index])
    return 'Edited: the transaction differs from the chain record';
  return 'Matches the record on chain';
}
