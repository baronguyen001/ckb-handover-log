import * as esbuild from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
await Promise.all(['index.html', 'deploy.html', 'style.css'].map((file) => copyFile(file, `dist/${file}`)));
const options = {
  entryPoints: ['src/main.ts', 'src/deploy.ts'],
  bundle: true,
  outdir: 'dist',
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  sourcemap: true,
  logLevel: 'info',
};
if (process.argv.includes('--serve')) {
  const context = await esbuild.context(options);
  await context.watch();
  await context.serve({ host: '127.0.0.1', port: 5178, servedir: 'dist' });
  console.log('Handover dApp: http://127.0.0.1:5178');
} else {
  await esbuild.build(options);
}
