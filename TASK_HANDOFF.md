# Continuidade do FREE SEARCH HUB · 12 de dezembro de 2026

O painel de produção usa a revisão [`606a583`](https://github.com/alfredo1995/free-seach-hub/commit/606a583), versão Cloudflare `2e161f25-c55f-4514-9ec0-30b41b6f4866`. O Worker privado de telemetria usa a mesma revisão, versão `6505ceca-8d47-4eb1-a857-4faed39a0f33`. Cada versão recebe 100% do tráfego de seu Worker. O trabalho partiu de `0d21e01180ecf91b217cd6b4caca3b4a136b578e`. [Painel](https://free-search-hub.alfredogomes1995.workers.dev/admin) · [Estado operacional](./PROJECT_STATUS.md)

## Acesso pelo painel

| Menu existente | Atalhos e formulários |
| --- | --- |
| Dashboard | Consumo Global, Testador de Pesquisa, Histórico de Pesquisas e Logs |
| Serviços | Consumo Global, Histórico de Consumo, Alertas, Custos e Planos, Otimização de Recursos |
| Cotas | Renovação de Cotas |
| Clientes | Projetos e consumidores com chave individual |
| Discovery Engine | Execuções de descoberta |
| Configurações | Chaves, origens CORS e encerramento da sessão |

O teste `tests/e2e/continuity-browser.mjs` usa Edge, abre links profundos a partir do login e verifica os 19 destinos nos tamanhos desktop e mobile. Em produção, use o modo de leitura. Em uma base isolada, `FSH_BROWSER_WRITE_TEST=1` habilita a verificação de gravação. As capturas e medições ficam em `Downloads/Evidencias/FREE-SEARCH-HUB/2026-12-12-CONTINUIDADE`.

## Coleta e pendências

| Integração | Estado e dependência |
| --- | --- |
| GitHub Actions | Execuções mensais nos três repositórios. O passo seguinte de billing exige permissão para minutos faturáveis, artefatos, cache e Packages. |
| Cloudflare | Cron em produção. Analytics respondeu na sessão interativa. Coleta contínua depende de um token dedicado **Account Analytics Read**. A API de billing retornou HTTP 403. |
| Vercel | HTTP 403 no endpoint de deploy usando a credencial de desenvolvimento com o escopo da equipe. Requer token REST autorizado no projeto. |
| Supabase | A Management API exige credencial de leitura. O Inngest voltou a registrar `Unregistered API key` em execuções do Job Agent, coerente com a falha de persistência documentada na etapa 3. |
| Inngest e Groq | Leitura pontual de sete funções do Inngest, 24 execuções com falha na janela consultada e 11 modelos Groq. Para coleta contínua, configure credenciais autorizadas de monitoramento. Execuções e tokens podem entrar por eventos autenticados. |
| OpenAI, Gemini, Hugging Face e OpenRouter | Adaptadores disponíveis. A coleta contínua depende de credenciais autorizadas. Os endpoints de inventário têm cobertura limitada. |
| GitHub Copilot | Relatório pessoal de créditos de IA depende de credencial com **Plan Read**. O consumo corporativo requer a fonte da organização. |
| Codex, Kilo Code, Cline e Claude Code | Leituras manuais e serviços de eventos autenticados podem ser cadastrados para os projetos autorizados. |
| Provedores de pesquisa | Tentativas registradas pelo Hub. Saldos oficiais verificados de Firecrawl, Tavily, ScraperAPI, ScrapingBee, SearchAPI e SocialCrawl. |
| Job Agent AI e Senha Freeroll Poker | Saúde pública e cotas individuais do Hub verificadas. O Poker publica contagem de torneios e fontes. |
| Telegram e webhook | Fila e retentativas publicadas. A entrega externa aguarda destino autorizado no segredo do Worker auxiliar. |

As instruções de credenciais e de entrega de alertas estão no [Usage Monitor](./USAGE_MONITOR.md). A matriz de verificação desta etapa está no [estado operacional](./PROJECT_STATUS.md).
