import { readFile } from 'node:fs/promises';

const importKey = process.env.FSH_IMPORT_KEY;
const base = process.env.FSH_WORKER_URL;
if (!base || !importKey) throw new Error('Defina FSH_WORKER_URL e FSH_IMPORT_KEY');
const target = new URL('/api/admin/import-local-state', base);
const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
if (target.protocol !== 'https:' && !(loopback && target.protocol === 'http:')) throw new Error('Use HTTPS para a importação');
const source = process.argv[2] ?? 'data/free-search-hub.json';
const snapshot = await readFile(source);
const result = await fetch(target, {
  method: 'POST',
  redirect: 'error',
  headers: { Authorization: 'Bearer ' + importKey, 'Content-Type': 'application/json' },
  body: snapshot,
});
if (result.status !== 201) throw new Error(`Importação recusada (HTTP ${result.status})`);
console.log('Registros importados', await result.json());
