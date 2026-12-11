# Operação local do FREE SEARCH HUB

## Inicialização

Em PowerShell, na pasta `C:\Users\7\Documents\GitHub\free-seach-hub`:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

O painel abre em [http://localhost:3000](http://localhost:3000). O padrão é escutar em loopback. O comando `npm.cmd run dev:admin` inicia a versão de desenvolvimento a partir de `src`.

## Credenciais e persistência

- As credenciais de provedores recuperadas nesta etapa vieram dos rótulos de `API-KEYS.txt` e estão no `.env` ignorado pelo Git. O arquivo de origem já era rastreado no repositório. Seu conteúdo e seus valores foram preservados. Usam-se `APIFY_API_TOKEN` e `APIFY_ACTOR_ID` para Apify. O Hub aceita `CONTEXTDEV_API_KEY` e `CONTEXT_DEV_API_KEY`.
- `ADMIN_API_KEY` controla ajustes administrativos. `API_KEY` identifica aplicações consumidoras. `FREE_SEARCH_HUB_ADMIN_API_KEY` e `FREE_SEARCH_HUB_API_KEY` também são aceitas. O servidor inicializa chaves independentes quando ausentes. O painel exige login — sem início automático de sessão por loopback. Em produção, configure uma chave administrativa e uma chave de consumo explicitamente.
- Ajustes do painel prevalecem sobre o `.env`. A chave de consumo pode ser copiada no painel. Alterações em CORS passam a valer no próximo request. O armazenamento ativo fica sob `data/`; proteja a pasta conforme a conta do sistema que executa o servidor. A instalação validada usa `data/free-search-hub.json`, pois o módulo SQLite nativo é opcional.
- O backend conserva o histórico das 5.000 pesquisas mais recentes dentro da janela de retenção e até 1.000 execuções de descoberta. Métricas e logs do painel são derivados dessas execuções. Os dados legados de tentativas continuam armazenados. Registros antigos sem consulta ou identificador não são convertidos em pesquisas fictícias.

## HTTP e biblioteca npm

Envie `Authorization: Bearer <chave-de-consumo>`. A rota `GET /api/health` é pública. A chave administrativa também pode pesquisar.

| Método | Rota | Conteúdo |
| --- | --- | --- |
| POST | `/api/search` | `query` e `options`. Use `provider` para seleção estrita, `sourceUrls` para feeds e `bypassCache` na busca automática. |
| GET | `/api/providers`, `/api/providers/status`, `/api/providers/quotas` | Inventário, estado e cotas. |
| GET | `/api/metrics` | Pesquisas, resultados vazios, cache, tentativas, fallbacks e latência. |
| GET | `/api/history`, `/api/logs` | Administração. Aceitam `page`, `limit`, `q`, `provider` e `status`. |
| PATCH | `/api/providers/:provider` | Administração. Credencial, Actor ID, estado, prioridade, cota e configuração da conta. |
| POST | `/api/providers/:provider/test` | Administração. Executa a consulta enviada no provedor indicado no caminho. |
| POST | `/api/providers/:provider/account` | Administração. Consulta só leitura para provedores com saldo integrado. |
| PUT | `/api/discovery/projects` | Cria ou atualiza projeto de descoberta pelo identificador. |
| POST | `/api/discovery/projects/:id/run` | Executa o projeto e devolve o resultado da execução. |
| GET | `/api/discovery/projects`, `/api/discovery/sources`, `/api/discovery/runs` | Projetos, fontes e execuções. Fontes e execuções aceitam `project`, `page` e `limit`. |

A resposta de busca conserva `results`, `provider`, `query`, `tookMs`, `page`, `perPage` e `fromCache`. `execution` acrescenta ID, contagem anterior à deduplicação, sequência e motivos. Um resultado vazio é distinto de um erro HTTP. Uma pesquisa individual nunca troca de provedor ou usa o cache.

O pacote preserva `createSearchEngine`, `ProviderFactory`, adaptadores e subpaths. A exportação `DiscoveryEngine` aceita um SearchEngine configurado e permite usar as mesmas fontes e agendamentos sem o servidor HTTP. Inicialize o Discovery com `initialize()` e chame `close()` antes de `engine.shutdown()`. Para aplicar a política de custo zero na biblioteca, use `server.zeroCostOnly: true` ou `FREE_SEARCH_HUB_ZERO_COST_ONLY=true`. Configure armazenamento próprio para cada serviço. A importação direta de um adapter é uma chamada de baixo nível e segue a configuração fornecida pelo consumidor.

## Cotas e disponibilidade

O serviço ignora provedores desabilitados, sem configuração, incompatíveis com a consulta, com cota esgotada ou cooldown vigente. Prioridade define a ordem preferencial. Empates consideram a taxa observada e a latência. Uma tentativa reserva cota local antes da chamada, inclusive quando o provedor devolve erro. A janela diária e a mensal têm contadores independentes. A leitura do inventário é passiva.

Os limites da interface são tetos locais em **tentativas**. O saldo remoto, quando consultável, aparece em **créditos ou unidades da conta**. Planos, promoções e períodos de renovação variam por conta. Credenciais com risco de cobrança exigem confirmação explícita de bloqueio de cobrança na conta e um teto local compatível. Firecrawl verifica o saldo e a janela do plano gratuito antes da busca autenticada. Quando a verificação não comprova o plano gratuito ou o saldo não cobre a consulta, só usa o acesso anônimo. Context.dev dispõe de acesso anônimo documentado, com limitação por IP e resposta HTTP própria em caso de recusa. [Firecrawl Billing](https://docs.firecrawl.dev/billing) · [Firecrawl Rate Limits](https://docs.firecrawl.dev/rate-limits) · [Context.dev sem chave](https://www.context.dev/blog/web-search-and-scrape-without-an-api-key)

## Projetos e descoberta

Cada projeto tem identificador, tema, consultas, sementes, palavras-chave, domínios admitidos, idioma, relevância mínima e tamanho máximo de saída. Uma semente usa `type` (`rss`, `atom`, `sitemap` ou `html`) e `url`. Use `intervalMinutes: null` para operação manual ou um intervalo de pelo menos cinco minutos. As fontes são deduplicadas por projeto, recebem uma pontuação de relevância e registram primeira e última observação, última verificação e eventual erro de monitoramento.

A instância local executa uma descoberta por vez. Ao reiniciar, registra trabalhos interrompidos e recoloca trabalhos agendados na fila. O agendador verifica prazos a cada 15 segundos. Há limites de tamanho, protocolo e redirecionamento para leitura de páginas públicas. Na configuração padrão, as buscas de feeds, sitemaps e páginas respeitam `robots.txt`. O acesso compartilhado por chave pressupõe aplicações consumidoras no mesmo domínio de confiança. Identificadores de projeto organizam os dados entre aplicações.

## Verificação

```powershell
npm.cmd test
npm.cmd run test:integration
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run test:pack
npm.cmd install --prefix "$env:TEMP/fsh-browser-tools" --no-save --no-package-lock playwright-core
node tests/e2e/admin.mjs
node --env-file=.env tests/e2e/providers-real.mjs
node tests/e2e/consumer.mjs
```

O E2E usa Microsoft Edge por padrão e aceita `FSH_BROWSER_PATH` para outro Chromium. As capturas e o relatório de consultas individuais ficam em [audit/evidence](./audit/evidence/). O relatório distingue resposta da rede, leitura de saldo, configuração local e chamadas impedidas pela política de custo.
## Integração de projetos na Etapa 3

O cadastro público está na [tela de login](https://free-search-hub.alfredogomes1995.workers.dev/login). Em **Criar conta**, defina o usuário e o nome do projeto. A área da conta é o painel do próprio projeto: exibe as métricas, as fontes descobertas e a configuração da sua descoberta, e permite iniciar uma execução manual. A chave individual da aplicação é provisionada pelo proprietário no painel administrativo (aparece uma vez por emissão); a tela do consumidor não gera nem exibe chaves. O cadastro público limita cada conta a 20 pesquisas por dia e compartilha uma reserva de 200 pesquisas diárias entre contas e consumidores com limite local. A reserva reinicia à meia-noite UTC.

As credenciais de operação ficam nas variáveis `SEARCH_HUB_URL` e `SEARCH_HUB_API_KEY` dos consumidores. As configurações do Hub, os hashes das chaves e os hashes das senhas de contas ficam no armazenamento privado do serviço. O login administrativo usa a chave existente ou o par e-mail/senha do proprietário (`ADMIN_USERNAME`/`ADMIN_PASSWORD` do ambiente, ou o login do proprietário confirmado com a chave administrativa no campo de confirmação). Nenhum valor de credencial é necessário nos arquivos versionados.

Os consumidores provisionados entram na mesma tela de login pública do proprietário — acessível em `/login` e também pela URL `/consumer-login`, que exibe o mesmo formulário — com o usuário e a senha do próprio projeto e são redirecionados direto para o painel do projeto em `/account`: veem apenas as próprias métricas, cota, fontes descobertas e configuração de descoberta, sem acesso às rotas administrativas nem às configurações do sistema. O proprietário define ou redefine a senha de um consumidor em **Configurações → Consumidores registrados → Senha de acesso** (ou `PUT /api/admin/consumers/:id/password`, mínimo de 15 caracteres, somente com a chave administrativa). O projeto de descoberta exibido na conta é o que tiver `consumerId` igual ao identificador do consumidor.

| Método | Rota | Uso |
| --- | --- | --- |
| POST | `/api/search` | Pesquisa autenticada. A resposta inclui `execution.id`. |
| GET | `/api/sources` | Fontes dos projetos vinculados à chave. Aceita `project`, `q`, `status`, `minScore`, `page` e `limit`. |
| POST | `/api/discovery/run` | Inicia descoberta no projeto. Informe `project` quando a chave gerencia mais de um. |
| GET | `/api/discovery/status` | Configurações e execuções dos projetos vinculados à chave. |
| GET | `/api/metrics` | Métricas da chave e séries diárias, semanais e mensais. |
| POST | `/api/feedback` | Registra uma avaliação ou um lote de até 50 avaliações. |
| GET | `/api/providers` | Provedores e disponibilidade. |
| GET | `/api/health` | Saúde pública do serviço. |

Cada avaliação usa `searchId`, a URL exata recebida do Hub e um status `accepted`, `rejected`, `duplicate`, `stale`, `irrelevant`, `unavailable` ou `converted`. A repetição da mesma avaliação é idempotente. Para fontes que vieram de uma busca atribuída ao consumidor, use `feedbackRef.searchId` e `feedbackRef.url`. Registre `converted` depois de confirmar a persistência no consumidor.

Projetos podem informar um webhook HTTPS público. O Hub envia `discovery.sources` após persistir novas fontes. Use o ID da execução para deduplicar a entrega em seu receptor. Redirecionamentos ficam bloqueados e uma falha de entrega é registrada na execução. O monitoramento adaptativo usa as evidências disponíveis e respeita as frequências mínimas configuradas.

### TypeScript e Node.js

```ts
import { createHubClient } from 'free-search-hub';

const hub = createHubClient({
  baseUrl: process.env.SEARCH_HUB_URL!,
  apiKey: process.env.SEARCH_HUB_API_KEY!,
});
const result = await hub.search({ query: 'documentação TypeScript', options: { maxResults: 3 } });
const sources = await hub.sources({ minScore: 70, status: 'available' });
console.log(result.results.map(row => row.url), sources.total);
// Após avaliar a relevância de um resultado entregue pela API:
if (result.execution && result.results[0]) {
  await hub.feedback({ searchId: result.execution.id, url: result.results[0].url, status: 'accepted' });
}
```

### HTTP com cURL

```bash
curl -fsS "$SEARCH_HUB_URL/api/search" \
  -H "Authorization: Bearer $SEARCH_HUB_API_KEY" \
  -H "Content-Type: application/json" \
  --data '{"query":"documentação TypeScript","options":{"maxResults":3}}'
curl -fsS "$SEARCH_HUB_URL/api/sources?minScore=70&status=available" \
  -H "Authorization: Bearer $SEARCH_HUB_API_KEY"
```

### Python

```python
import json
import os
from urllib.request import Request, urlopen

base = os.environ["SEARCH_HUB_URL"].rstrip("/")
key = os.environ["SEARCH_HUB_API_KEY"]
request = Request(
    f"{base}/api/search",
    data=json.dumps({"query": "documentação TypeScript", "options": {"maxResults": 3}}).encode(),
    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
    method="POST",
)
with urlopen(request, timeout=15) as response:
    print([row["url"] for row in json.load(response)["results"]])
```
