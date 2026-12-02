import { cp, mkdir, rm } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
await rm(new URL('dist', root), { recursive: true, force: true });
await mkdir(new URL('dist', root));
await cp(new URL('web', root), new URL('dist', root), { recursive: true });
console.log('Built static website in dist/');

