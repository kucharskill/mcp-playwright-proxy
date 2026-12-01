import { readFileSync } from 'node:fs';
export const metadata = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const info = { name: metadata.name, version: metadata.version };
