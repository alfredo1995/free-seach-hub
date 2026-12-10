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
- `ADMIN_API_KEY` controla ajustes administrativos. `API_KEY` identifica aplicações consumidoras. `FREE_SEARCH_HUB_ADMIN_API_KEY` e `FREE_SEARCH_HUB_API_KEY` também são aceitas. O servidor inicializa chaves independentes quando ausentes. O painel local em desenvolvimento pode iniciar sessão pelo loopback. Em produção, configure uma chave administrativa e uma chave de consumo explicitamente.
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
