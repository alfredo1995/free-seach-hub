# Free Search Hub

API unificada para consultar provedores gratuitos de pesquisa na web. Uma aplicação envia a consulta com sua chave individual, e o Hub escolhe um provedor elegível. Quando uma tentativa falha, retorna vazia ou atinge um limite, a pesquisa automática segue com o próximo provedor elegível.

[Painel em produção](https://free-search-hub.alfredogomes1995.workers.dev/admin) · [Status da API](https://free-search-hub.alfredogomes1995.workers.dev/api/health) · [Guia de operação](./OPERACAO.md)

## O que o Hub oferece

- Seleção de provedores por categoria, prioridade, disponibilidade e cota, com fallback automático e circuit breaker.
- Cache para pesquisas automáticas elegíveis, deduplicação de resultados e histórico das tentativas.
- Chaves individuais para atribuir consumo e limitar o acesso às métricas e fontes de cada consumidor.
- Discovery Engine para descobrir, classificar e revalidar fontes por projeto a partir de consultas e sementes RSS, Atom, sitemap ou HTML.
- Painel para testar buscas, consultar cotas e gerenciar provedores, consumidores e projetos de descoberta.

## Primeira pesquisa

Solicite uma chave individual ao administrador, guarde-a em `SEARCH_HUB_API_KEY` no ambiente do seu backend e envie-a no cabeçalho `Authorization`. O exemplo usa a API de produção.

```bash
curl --fail-with-body 'https://free-search-hub.alfredogomes1995.workers.dev/api/search' \
  -H "Authorization: Bearer $SEARCH_HUB_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"query":"documentação do Node.js","options":{"maxResults":3}}'
```

A resposta informa `results`, `provider`, `tookMs`, `fromCache` e, quando disponível, `execution` com os detalhes das tentativas. HTTP 200 pode vir com `results: []` se nenhuma tentativa produziu resultados úteis. Em erros HTTP, leia o campo `message`.

A seleção automática é o padrão. Para consultar um provedor específico, informe `options.provider`. Nesse modo, a busca usa somente o provedor solicitado e ignora o cache. As cotas locais contabilizam tentativas. Saldos de contas externas seguem as unidades e os ciclos do provedor. [Contrato HTTP](./OPERACAO.md#http-e-biblioteca-npm) · [Catálogo e política de custo](./PROVIDERS.md)

| Rota | Finalidade |
| --- | --- |
| `GET /api/health` | Consultar a saúde do serviço sem chave |
| `POST /api/search` | Executar uma pesquisa |
| `GET /api/providers` | Consultar o catálogo e o estado dos provedores |
| `GET /api/metrics` | Consultar consumo e latência no escopo da chave |
| `GET /api/sources` | Listar fontes dos projetos vinculados à chave |
| `GET /api/discovery/status` | Consultar projetos e execuções de descoberta |
| `POST /api/discovery/run` | Executar a descoberta de um projeto vinculado |
| `POST /api/feedback` | Avaliar um resultado entregue à mesma chave |

## Executar localmente

Requer Node.js 20 ou superior e npm. Em PowerShell, na raiz do repositório, prepare o ambiente.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd ci
```

No `.env`, configure `ADMIN_API_KEY` para entrar no painel e `API_KEY` para o acesso de consumo local. Para uma instalação nova com armazenamento JSON, use `DATABASE_URL=json:./data/free-search-hub.json`. Guarde as chaves fora do Git.

```powershell
npm.cmd run dev:admin
```

Abra o [painel local](http://localhost:3000/admin) ou consulte a [saúde local](http://localhost:3000/api/health). Para usar a versão compilada do servidor, execute `npm.cmd run build` e depois `npm.cmd run start:admin`.

## Usar com TypeScript

Gere um pacote instalável com `npm.cmd pack` e instale o arquivo `.tgz` gerado no projeto consumidor. O cliente usa a mesma API HTTP.

```ts
import { createHubClient } from 'free-search-hub';

const apiKey = process.env.SEARCH_HUB_API_KEY;
if (!apiKey) throw new Error('Defina SEARCH_HUB_API_KEY');

const hub = createHubClient({
  baseUrl: process.env.SEARCH_HUB_URL ?? 'https://free-search-hub.alfredogomes1995.workers.dev',
  apiKey,
});

const response = await hub.search({
  query: 'documentação do Node.js',
  options: { maxResults: 3 },
});

console.log(response.results.map(result => result.url));
```

O pacote também exporta `createSearchEngine` e `DiscoveryEngine` para execução dentro de aplicações Node.js. [Integração de consumidores e exemplos adicionais](./OPERACAO.md#integrar-um-consumidor)

## Arquitetura e manutenção

O painel usa HTML, CSS e JavaScript. Fastify e Cloudflare Workers usam os mesmos handlers da API TypeScript. O servidor local usa a base definida por `DATABASE_URL`. Em produção, um Durable Object SQLite conserva configuração, cache, cotas, histórico e fontes. O Cron da Cloudflare verifica a cada minuto quais projetos de descoberta precisam ser executados. As consultas automáticas do Discovery são geradas por regras determinísticas.

[Arquitetura](./ARCHITECTURE.md) · [Estado operacional](./PROJECT_STATUS.md) · [Telemetria](./USAGE_MONITOR.md) · [Manutenção](./OPERACAO.md#manutenção)

## Verificação

```powershell
npm.cmd test
npm.cmd run test:integration
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
npm.cmd pack
npm.cmd run cloud -- deploy --dry-run
```

A suíte de integração consulta provedores reais. Se precisar verificar comportamento com dados existentes, use uma cópia isolada da base.

## Licença

[MIT](./LICENSE)
