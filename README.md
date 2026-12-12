# Free Search Hub

O Free Search Hub é um orquestrador de provedores gratuitos de pesquisa. Aplicações usam uma API autenticada para consultar a web. Quando um provedor falha, esgota sua cota ou fica indisponível, o Hub seleciona o próximo provedor elegível. O Discovery Engine existente usa essa mesma pesquisa para descobrir, classificar e revalidar fontes por projeto.

[Painel em produção](https://free-search-hub.alfredogomes1995.workers.dev/admin) · [API de pesquisa](https://free-search-hub.alfredogomes1995.workers.dev/api/search) · [Health check](https://free-search-hub.alfredogomes1995.workers.dev/api/health) · [Guia de operação](./OPERACAO.md) · [Estado operacional](./PROJECT_STATUS.md)

## Arquitetura

O servidor Fastify e o Durable Object executam os mesmos handlers. A biblioteca expõe o motor diretamente para aplicações Node.js. Cada ambiente mantém seu próprio estado.

```mermaid
flowchart LR
    UI["Navegador<br/>Painel, conta e administração"]
    APPS["Aplicações consumidoras<br/>Chave individual"]
    LIB["Aplicação Node.js<br/>Biblioteca TypeScript"]
    WEB["Provedores externos<br/>Busca, scraping, crawling e fontes públicas"]

    subgraph NODE["Execução local em Node.js"]
        FASTIFY["Fastify<br/>API e arquivos estáticos"]
        TIMER["Temporizador local"]
        LOCAL["Serviço Hub<br/>Handlers, pesquisa e descoberta"]
        FILES[("JSON ou SQLite local")]
        EMBEDDED["SearchEngine / DiscoveryEngine<br/>Embutidos na aplicação"]
        LIBDB[("Armazenamento da aplicação")]
        FASTIFY --> LOCAL
        TIMER --> LOCAL
        LOCAL --> FILES
        EMBEDDED --> LIBDB
    end

    subgraph CLOUD["Execução em Cloudflare"]
        WORKER["Worker HTTP<br/>Roteamento e arquivos estáticos"]
        CRON["Cron Trigger<br/>A cada minuto"]
        subgraph DO["Durable Object"]
            CLOUDHUB["Serviço Hub<br/>Handlers, pesquisa e descoberta"]
            SQL[("SQLite do Durable Object")]
            CLOUDHUB --> SQL
        end
        WORKER --> CLOUDHUB
        CRON --> CLOUDHUB
        CLOUDHUB --> USAGE["Worker de telemetria<br/>Usage Monitor"]
    end

    UI --> FASTIFY
    UI --> WORKER
    APPS --> FASTIFY
    APPS --> WORKER
    LIB --> EMBEDDED
    LOCAL --> WEB
    CLOUDHUB --> WEB
    EMBEDDED --> WEB
```

O armazenamento do Hub conserva configurações, cache, cotas, histórico de pesquisas, projetos, execuções e fontes. O Usage Monitor reúne consumo, limites, renovações, alertas e custos registrados por serviço ou projeto. [Usage Monitor](./USAGE_MONITOR.md)

## Tecnologias e módulos

| Camada | Tecnologias | Código e responsabilidade |
| --- | --- | --- |
| Painel web | HTML, CSS e JavaScript | [public/](./public) para busca, provedores, cotas, histórico, fontes e administração |
| API HTTP | TypeScript, Fastify e Zod | [src/api/](./src/api) para autenticação, validação e handlers compartilhados |
| Hospedagem | Cloudflare Workers, Durable Objects e Wrangler | [src/cloud/](./src/cloud) para roteamento, persistência e execução agendada |
| Orquestração | TypeScript | [src/core/](./src/core) para seleção, fallback, circuit breaker, cotas e tratamento de resultados |
| Integração com provedores | Adaptadores HTTP, parsers HTML e XML | [src/providers/](./src/providers) e [src/adapters/](./src/adapters) para catálogo, configuração e normalização |
| Descoberta | TypeScript, feeds e sitemaps | [src/discovery/](./src/discovery) para rotinas por projeto, qualidade e revalidação de fontes |
| Persistência | JSON, SQLite opcional no Node.js e SQLite no Durable Object | [src/storage/](./src/storage) e [src/cloud/storage.ts](./src/cloud/storage.ts) |
| Desenvolvimento | npm, tsx, Vitest e ESLint | [package.json](./package.json) e [tests/](./tests) para execução, verificação e empacotamento |

## Fluxo de pesquisa

A API valida a chave e a consulta. O fluxo automático filtra provedores pela categoria, estado, política de custo, cotas, cooldown e circuit breaker. A ordem efetiva considera a prioridade configurada e sinais operacionais. Uma busca com `options.provider` usa somente o provedor selecionado e segue sem cache.

```mermaid
flowchart TD
    REQ["POST /api/search"] --> AUTH["Autenticar e validar consulta"]
    AUTH --> CACHE{"Há cache aplicável?"}
    CACHE -->|Sim| HIT["Reutilizar resposta em cache"]
    CACHE -->|Não| PLAN["Montar plano automático ou selecionar provedor explícito"]
    PLAN --> NEXT{"Há provedor elegível no plano?"}
    NEXT -->|Sim| QUOTA["Reservar cota local"]
    QUOTA --> CALL["Consultar adaptador e registrar tentativa"]
    CALL --> RESULT{"Há resultados úteis?"}
    RESULT -->|Sim| NORMAL["Processar e deduplicar resultados"]
    RESULT -->|Não| NEXT
    NEXT -->|Não| END["Concluir com resposta vazia ou erro conforme as tentativas"]
    NORMAL --> LOG["Registrar execução e métricas"]
    END --> LOG
    HIT --> LOG
    LOG --> RESP["Responder ao consumidor"]
```

O fallback automático passa ao próximo provedor elegível quando uma tentativa falha ou retorna vazia. Respostas elegíveis com resultados podem ser armazenadas no cache. O histórico registra as tentativas efetivas e os motivos de descarte. A cota local conta tentativas. Os saldos remotos, quando disponíveis, são medidos em unidades do provedor. Confirme a política de cobrança da conta antes de ativar um provedor autenticado. [Catálogo e política de custo](./PROVIDERS.md)

## Fluxo de descoberta

Um projeto reúne consultas, sementes de origem, frequência e critérios de qualidade. A execução pode partir do painel, da API ou do agendador do ambiente.

```mermaid
flowchart TD
    TRIGGER["Execução manual ou agendada"] --> PROJECT["Carregar projeto e configuração"]
    PROJECT --> SEARCH["Consultar o motor de pesquisa"]
    PROJECT --> SEED["Processar sementes de origem"]
    SEARCH --> URLS["Normalizar e deduplicar URLs candidatas"]
    SEED --> URLS
    URLS --> CHECK["Verificar disponibilidade e conteúdo"]
    CHECK --> SCORE["Calcular qualidade e atualizar fontes"]
    SCORE --> STORE[("Persistir fontes e execução")]
    STORE --> API["Exibir fontes, histórico e produtividade"]
    STORE --> DUE["Revalidar fontes quando vencerem"]
    DUE --> CHECK
    USER["Feedback sobre resultado entregue"] --> SCORE
```

As sementes podem incluir feeds RSS, Atom e sitemaps. A pontuação considera relevância, disponibilidade, conteúdo, estabilidade, atividade e feedback. A chave de consumo delimita o acesso aos dados do projeto e atribui pesquisas às métricas do consumidor. Poker e Job Agent AI são exemplos de aplicações que mantêm sua lógica de negócio nos próprios repositórios. [Integração de consumidores](./OPERACAO.md#integrar-um-consumidor)

## Executar localmente

Requer Node.js 20 ou superior e npm. No PowerShell, a partir da raiz do repositório:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd ci
npm.cmd run dev:admin
```

Configure `ADMIN_API_KEY` no `.env` para entrar no painel e use `API_KEY` ou uma chave individual emitida pelo painel para consumir a API. Em instalações novas, use `DATABASE_URL=json:./data/free-search-hub.json` para selecionar JSON explicitamente. Mantenha credenciais no `.env` local ou nos segredos do Worker.

- Painel local em [localhost:3000](http://localhost:3000).
- Verificação pública em [GET /api/health](http://localhost:3000/api/health).
- Execução compilada com `npm.cmd run build` seguido de `npm.cmd start`.

## Consumir a API

Use a URL de produção em `SEARCH_HUB_URL` e receba do administrador uma chave individual em `SEARCH_HUB_API_KEY`. Guarde o valor no gerenciador de segredos do consumidor e use-o no backend no cabeçalho `Authorization: Bearer <chave>`. A mesma API atende novos projetos sem exigir adaptadores de provedores. [Cadastro, escopo e exemplos](./OPERACAO.md#integrar-um-consumidor)

```powershell
$headers = @{ Authorization = "Bearer $env:FSH_CONSUMER_KEY" }
$body = @{
    query = "documentação do Node.js"
    options = @{ category = "search"; maxResults = 5 }
} | ConvertTo-Json

Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/search" `
    -Headers $headers -ContentType "application/json" -Body $body
```

O exemplo usa uma instância local e lê a chave de `FSH_CONSUMER_KEY`. A resposta inclui `results`, `provider`, `tookMs`, `fromCache` e, quando presente, `execution`, com ID, tentativas e contagens de deduplicação. Uma resposta HTTP 200 pode conter `results: []`. Em falhas HTTP, verifique o status e leia o campo `message`. [Contrato, erros e cotas](./OPERACAO.md#http-e-biblioteca-npm)

| Rota | Finalidade |
| --- | --- |
| `GET /api/health` | Consultar a saúde do serviço |
| `POST /api/search` | Buscar com seleção automática ou provedor explícito |
| `GET /api/metrics` | Consultar contagens e latência com o escopo da chave |
| `GET /api/providers` | Consultar o estado e a elegibilidade dos provedores |
| `GET /api/sources` | Listar fontes no escopo do consumidor |
| `GET /api/discovery/status` | Consultar o estado da descoberta |
| `POST /api/discovery/run` | Executar o projeto vinculado à chave |
| `POST /api/feedback` | Registrar feedback sobre um resultado entregue à mesma chave |

### Uso como pacote TypeScript

O pacote exporta `createHubClient` para chamar uma instância HTTP e `createSearchEngine` para executar o motor no mesmo processo. `DiscoveryEngine` permite incorporar a descoberta à aplicação.

```typescript
import { createHubClient } from 'free-search-hub';

const hub = createHubClient({
  baseUrl: 'http://localhost:3000',
  apiKey: process.env.FSH_CONSUMER_KEY,
});

const response = await hub.search({
  query: 'documentação do Node.js',
  options: { category: 'search', maxResults: 5 },
});

console.log(response.results);
```

Para gerar um tarball instalável em outro projeto, execute `npm.cmd pack` na raiz. Consulte a [referência de integração](./OPERACAO.md#http-e-biblioteca-npm) para configuração do motor embutido.

## Verificação

```powershell
npm.cmd test
npm.cmd run test:integration
npm.cmd run typecheck
npm.cmd run lint
npm.cmd pack
npm.cmd run cloud -- deploy --dry-run
```

A integração consulta provedores reais. Para validar com dados existentes, use uma cópia isolada da base. Consulte as evidências de operação e os detalhes de hospedagem em [PROJECT_STATUS.md](./PROJECT_STATUS.md) e [OPERACAO.md](./OPERACAO.md).

## Licença

[MIT](./LICENSE)
