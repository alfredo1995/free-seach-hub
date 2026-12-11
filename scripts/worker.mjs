import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const wrangler = join(dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js');
const processOptions = {
  stdio: 'inherit',
  env: { ...process.env, WRANGLER_BUILD_PLATFORM: 'node', CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false' },
};
const child = spawn(process.execPath, [wrangler, ...process.argv.slice(2)], processOptions);
child.on('exit', code => { process.exitCode = code ?? 1; });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
