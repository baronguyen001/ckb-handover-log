import type { App } from './app-state.ts';
import { documentHash } from './document.ts';
import { decodeData } from './record.ts';
import type { Exchange } from './exchange.ts';

export function pickupFile(app: App): Exchange | undefined {
  const cell = app.active && app.views.get(app.active.id)?.cell;
  return app.active?.files.find(
    (f) => f.action === 'handover' && (!cell || documentHash(f.document) === decodeData(cell.outputData).handoverHash),
  );
}
export function rememberFile(files: Exchange[], file: Exchange): void {
  const index = files.findIndex((f) => f.draftHash === file.draftHash && f.stage === file.stage);
  if (index >= 0) files[index] = structuredClone(file);
  else files.push(structuredClone(file));
}
