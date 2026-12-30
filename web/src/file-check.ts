import { documentHash } from './document.ts';
import { transaction, type Exchange } from './exchange.ts';
import { decodeData } from './record.ts';

/** Local consistency only. Chain commitment must still be checked with the node. */
export function checkFileRecord(file: Exchange): void {
  const tx = transaction(file);
  const expectedState = file.action === 'handover' ? 1 : file.action === 'return' ? 2 : 3;
  const hash = documentHash(file.document);
  const matches = tx.outputs.some((output, index) => {
    if (!output.type) return false;
    try {
      const data = decodeData(tx.outputsData[index]);
      return (
        data.state === expectedState &&
        hash === (expectedState === 1 ? data.handoverHash : data.closingHash) &&
        (expectedState === 1 || data.handoverHash === file.document.handoverHash)
      );
    } catch {
      return false;
    }
  });
  if (!matches) throw new Error('Edited: document differs from the transaction record.');
}
