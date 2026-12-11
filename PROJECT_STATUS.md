# Estado operacional do FREE SEARCH HUB

## Ativação e hospedagem · 10 de dezembro de 2026

**Validação local:** 9 de 21 provedores retornaram resultados reais pela API HTTP. DuckDuckGo, Firecrawl, Context.dev, Exa, Parallel e You.com responderam à busca de documentação Node.js. RSS, Atom e Sitemap responderam com fontes reais de We Work Remotely, Go Blog e Node.js. O Context.dev voltou a responder sem chave após o 429 anterior. Exa, Parallel e You.com passaram a usar os perfis públicos dos respectivos serviços no modo de custo zero. As credenciais REST existentes continuam salvas para os fluxos que as utilizam. [Context.dev](https://www.context.dev/pricing) · [Exa](https://exa.ai/mcp) · [Parallel](https://parallel.ai/mcp) · [You.com](https://about.you.com/product/web-search-api) · [Firecrawl](https://docs.firecrawl.dev/features/search) · [Resultados HTTP](./audit/evidence/ativacao/pesquisas-locais.json)

| Provedor restante | Franquia oficial e motivo concreto |
| --- | --- |
| Brave | US$ 5 mensais. Pré-pago sem recarga automática ou limite adicional de US$ 0 são possíveis; a configuração de cobrança da chave atual ficou sem verificação. [Preços e limites](https://api-dashboard.search.brave.com/documentation/resources/help-feedback) |
| Tavily | Researcher com 1.000 créditos por mês. O saldo retornou 998, com `paygo_usage=0` e `paygo_limit=null`. A API não confirmou um teto PAYGO zero. [Franquia](https://help.tavily.com/articles/8298987937-billing-credits-usage-limits) · [Uso](https://docs.tavily.com/documentation/api-reference/endpoint/usage) |
| Jina | A busca `s.jina.ai` exige chave, confirmado pelo 401 anônimo. Reader gratuito por URL é outro produto. A franquia da chave de busca e o estado da recarga automática ficaram sem confirmação. [Reader e Search](https://jina.ai/reader/) |
| ScraperAPI | A conta informou 4.925 de 5.000 créditos. O número não identifica o plano nem comprova ausência de excedente. [Planos](https://www.scraperapi.com/pricing/) |
| ScrapingBee | A conta informou 973 de 1.000 créditos. A oferta inicial é experimental e a resposta de uso não confirma as condições de cobrança da conta. [Planos](https://www.scrapingbee.com/pricing/) |
| ZenRows | Plano gratuito anunciado com 5.000 créditos mensais. A edição vigente da conta ligada à chave precisa de confirmação. [Planos](https://www.zenrows.com/pricing) |
| Apify | Plano Free com US$ 5 mensais. O token autenticou em `/v2/users/me`, mas a leitura do Actor configurado retornou 404 `record-or-token-not-found`. Disponibilidade, permissões e preço desse Actor ficaram sem verificação; nenhuma execução foi iniciada. [Planos](https://apify.com/pricing) · [Get Actor](https://docs.apify.com/api/v2/actor-get) |
| Zyte | US$ 5 de teste por 30 dias. A garantia gratuita recorrente ficou sem confirmação. [Planos](https://www.zyte.com/pricing/) |
| Linkup | A oferta anuncia até 4.000 buscas gratuitas e opera com preços por uso. O saldo gratuito, a renovação e o bloqueio de cobrança da chave atual ficaram sem confirmação. [Planos](https://www.linkup.so/pricing) |
| SearchAPI | A conta retornou 99 créditos, sem franquia mensal reportada. A resposta não prova teto zero de cobrança. [Planos](https://www.searchapi.io/pricing) |
| Serper | 2.500 consultas iniciais sem cartão. O saldo gratuito e a condição de recarga da chave atual ficaram sem confirmação. [Oferta](https://serper.dev/) |
| Crawl4AI | O conector Cloud está sem credencial. O Crawl4AI autohospedado é uma alternativa de crawling quando houver computação disponível. [Crawl4AI](https://docs.crawl4ai.com/) |

**Consumidores.** A API local retornou quatro resultados para a consulta de freerolls e quatro para a consulta de vagas remotas. O Discovery Engine persistiu 12 fontes por projeto, incluindo calendários da Americas Cardroom e PokerStars, e vagas de We Work Remotely. O script original do Poker retornou cinco resultados reais com o pacote desta revisão instalado em diretório isolado. Job Agent AI possui conectores próprios. A integração dos consumidores com uma URL pública continua pendente. [Resultados HTTP e fontes](./audit/evidence/ativacao/pesquisas-locais.json)

**Agendamento.** O processo local executou automaticamente um projeto vencido em uma base temporária, buscou quatro fontes RSS reais e manteve as quatro após reinício. [Evidência do agendamento local](./audit/evidence/ativacao/agendamento-local.json)

**Hospedagem.** A sessão autenticada do Supabase lista dois projetos ativos dos consumidores. O plano Free permite dois projetos ativos por proprietário ou administrador. As Edge Functions Free têm 150 segundos de duração máxima e o domínio padrão converte HTML em texto simples. O Hub atual requer um processo Node contínuo, armazenamento persistente e agendamento dentro do processo. Reutilizar os projetos dos consumidores exigiria uma migração de arquitetura e alteração das bases em uso. [Limites do plano Free](https://supabase.com/docs/guides/platform/billing-on-supabase) · [Limites de Edge Functions](https://supabase.com/docs/guides/functions/limits)

Render Free não oferece volume persistente e suspende processos ociosos. Railway Free tem volume, mas suspende os serviços entre requisições e não inclui cron. Oracle Always Free tem VM e armazenamento compatíveis, mas não há uma instância autenticada disponível nesta sessão e a criação depende de conta e capacidade regional. URL pública, API pública e agendamento em nuvem seguem pendentes. O custo adicional de infraestrutura desta revisão foi zero. [Render Free](https://render.com/docs/free) · [Railway Free](https://docs.railway.com/pricing/free-plan) · [Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

**Validação.** O Edge abriu os 11 módulos após reiniciar o servidor e mostrou 63 pesquisas, 21 provedores e 54 fontes. Passaram 248 testes unitários, 6 de integração, os 5 cenários de regressão do painel e a navegação administrativa completa em uma cópia isolada. Typecheck, lint, build e npm pack também passaram. O You.com retornou três resultados nas consultas isoladas e devolveu 429 nos retestes automatizados do conjunto de provedores. [Dashboard](./audit/evidence/ativacao/01-dashboard.png) · [Provedores](./audit/evidence/ativacao/02-provedores.png) · [Fallback](./audit/evidence/ativacao/05-fallback.png) · [Reteste de provedores](./audit/evidence/ativacao/provedores-reteste.json)

## Auditoria anterior

**Validação de 10 de dezembro de 2026** · [Painel local](http://localhost:3000) · [Guia de operação](./OPERACAO.md) · [Arquitetura](./ARCHITECTURE.md)

O Hub representa os 21 provedores e usa o mesmo inventário no Dashboard, em Provedores, Cotas, Testador, Fallback e Configurações. As métricas passam a distinguir pesquisas, tentativas, erros, respostas vazias e cache. Consultas individuais registram o provedor efetivo, e as pesquisas automáticas exibem a sequência executada e os motivos de descarte. Foram restauradas 16 credenciais de provedor e a configuração de Actor do Apify no `.env` local. O backend persistiu os ajustes administrativos, histórico, cotas e dados de descoberta.

## Provedores

As latências de pesquisa incluem o processamento do Hub. Valores de saldo são os observados na consulta, e podem mudar. Os endpoints de busca e os formatos de autenticação estão no [catálogo técnico](./PROVIDERS.md). O [relatório HTTP](./audit/evidence/provedores.json) contém a evidência individual.

| Provedor | Resultado real desta etapa |
| --- | --- |
| Brave | Credencial recuperada. Busca bloqueada enquanto o custo zero da conta não estiver comprovado. |
| Tavily | Saldo autenticado HTTP 200. 999 de 1.000 créditos restantes. O campo de política de excedente veio nulo, sem confirmação de bloqueio. Busca mantida bloqueada. |
| Exa | Credencial recuperada. Busca bloqueada pela política de custo. |
| Jina | Acesso anônimo em `s.jina.ai` retornou HTTP 401. Credencial recuperada, uso autenticado bloqueado pela política de custo. |
| ScraperAPI | Saldo autenticado HTTP 200. 50 de 5.000 consumidos. Busca mantida bloqueada até confirmação das condições de cobrança. |
| ScrapingBee | Saldo autenticado HTTP 200. 26 de 1.000 créditos consumidos. Busca mantida bloqueada até confirmação das condições de cobrança. |
| ZenRows | Credencial recuperada. Busca bloqueada pela política de custo. |
| Apify | Metadados do Actor retornaram HTTP 404, mesmo após normalização do formato de identificador. Execução do Actor bloqueada. |
| Zyte | Credencial recuperada. Busca bloqueada pela política de custo. A API de estatísticas exige uma chave de painel e identificador da organização. |
| Firecrawl | Disponível. Cinco resultados em português em 1.179 ms e cinco em inglês em 1.038 ms. Saldo autenticado HTTP 200, 976 de 1.000 no momento da medição. O acesso anônimo retornou HTTP 403. |
| Context.dev | Temporariamente indisponível na modalidade anônima nesta rede. HTTP 429 com `Retry-After`, confirmado novamente no teste de fallback. Uso autenticado bloqueado pela política de custo. |
| Linkup | Credencial recuperada. Busca bloqueada pela política de custo. |
| SearchAPI | Saldo autenticado HTTP 200. 99 créditos remanescentes, franquia mensal reportada como zero. Busca mantida bloqueada até confirmação das condições de cobrança. |
| Serper | Credencial recuperada. Busca bloqueada pela política de custo. |
| You.com | Credencial recuperada. Busca bloqueada pela política de custo. |
| Parallel | Credencial recuperada. Busca bloqueada pela política de custo. |
| Crawl4AI | Nenhuma chave disponível na configuração local. |
| DuckDuckGo | Disponível. Cinco resultados em português em 682 ms e cinco em inglês em 991 ms. Uma consulta anterior recebeu desafio automatizado HTTP 202. |
| RSS | Disponível. Cinco itens reais do feed do Node.js em 703 ms. |
| Atom | Disponível. Cinco itens reais do Go Blog em 1.592 ms. |
| Sitemap | Disponível. Cinco links do sitemap do Node.js em 1.321 ms. |

A origem das cotas e condições de uso está documentada nos serviços. [Firecrawl](https://docs.firecrawl.dev/billing) · [Tavily](https://docs.tavily.com/documentation/api-credits) · [Context.dev](https://www.context.dev/blog/web-search-and-scrape-without-an-api-key) · [ScraperAPI](https://docs.scraperapi.com/account-management/credit-usage) · [ScrapingBee](https://www.scrapingbee.com/documentation/#usage-endpoint) · [SearchAPI](https://www.searchapi.io/docs/account-api) · [Zyte](https://docs.zyte.com/zyte-api/usage/stats/)

## Validação e evidência

- **Medição final.** 49 pesquisas persistidas, com 48 sucessos, 1 falha e 3 respostas de cache. O Hub registrou 47 tentativas, 1 fallback efetivo e 1.126 ms de latência média. O inventário tinha 5 provedores disponíveis entre 21 cadastrados. [Métricas e persistência](./audit/evidence/estado.json)
- **Fallback real.** Context.dev respondeu HTTP 429 e o DuckDuckGo entregou três resultados em 939 ms de ponta a ponta, com uma troca efetiva de provedor. [Execução registrada](./audit/evidence/fallback-real.json)
- **Descoberta.** Dois projetos de demonstração persistiram 30 fontes, 20 de documentação e publicações técnicas e 10 do projeto de vagas. A repetição deduplicou URLs, 20 fontes receberam verificações e uma execução agendada foi concluída automaticamente. Um trabalho interrompido durante a validação foi identificado após reiniciar. O projeto de vagas voltou ao modo manual ao fim do teste automático para conservar a franquia de busca.
- **Navegador.** Microsoft Edge validou as 11 telas em 52 requisições ao Fastify, com zero erros no console. O teste cobriu busca individual, pesquisa automática, filtros, paginação, alterações de provedores, saldo remoto, CORS, acesso administrativo, fallback, cadastro de projeto e leitura das fontes.
- **Automação.** 245 testes unitários e de regressão passaram, incluindo fallback, reserva concorrente de cotas, controle de cobrança e durabilidade. Os seis testes de integração com rede externa passaram. TypeScript, ESLint, build e empacotamento npm passaram. O tarball foi inspecionado e nenhum dos arquivos locais de credenciais ou dados operacionais foi incluído.
- **Biblioteca e serviço.** O tarball `free-search-hub@1.0.1` foi instalado em diretório externo, retornou três resultados web e persistiu duas fontes RSS pelo Discovery Engine exportado. O script original do projeto Poker usou o pacote empacotado e retornou cinco resultados. O clone do Job Agent AI usa conectores próprios e não contém um cliente Hub. O contrato de consumo foi exercitado externamente com uma consulta de vagas, cache e um projeto de descoberta, que persistiu 10 fontes. [Cliente Poker](https://github.com/alfredo1995/poker-senha-freeroll) · [Job Agent AI](https://github.com/alfredo1995/job-agent-ai)
- **Persistência.** O reinício recuperou configurações, chaves locais, histórico, projetos, fontes e registros de execução. Um bloqueio transitório de rename no Windows foi reproduzido e corrigido com retry e proteção contra perda de modificações simultâneas. O módulo SQLite nativo opcional não carregou no Node 26.15.0 deste host. O backend JSON foi o utilizado em operação.

| Telas | Capturas |
| --- | --- |
| Operação | [Dashboard](./audit/evidence/01-dashboard.png) · [Provedores](./audit/evidence/02-provedores.png) · [Cotas](./audit/evidence/04-cotas.png) |
| Pesquisas | [Testador](./audit/evidence/03-testador.png) · [Fallback](./audit/evidence/05-fallback.png) · [Histórico](./audit/evidence/06-historico.png) · [Logs](./audit/evidence/07-logs.png) |
| Administração | [Configurações](./audit/evidence/08-configuracoes.png) |
| Descoberta | [Discovery Engine](./audit/evidence/09-discovery.png) · [Execuções](./audit/evidence/10-execucoes.png) · [Fontes](./audit/evidence/11-fontes.png) |

## Escopo do Git

Os arquivos do Hub mudaram na árvore de trabalho de `main`, baseada em `e073f5f`, alinhada com `origin/main`. O atalho local pré-existente foi preservado. Esta etapa não criou commit, push ou deploy. A configuração carregada fica em `.env` e o estado de execução fica em `data/`, ambos ignorados pelo Git. [Arquivos e estado do Git](./audit/evidence/git.txt)
