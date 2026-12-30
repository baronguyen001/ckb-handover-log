import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
test('production build contains no local demo entry, faucet or RPC', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  execFileSync(process.execPath, ['build.mjs'], { cwd: root, stdio: 'pipe', windowsHide: true });
  const names = await readdir(new URL('../dist/', import.meta.url));
  assert.ok(!names.some((name) => /demo/i.test(name)));
  for (const name of names) {
    if (!/\.(js|map|html)$/.test(name)) continue;
    const text = await readFile(new URL(`../dist/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(
      text,
      /local-demo-setup|local-demo-fund|Local demo|127\.0\.0\.1:28114|127\.0\.0\.1:5179|src\/demo\.ts/,
    );
  }
});

test('production assets exclude the sample loader and generated sample camera artwork', async () => {
  for (const name of await readdir(new URL('../dist/', import.meta.url))) {
    if (!/\.(js|map|html)$/.test(name)) continue;
    const body = await readFile(new URL(`../dist/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(
      body,
      /Load sample data|sampleRentals|samplePhoto|Sample camera|Sample renter|src\/sample-data\.ts/,
    );
  }
});
