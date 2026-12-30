import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ccc } from '@ckb-ccc/ccc';
import { PLAIN_CELLS, signFrozen } from '../src/record.ts';
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export function localClient(sys) {
  return new ccc.ClientPublicTestnet({
    url: 'http://127.0.0.1:28114',
    fallbacks: [],
    scripts: {
      [ccc.KnownScript.Secp256k1Blake160]: sys.secp256k1_blake160_sighash_all.script,
      [ccc.KnownScript.AnyoneCanPay]: sys.anyone_can_pay.script,
      [ccc.KnownScript.NervosDao]: sys.dao.script,
    },
  });
}
// Publishing the contract locks about 29,000 CKB. A shop or renter wallet needs far less.
export async function fund(client, address, amount = 2000) {
  if (!/^ckt1[a-z0-9]{20,250}$/.test(address)) throw new Error('Invalid local faucet address.');
  for (let attempt = 0; ; attempt++) {
    try {
      execSync(`offckb deposit ${address} ${amount} --network devnet`, { stdio: 'pipe', windowsHide: true });
      break;
    } catch (error) {
      if (attempt >= 30 || !/Insufficient CKB|PoolRejected|TransactionFailedToResolve/.test(String(error.stderr)))
        throw new Error(`Local faucet failed: ${String(error.stderr).slice(0, 500)}`);
      await sleep(2000);
    }
  }
  const lock = (await ccc.Address.fromString(address, client)).script;
  for (let i = 0; i < 30; i++) {
    for await (const _ of client.findCells({
      script: lock,
      scriptType: 'lock',
      scriptSearchMode: 'exact',
      filter: PLAIN_CELLS,
      withData: true,
    }))
      return;
    await sleep(1000);
  }
  throw new Error('Local faucet transaction has not reached the indexer.');
}
export async function commit(client, tx) {
  const hash = await client.sendTransaction(tx);
  const result = await client.waitTransaction(hash, 0, 60000);
  if (result?.status !== 'committed') throw new Error(`Not committed: ${hash}`);
  await sleep(1500);
  return hash;
}
export async function setup(path) {
  if (!path) throw new Error('Usage: supply a system-scripts.json path.');
  try {
    await fetch('http://127.0.0.1:28114', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'get_tip_header', params: [] }),
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    throw new Error('Devnet is not running (127.0.0.1:28114). Start it in the main session.');
  }
  const sys = JSON.parse(await readFile(path, 'utf8')).devnet;
  if (!sys?.ckb_js_vm) throw new Error('Missing devnet ckb_js_vm system script.');
  const client = localClient(sys);
  const publisher = new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(randomBytes(32)));
  await fund(client, await publisher.getRecommendedAddress(), 32000);
  let bytes;
  for (let i = 0; ; i++) {
    try {
      bytes = await readFile(new URL('../../contract/dist/handover.bc', import.meta.url));
      break;
    } catch (error) {
      if (error.code !== 'ENOENT' || i >= 60) throw error;
      if (i % 10 === 0) console.log('Waiting for contract/dist/handover.bc…');
      await sleep(1000);
    }
  }
  const code = ccc.hexFrom(bytes);
  const lock = (await publisher.getRecommendedAddressObj()).script;
  const tx = ccc.Transaction.from({ outputs: [{ lock }], outputsData: [code] });
  await tx.completeInputsByCapacity(publisher, undefined, PLAIN_CELLS);
  await tx.completeFeeBy(publisher, undefined, PLAIN_CELLS);
  const hash = await commit(client, await signFrozen(publisher, tx));
  const vm = sys.ckb_js_vm.script;
  const deployment = {
    network: 'testnet',
    vm: { codeHash: vm.codeHash, hashType: vm.hashType, cellDep: vm.cellDeps[0].cellDep },
    handover: {
      codeHash: ccc.hashCkb(code),
      hashType: 'data1',
      cellDep: { outPoint: { txHash: hash, index: 0 }, depType: 'code' },
    },
  };
  return { sys, client, deployment };
}
