import { ccc } from '@ckb-ccc/ccc';
import { startApp } from './app.ts';
import { useClient, byId, readableError } from './ui.ts';
import type { Deployment } from './record.ts';
import { button } from './ui.ts';
import { sampleRentals } from './sample-data.ts';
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
  const app = startApp(deployment, async (role) => (role === 'Shop' ? shop : renter));
  const load = button('Load sample data', () => {
    void app.run(async () => {
      if (!app.store) throw new Error('Browser storage is not ready. Try again.');
      if (app.rentals.some((r) => r.sample))
        throw new Error('Sample data is already loaded. Your saved drafts have been kept.');
      const rows = await sampleRentals();
      const renterAddress = await renter.getRecommendedAddress();
      rows.forEach((row) => {
        row.renterAddress = renterAddress;
      });
      await app.store.putMany(rows);
      app.rentals.push(...rows);
      app.select(rows[0]);
      app.tab('condition');
      byId('status').textContent = 'Sample data loaded: two local pickup drafts. Nothing has been sent.';
    });
  });
  byId('demo-label').after(load);
}
byId('demo-label').textContent = 'Local demo';
byId('demo-label').hidden = false;
byId('status').textContent = 'Local demo: funding two temporary wallets…';
void demo().catch((error) => {
  byId('status').textContent = readableError(error);
});
