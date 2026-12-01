import * as esbuild from 'esbuild';
import { rm } from 'node:fs/promises';
for (const name of ['sim', 'modes']) {
  const out = `.test-build/${name}.mjs`;
  await esbuild.build({ entryPoints: [`tests/${name}.test.ts`], outfile: out, bundle: true, platform: 'node', format: 'esm', logLevel: 'warning' });
  await import(`../${out}`);
}
await rm('.test-build', { recursive: true, force: true });
