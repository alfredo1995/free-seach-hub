# FREE SEARCH HUB

Serviço independente de inteligência, gerenciamento e orquestração de Search APIs gratuitas.

## Visão Geral

O **FREE SEARCH HUB** é uma infraestrutura reutilizável que permite a diferentes aplicações pesquisar na internet através de múltiplos provedores, selecionar automaticamente os serviços disponíveis, controlar cotas gratuitas e executar fallback inteligente quando um provedor falhar.

### Características Principais

- **Múltiplos Provedores**: Brave, Tavily, Exa, Jina AI, DuckDuckGo, RSS, Atom, Sitemaps XML
- **Fallback Inteligente**: Alterna automaticamente entre provedores em caso de falha
- **Controle de Cotas**: Gerencia limites gratuitos individuais por provedor
- **Circuit Breaker**: Suspende temporariamente provedores com falhas recorrentes
- **Descoberta Própria**: RSS, Atom, Sitemaps e crawling para não depender apenas de APIs
- **API HTTP**: Interface REST para consumo por aplicações externas
- **Pacote TypeScript**: Uso direto via import ou consumo remoto via HTTP
- **Custo Zero**: Apenas provedores com modalidade gratuita comprovada

## Instalação

```bash
# Clonar o repositório
git clone https://github.com/your-org/free-search-hub
cd free-search-hub

# Instalar dependências
npm install

# Copiar arquivo de ambiente
cp .env.example .env

# Editar .env com suas API keys
# Pelo menos uma API key é necessária para provedores que exigem
```

## Configuração

Configure as variáveis de ambiente no arquivo `.env`:

```env
# Servidor
HOST=0.0.0.0
PORT=3000
NODE_ENV=development
LOG_LEVEL=info

# Autenticação da API (opcional)
API_KEY=your-secure-api-key

# Provedores - API Keys (obtenha nos sites dos provedores)
BRAVE_API_KEY=your-brave-key
TAVILY_API_KEY=your-tavily-key
EXA_API_KEY=your-exa-key
JINA_API_KEY=your-jina-key

# Provedores habilitados
BRAVE_ENABLED=true
TAVILY_ENABLED=true
EXA_ENABLED=true
JINA_API_KEY=true
DUCKDUCKGO_ENABLED=true
RSS_ENABLED=true
ATOM_ENABLED=true
SITEMAP_ENABLED=true

# Ordem de fallback
FALLBACK_ORDER=brave,tavily,exa,jina,duckduckgo,rss,atom,sitemap
```

## Uso

### Como Serviço HTTP

```bash
# Desenvolvimento
npm run dev

# Produção
npm run build
npm start
```

A API estará disponível em `http://localhost:3000`.

#### Endpoints

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| GET | `/api/health` | Health check do serviço |
| POST | `/api/search` | Realizar pesquisa |
| GET | `/api/providers` | Listar provedores e status |
| GET | `/api/providers/status` | Status detalhado dos provedores |
| GET | `/api/providers/quotas` | Cotas de uso por provedor |
| GET | `/api/metrics` | Métricas de desempenho |
| POST | `/api/providers/:provider/enable` | Habilitar provedor |
| POST | `/api/providers/:provider/disable` | Desabilitar provedor |

#### Exemplo de Pesquisa

```bash
curl -X POST http://localhost:3000/api/search \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -d '{
    "query": "free search api",
    "options": {
      "maxResults": 10,
      "language": "en",
      "safeSearch": true
    }
  }'
```

### Como Pacote TypeScript

```typescript
import { createSearchEngine, SearchEngine } from 'free-search-hub';

// Criar instância
const engine = await createSearchEngine();

// Realizar pesquisa
const response = await engine.search({
  query: 'typescript tutorial',
  options: {
    maxResults: 10,
    recencyDays: 30
  }
});

console.log(response.results);
```

## Provedores Suportados

| Provedor | API Key | Limite Gratuito | Tipo |
|----------|---------|-----------------|------|
| Brave Search | Sim | 2.000/mês | API Oficial |
| Tavily | Sim | 1.000/mês | API Oficial |
| Exa | Sim | 1.000/mês | API Oficial |
| Jina AI | Sim | 10.000/mês | API Oficial |
| DuckDuckGo | Não | Ilimitado* | HTML Scraping |
| RSS | Não | Ilimitado | Feed Parsing |
| Atom | Não | Ilimitado | Feed Parsing |
| Sitemap XML | Não | Ilimitado | XML Parsing |

*Sujeito a rate limiting do site.

## Arquitetura

```
free-search-hub/
├── src/
│   ├── core/           # Motor principal, circuit breaker, quota manager
│   ├── providers/      # Interface e factory de provedores
│   ├── adapters/       # Adaptadores específicos por provedor
│   ├── discovery/      # Engine de descoberta (RSS, Atom, Sitemap)
│   ├── api/            # Servidor HTTP (Fastify)
│   ├── config/         # Gerenciamento de configuração
│   ├── storage/        # Persistência (SQLite/PostgreSQL)
│   ├── types/          # Definições de tipos TypeScript
│   └── utils/          # Utilitários (logger, etc.)
├── tests/              # Testes automatizados
└── data/               # Banco de dados SQLite
```

## Desenvolvimento

```bash
# Executar testes
npm test

# Executar testes com coverage
npm run test:coverage

# Type checking
npm run typecheck

# Lint
npm run lint

# Build
npm run build
```

## Segurança

- Credenciais nunca são expostas nos logs ou endpoints
- Autenticação via API Key entre aplicações
- Rate limiting na API HTTP
- Validação de variáveis de ambiente
- Redação de dados sensíveis nos logs

## Licença

MIT