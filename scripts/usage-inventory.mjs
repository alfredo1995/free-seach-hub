import { execFileSync } from 'node:child_process';
import { basename, resolve } from 'node:path';

const roots = process.argv.slice(2).map(root => resolve(root));
const projects = roots.length ? roots : [process.cwd()];
const technologies = [
  ['Cloudflare Workers', 'serviço externo', 'workers[.]dev|wrangler|vinext.cloud'],
  ['Cloudflare Durable Objects', 'serviço externo', 'durable_objects|durable.object'],
  ['Cloudflare Workers KV', 'serviço externo', 'kv_namespaces|VINEXT_KV_CACHE'],
  ['Cloudflare Cron Triggers', 'serviço externo', '"crons"[[:space:]]*:'],
  ['GitHub Actions', 'serviço externo', 'actions/(checkout|setup-node)|workflow_dispatch'],
  ['Vercel', 'serviço externo', 'vercel[.](app|com)|vercel_[a-z]+'],
  ['Supabase, PostgreSQL e Auth', 'serviço externo', '@supabase/|supabase[.]co'],
  ['Inngest', 'serviço externo', 'inngest'],
  ['Groq', 'serviço externo', 'groq_api_key|api[.]groq[.]com'],
  ['OpenRouter', 'serviço externo', 'openrouter'],
  ['OpenAI API', 'serviço externo', 'openai_api_key|api[.]openai[.]com|from .openai.'],
  ['Gemini', 'serviço externo', 'gemini_api_key|generativelanguage[.]googleapis[.]com'],
  ['Hugging Face', 'serviço externo', 'huggingface[.]co|HF_TOKEN'],
  ['Resend', 'serviço externo', 'resend_api_key|api[.]resend[.]com'],
  ['Telegram Bot API', 'serviço externo', 'api[.]telegram[.]org|telegram_bot_token'],
  ['Oracle Cloud', 'infraestrutura opcional', 'oracle.cloud|always.free'],
  ['Redis e BullMQ', 'autohospedável', 'ioredis|bullmq'],
  ['Next.js e React', 'dependência local', '"(next|react)"[[:space:]]*:'],
  ['Node.js e TypeScript', 'dependência local', '"(node|typescript)"[[:space:]]*:'],
  ['Fastify', 'dependência local', '"fastify"[[:space:]]*:'],
  ['SQLite e JSON', 'persistência local', 'better-sqlite3|JsonStorageManager'],
  ['Cline', 'agente de desenvolvimento', '"cline"|cline[.]bot'],
  ['Kilo Code', 'agente de desenvolvimento', 'kilocode|kilo[.]ai'],
  ['Codex', 'agente de desenvolvimento', 'openai-codex|codex-cli'],
  ['Claude Code', 'agente de desenvolvimento', 'claude-code'],
  ['GitHub Copilot', 'agente de desenvolvimento', 'github.copilot|github-copilot'],
  ['AI Hub', 'projeto candidato', 'ai[ -]hub|cline-hub'],
];

const included = ['*.ts', '*.tsx', '*.mjs', '*.js', '*.jsonc', '*package.json', '*.toml', '*.yaml', '*.yml', '*.sql', '.env.example', '*.sh'];
const excluded = [':!audit/**', ':!**/*.test.*', ':!**/*.spec.*', ':!**/vendor/**', ':!**/fixtures/**'];

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

const inventory = projects.map(root => {
  const revision = git(root, ['rev-parse', '--short', 'HEAD']);
  const matches = technologies.flatMap(([service, classification, pattern]) => {
    let output;
    try { output = git(root, ['grep', '-I', '-i', '-l', '-E', '-e', pattern, 'HEAD', '--', ...included, ...excluded]); }
    catch (error) { if (error.status === 1) return []; throw error; }
    const files = output.split(/\r?\n/).map(path => path.replace(/^HEAD:/, ''));
    return [{ service, classification, matchingFiles: files.length, evidence: files.slice(0, 5) }];
  });
  return { repository: basename(root), revision, matches };
});

console.log(JSON.stringify({ collectedAt: new Date().toISOString(), inventory }, null, 2));
