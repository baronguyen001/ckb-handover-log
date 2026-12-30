import * as bindings from '@ckb-js-std/bindings';
import { HighLevel, hashTypeId, bytesEq } from '@ckb-js-std/core';

const zero = (bytes: Uint8Array) => bytes.every((byte) => byte === 0);

function main(): number {
  const args = HighLevel.loadScript().args;
  if (args.byteLength !== 131) return 10;
  const shop = args.slice(67, 99);
  const renter = args.slice(99, 131);
  if (bytesEq(shop, renter)) return 10;

  const inputs = new HighLevel.QueryIter(bindings.loadCellData, bindings.SOURCE_GROUP_INPUT).toArray();
  const outputs = new HighLevel.QueryIter(bindings.loadCellData, bindings.SOURCE_GROUP_OUTPUT).toArray();
  if (inputs.length > 1 || outputs.length > 1 || (inputs.length === 0 && outputs.length !== 1)) return 11;
  const records = [...inputs, ...outputs].map((data) => new Uint8Array(data));
  if (records.some((data) => data.length !== 66 || data[0] !== 1 || data[1] < 1 || data[1] > 3)) return 12;

  const input = inputs.length ? new Uint8Array(inputs[0]) : null;
  const output = outputs.length ? new Uint8Array(outputs[0]) : null;
  const locks = new HighLevel.QueryIter(HighLevel.loadCellLockHash, bindings.SOURCE_INPUT).toArray();
  const hasShop = locks.some((hash) => bytesEq(hash, shop));
  const hasRenter = locks.some((hash) => bytesEq(hash, renter));

  if (!input && output) {
    if (output[1] !== 1 || zero(output.slice(2, 34)) || !zero(output.slice(34))) return 13;
    const scriptHash = bindings.loadScriptHash();
    let index = 0;
    for (const hash of new HighLevel.QueryIter(HighLevel.loadCellTypeHash, bindings.SOURCE_OUTPUT)) {
      if (hash !== null && bytesEq(hash, scriptHash)) break;
      index++;
    }
    if (!bytesEq(hashTypeId(HighLevel.loadInput(0, bindings.SOURCE_INPUT), index), args.slice(35, 67))) return 14;
    if (!hasShop) return 16;
    if (!hasRenter) return 17;
  } else if (input && output) {
    if (input[1] !== 1 || (output[1] !== 2 && output[1] !== 3)) return 15;
    if (!hasShop) return 16;
    if (output[1] === 2 && !hasRenter) return 17;
    if (!bytesEq(input.slice(2, 34).buffer, output.slice(2, 34).buffer)) return 19;
    if (zero(output.slice(34))) return 20;
  } else if (input) {
    if (!hasShop) return 16;
    if (input[1] === 1) return 21;
  }
  if (output && !bytesEq(HighLevel.loadCellLockHash(0, bindings.SOURCE_GROUP_OUTPUT), shop)) return 18;
  return 0;
}

bindings.exit(main());
