# Usage Monitor

O [Consumo Global](https://free-search-hub.alfredogomes1995.workers.dev/admin#usage-overview) reúne leituras de contas, medições dos projetos, cotas locais do Hub e registros administrativos. Os dados globais exigem uma sessão de proprietário ou a chave administrativa.

No painel, **Serviços** reúne os atalhos de consumo, histórico, alertas, custos e otimização. A renovação de cotas fica em **Cotas**. Os projetos do monitor e as chaves individuais de consumidores ficam em **Clientes**. As URLs diretas abaixo abrem a mesma página após o login.

| Área | Endereço |
| --- | --- |
| Consumo Global | [Abrir](https://free-search-hub.alfredogomes1995.workers.dev/admin#usage-overview) |
| Serviços | [Abrir](https://free-search-hub.alfredogomes1995.workers.dev/admin#usage-services) |
| Projetos | [Abrir](https://free-search-hub.alfredogomes1995.workers.dev/admin#usage-projects) |
| Renovação de Cotas | [Abrir](https://free-search-hub.alfredogomes1995.workers.dev/admin#usage-renewals) |
| Histórico de Consumo | [Abrir](https://free-search-hub.alfredogomes1995.workers.dev/admin#usage-history) |
| Alertas | [Abrir](https://free-search-hub.alfredogomes1995.workers.dev/admin#usage-alerts) |
| Custos e Planos | [Abrir](https://free-search-hub.alfredogomes1995.workers.dev/admin#usage-billing) |
| Otimização de Recursos | [Abrir](https://free-search-hub.alfredogomes1995.workers.dev/admin#usage-optimizer) |

## Cadastro

Cadastre o projeto com um identificador estável. Para autorizar uma chave individual, vincule o identificador da conta já cadastrada no Hub. Escolha os projetos e o adaptador no cadastro de serviço. Em **Eventos autenticados**, declare um recurso por unidade e janela. Em **Configuração manual**, o administrador pode cadastrar um limite, lançar uma leitura ou configurar o início e fim de um ciclo conhecido. Use ISO 8601 com fuso para datas exatas. O calendário apresenta Brasília, UTC e a contagem regressiva.

O cadastro aceita alertas por percentual e limite operacional. A sincronização manual processa serviços com janela vencida e aceita a seleção de um serviço. O estado da tentativa, a última coleta válida e a origem de cada recurso ajudam a identificar indisponibilidade e leituras desatualizadas.

## Coletores e cobertura

| Serviço | Leituras implementadas | Requisitos e cobertura |
| --- | --- | --- |
| FREE SEARCH HUB | Reservas diárias, limite e saldo por chave com cota configurada | O saldo individual também respeita o teto compartilhado. |
| Pesquisa e crawling | Tentativas diárias e mensais nos contadores persistidos | O catálogo do Hub inclui 27 registros. Firecrawl, Tavily, ScraperAPI, ScrapingBee, SearchAPI e SocialCrawl têm consulta ao saldo de conta quando há credencial existente. |
| GitHub | Execuções mensais de Actions por repositório e janela REST informada por headers | Repositórios públicos funcionam sem token. Minutos faturáveis, Packages, artefatos, cache e Copilot exigem fontes próprias. [Actions REST](https://docs.github.com/en/rest/actions/workflow-runs) · [Billing](https://docs.github.com/en/rest/billing/usage) |
| Cloudflare | Batimento do Cron no Hub. O adaptador GraphQL pode coletar invocações, erros e CPU p99 por Worker e na conta | GraphQL requer **Account Analytics Read**. Durable Objects, KV, D1, R2, Pages e billing têm fontes próprias. [Analytics](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/) · [Token de leitura](https://developers.cloudflare.com/analytics/graphql-api/getting-started/authentication/api-token-auth/) |
| Vercel | Estado do último deploy visível à credencial | Requer token REST e identificador do projeto. Para projeto de equipe, configure `vercelTeamId` no segredo de telemetria. Funções, transferência, build e cobrança dependem de acesso adicional. [REST](https://vercel.com/docs/rest-api) · [API de custos](https://vercel.com/changelog/access-billing-usage-cost-data-api) |
| Supabase | Contagem de projetos ativos visíveis à credencial | Requer acesso à Management API. Banco, Storage, Auth, egress e cobrança têm séries próprias. [Metrics API](https://supabase.com/docs/guides/observability/metrics) |
| OpenRouter | Uso e limite da chave | Requer chave da conta monitorada. O consumo em USD retornado pela API mede uso atribuído à chave. [Limites da chave](https://openrouter.ai/docs/api/reference/limits) |
| Inngest | Inventário de funções no app | Requer App ID e credencial de leitura da API REST v2. Eventos autenticados podem registrar execuções, falhas, steps e retries do projeto. [Inngest API](https://api-docs.inngest.com/authentication) |
| Groq | Modelos disponíveis (validação de chave) | Requer API Key. Tokens, RPM/TPM, limites por modelo requerem headers de chamadas reais ou dashboard. [Groq](https://console.groq.com/docs/rate-limits) |
| OpenAI | Modelos disponíveis (validação de chave) | A coleta implementada usa uma chave de API. O relatório da organização usa uma chave administrativa em endpoints próprios. [OpenAI Usage](https://developers.openai.com/api/reference/python/resources/admin/subresources/organization/subresources/usage) |
| Google Gemini | Modelos disponíveis (validação de chave) | A coleta implementada usa uma chave de API. Tokens e outras métricas de uso têm fontes no Google AI Studio e no Cloud Monitoring do projeto. [Gemini](https://ai.google.dev/gemini-api/docs/rate-limits) · [Cloud Monitoring](https://docs.cloud.google.com/monitoring/api/metrics_gcp_d_h) |
| Hugging Face | Saldo oficial de créditos com permissão de billing, ou validação de conta com token básico | Configure `huggingfaceBilling` com escopo de leitura de billing. A API informa o saldo e as expirações disponíveis. O consumo detalhado depende da fonte de cada produto. [Hugging Face Hub](https://huggingface.co/docs/huggingface_hub/package_reference/hf_api#huggingface_hub.HfApi.get_credits) |
| Job Agent AI e Senha Freeroll Poker | Saúde pública e contadores publicados pelo site de poker | A saúde do Job Agent informa configuração. Persistência e sucesso do agente exigem evidência própria. [Vagas](https://job-agent-ai.alfredogomes1995.workers.dev/api/health) · [Poker](https://www.senhafreeroll.com/api/status) |
| Codex, Cline e Kilo Code | Suporte atual no Hub por medições manuais e eventos autenticados | Cotas de assinatura dependem da conta. O Kilo Gateway inclui consumo por chamada na própria resposta. [Kilo Gateway](https://kilo.ai/docs/gateway/usage-and-billing) |
| Claude Code | Suporte atual no Hub por medições manuais e eventos autenticados | A Claude Platform e o Claude Enterprise oferecem APIs de analytics com permissões próprias da organização. [Anthropic Analytics](https://platform.claude.com/docs/en/manage-claude/analytics-api) |
| GitHub Copilot | Créditos de IA do relatório pessoal do mês UTC, quando a API devolve itens Copilot | Requer o usuário titular e um token com permissão Plan Read. Licenças de organizações e empresas têm relatórios próprios. A franquia e a renovação dependem da conta. [GitHub Billing](https://docs.github.com/en/rest/billing/usage#get-billing-ai-credit-usage-report-for-a-user) |

O [inventário reproduzível](./audit/evidence/etapa4/inventario.json) cruza dependências, workflows, código e configurações versionadas. Rode `node scripts/usage-inventory.mjs . ../job-agent-ai ../poker-senha-freeroll ../ai-coding-agent` para repetir a análise. A presença de um conector no código indica suporte. Um projeto adicional entra no painel após confirmação da identidade e do vínculo.

## API e SDK

Todas as rotas abaixo usam o prefixo `/api/usage`. As listagens aceitam `page` e `limit` de até 100. Conforme a rota, podem ser filtradas por `service`, `project`, `metric`, `period` (`day`, `week`, `month`) ou `window`.

| Método | Rota | Acesso |
| --- | --- | --- |
| GET | `/overview`, `/billing`, `/optimizer`, `/adapters`, `/notifications` | Administração |
| GET | `/services`, `/services/:id`, `/projects`, `/projects/:id` | Administração ou chave individual com vínculo |
| GET | `/quotas`, `/history`, `/forecast`, `/renewals`, `/alerts` | Administração ou chave individual com vínculo |
| PUT | `/services`, `/projects`, `/settings` | Administração |
| POST | `/sync` | Administração |
| POST | `/events` | Administração ou chave individual para serviço de eventos vinculado |

```ts
import { createHubClient } from 'free-search-hub';

const hub = createHubClient({
  baseUrl: 'https://free-search-hub.alfredogomes1995.workers.dev',
  apiKey: process.env.FSH_PROJECT_KEY,
});

await hub.reportUsage({
  id: measurement.id,
  service: 'groq',
  project: 'job-agent-ai',
  metric: 'input-tokens',
  observedAt: measurement.observedAt,
  used: measurement.dailyInputTokens,
  resetAt: measurement.actualResetAt,
});
```

O evento representa uma leitura cumulativa ou um valor instantâneo, conforme o recurso. Reenvie o mesmo identificador de evento para repetir a entrega. A deduplicação vale 24 horas por chave, projeto e serviço. Administradores podem registrar cobranças com moeda ISO 4217, valor, início e fim do período. Os totais preservam cada moeda.

O pacote exporta o núcleo por `free-search-hub/usage`. Implemente `UsageAdapter.collect(context)` e injete o adaptador ao construir `UsageMonitor`. Use `UsageStore` para integrar outra persistência. O armazenamento guarda o último valor, até 48 amostras recentes por série, 120 dias de histórico, 160 alertas por serviço e 300 ciclos de sincronização. O agrupamento por dia, semana e mês usa o horário de Brasília. A janela informada pelo provedor permanece identificada.

## Operação

O Cron processa até quatro serviços por ciclo. O próprio batimento do Cron é uma leitura interna, com intervalo de um minuto e sem chamadas externas. As consultas externas têm intervalo de pelo menos cinco minutos, com recuo em caso de falha. Os coletores usam endpoints específicos e respostas limitadas. Os diagnósticos ficam no histórico. **Monitoramento** é o modo inicial. **Recomendação** apresenta ações sugeridas. **Automático** aplica as opções escolhidas pelo administrador para fallback, reserva de capacidade por prioridade, cache e intervalos. A reserva altera a preferência do fallback de descoberta. Alertas aparecem no painel.

A projeção usa variações observadas dentro da mesma janela. Leituras expiradas aguardam nova medição. Tendência, ritmo e esgotamento exigem amostras separadas no tempo. A probabilidade estima a frequência com que o ritmo observado esgotaria o saldo no horizonte restante.

Os provedores de pesquisa usam as credenciais existentes do Hub. Telemetria adicional pode usar um único segredo opcional `FSH_USAGE_CREDENTIALS` com JSON contendo só os campos configurados entre `cloudflare`, `cloudflareAccount`, `vercel`, `supabase`, `github`, `openrouter`, `inngest`, `groq`, `openai`, `gemini`, `huggingface`, `usageScrapingbee` e `usageSearchapi`. Os dois últimos campos são usados pelos coletores de saldo. Use credenciais adequadas ao escopo de leitura no gerenciador de segredos do Worker. A aplicação Node lê esse segredo pelo ambiente. O Workers Free admite 64 variáveis e segredos por Worker com até 5 KB por valor. [Limites](https://developers.cloudflare.com/workers/platform/limits/#environment-variables) · [Segredos](https://developers.cloudflare.com/workers/configuration/secrets/)

Em produção, o Hub já usa as 64 variáveis e segredos. O Worker auxiliar `free-search-hub-usage` recebe o segredo de telemetria e consulta as APIs autorizadas. O Hub o acessa pelo service binding `USAGE_TELEMETRY`, que devolve leituras. O auxiliar usa `wrangler.usage.jsonc`, sem rotas públicas ou URL de preview. Em uma instalação nova, implante o auxiliar antes do Worker principal. [Service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)

Os campos opcionais `vercelTeamId` e `copilot` no mesmo segredo configuram o escopo da equipe Vercel e uma credencial dedicada ao Copilot. Preserve os campos já configurados ao editar o JSON.

### Telegram e webhook

Para habilitar o envio externo, inclua `alertWebhook` com a URL HTTPS do destinatário, ou `alertTelegramToken` e `alertTelegramChat` com o token do bot e o identificador numérico do chat. Em Cloudflare, esses campos ficam no segredo `FSH_USAGE_CREDENTIALS` do Worker auxiliar. Em Node, ficam no segredo de mesmo nome do processo. A tela **Serviços → Alertas** mostra os canais configurados.

O agendador processa novos alertas de limiar, esgotamento, cobrança, falha de coleta e anomalia. O webhook recebe JSON com `event` igual a `usage.alert` e um `id` estável para deduplicação. O envio faz até quatro novas tentativas por canal após falha. Cada ciclo processa até quatro alertas. Os alertas continuam consultáveis no painel. [Telegram Bot API](https://core.telegram.org/bots/api#sendmessage)
