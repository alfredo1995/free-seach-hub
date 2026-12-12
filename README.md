# Free Search Hub

> Motor de busca em TypeScript que orquestra **26 adaptadores** com fallback automático, circuit breaker, cache e controle de cotas.

<img width="1440" height="1000" alt="free-search-hub" src="https://github.com/user-attachments/assets/35433789-4516-46c1-81cf-b8ae25876c0d" />

Desacoplado de consumidores específicos, pode ser usado de três formas:

| Modo | Como usar |
| :--- | :--- |
| **Pacote npm** | `import { createSearchEngine } from 'free-search-hub'` |
| **Serviço HTTP** | API REST via Fastify (`npm run dev` / `npm start`) |
| **CLI standalone** | `node dist/cli.js` |

**Links rápidos:** [Painel Cloudflare](https://free-search-hub.alfredogomes1995.workers.dev) · [API de Pesquisa](https://free-search-hub.alfredogomes1995.workers.dev/api/search) · [Criar Conta / Login](https://free-search-hub.alfredogomes1995.workers.dev/login)  
**Docs:** [Guia de Operação](./OPERACAO.md) · [Catálogo de Provedores](./PROVIDERS.md) · [Usage Monitor](./USAGE_MONITOR.md) · [Status do Projeto](./PROJECT_STATUS.md)

---

## Instalação e Execução

**Requisitos:** Node.js ≥ 20, npm ≥ 10

```bash
git clone [https://github.com/alfredo1995/free-seach-hub](https://github.com/alfredo1995/free-seach-hub)
cd free-seach-hub
npm install
cp .env.example .env   # Configure suas API keys
npm run dev            # Desenvolvimento (http://localhost:3000)
# ou
npm run build && npm start
