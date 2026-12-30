import { ccc } from '@ckb-ccc/ccc';
import { startApp } from './app.ts';
import { useClient, byId, readableError } from './ui.ts';
import type { Deployment } from './record.ts';
async function demo(): Promise<void> {
  const { sys, deployment } = (await (await fetch('/local-demo-setup')).json()) as {
    sys: Record<string, { script: ccc.ScriptInfoLike }>;
    deployment: Deployment;
  };
  const client = new ccc.ClientPublicTestnet({
    url: 'http://127.0.0.1:28114',
    fallbacks: [],
    scripts: {
      [ccc.KnownScript.Secp256k1Blake160]: sys.secp256k1_blake160_sighash_all.script,
      [ccc.KnownScript.AnyoneCanPay]: sys.anyone_can_pay.script,
      [ccc.KnownScript.NervosDao]: sys.dao.script,
    },
  });
  useClient(client);
  const shop = new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32))));
  const renter = new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32))));
  for (const signer of [shop, renter]) {
    const response = await fetch('/local-demo-fund', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: await signer.getRecommendedAddress() }),
    });
    if (!response.ok) throw new Error(await response.text());
  }
  byId<HTMLInputElement>('shop-address').value = await shop.getRecommendedAddress();
  byId<HTMLInputElement>('renter-address').value = await renter.getRecommendedAddress();
  startApp(deployment, async (role) => (role === 'Shop' ? shop : renter));
}
byId('demo-label').textContent = 'Local demo';
byId('status').textContent = 'Local demo: funding two temporary wallets…';
void demo().catch((error) => {
  byId('status').textContent = readableError(error);
});
