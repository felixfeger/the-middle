// `npm run build` writes the deployable site to dist/. `npm run dev` rebuilds and serves it.
import * as esbuild from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
const dev = process.argv.includes('--serve');
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('public', 'dist', { recursive: true });
const options = { entryPoints: ['src/main.tsx'], outfile: 'dist/app.js', bundle: true, format: 'esm', target: 'es2022', jsx: 'automatic', minify: !dev, sourcemap: dev, define: { 'process.env.NODE_ENV': dev ? '"development"' : '"production"' }, logLevel: 'info' };
if (dev) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: 'dist', fallback: 'dist/index.html' });
  console.log(`http://localhost:${port}`);
} else await esbuild.build(options);
