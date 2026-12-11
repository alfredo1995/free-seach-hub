# Continuidade do FREE SEARCH HUB

O repositório mantém um pacote TypeScript genérico e uma API autenticada de pesquisa e descoberta. Leia [README.md](./README.md), [PROJECT_STATUS.md](./PROJECT_STATUS.md) e [PROVIDERS.md](./PROVIDERS.md) para obter o estado operacional e o contrato.

- A API local usa Fastify em `src/api/server.ts`. O Worker usa os mesmos handlers em `src/api/routes.ts`. A produção está em [free-search-hub.alfredogomes1995.workers.dev](https://free-search-hub.alfredogomes1995.workers.dev).
- O Node usa a base configurada por `DATABASE_URL`. Nesta estação, a base operacional local está em `data/free-search-hub.json`. Na Cloudflare, o objeto SQLite guarda configuração, cache, cotas, histórico e fontes. O Cron verifica os projetos a cada minuto.
- Antes de validar mudanças com dados existentes, copie a base para um diretório isolado. Use `npm.cmd test`, `npm.cmd run test:integration`, `npm.cmd run typecheck`, `npm.cmd run lint` e `npm.cmd pack`. Para o Worker, valide também `npm.cmd run cloud -- deploy --dry-run`.
- O modo HTTP opera com custo zero. Confirme a política de cobrança da conta antes de ativar um provedor autenticado. A declaração administrativa e o saldo isolado servem para acompanhamento. Conserve as credenciais atuais e manipule os segredos fora do Git.
- Valide o painel real no Edge e salve novas evidências em `C:\Users\7\Downloads\Evidencias\FREE-SEARCH-HUB\AAAA-MM-DD-NOME-DA-ETAPA\`. Preserve as capturas anteriores e mascare os campos com chaves.
- Os repositórios consumidores mantêm a lógica de poker e de vagas. Use chaves individuais do Hub e acompanhe os totais de cada consumidor por `GET /api/metrics`.
