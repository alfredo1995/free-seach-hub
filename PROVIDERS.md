# Provedores do FREE SEARCH HUB

## Visão Geral

O FREE SEARCH HUB suporta 8 provedores de busca, divididos em duas categorias:

### Provedores com API Key (Oficiais)
Requerem registro e API key, mas oferecem limites gratuitos generosos.

### Provedores Sem API Key (Descoberta Própria)
Não requerem credenciais, usam scraping/parsing de feeds públicos.

---

## 1. Brave Search

| Característica | Valor |
|----------------|-------|
| **Tipo** | API Oficial |
| **API Key** | Obrigatória |
| **Limite Gratuito** | 2.000 requisições/mês |
| **Endpoint** | `https://api.search.brave.com/res/v1/web/search` |
| **Documentação** | https://api.search.brave.com/app/documentation |

### Configuração
```env
BRAVE_API_KEY=your-api-key-here
BRAVE_ENABLED=true
BRAVE_MONTHLY_QUOTA=2000
BRAVE_DAILY_QUOTA=100
```

### Características
- Resultados de alta qualidade
- Suporte a safe search
- Filtros por país e idioma
- Resposta estruturada com metadados ricos

### Exemplo de Resposta Normalizada
```json
{
  "id": "brave-abc123",
  "title": "Resultado da Busca",
  "url": "https://example.com/page",
  "snippet": "Trecho do conteúdo...",
  "source": "web",
  "provider": "brave",
  "score": 0.95,
  "publishedAt": "2024-01-15T10:30:00Z",
  "metadata": {
    "age": "2 days ago",
    "language": "en"
  }
}
```

---

## 2. Tavily

| Característica | Valor |
|----------------|-------|
| **Tipo** | API Oficial |
| **API Key** | Obrigatória |
| **Limite Gratuito** | 1.000 requisições/mês |
| **Endpoint** | `https://api.tavily.com/search` |
| **Documentação** | https://tavily.com/docs |

### Configuração
```env
TAVILY_API_KEY=your-api-key-here
TAVILY_ENABLED=true
TAVILY_MONTHLY_QUOTA=1000
TAVILY_DAILY_QUOTA=50
```

### Características
- Otimizado para LLMs e agentes de IA
- Busca profunda com contexto
- Filtros de domínio (include/exclude)
- Resposta com conteúdo completo opcional

---

## 3. Exa (anteriormente Metaphor)

| Característica | Valor |
|----------------|-------|
| **Tipo** | API Oficial |
| **API Key** | Obrigatória |
| **Limite Gratuito** | 1.000 requisições/mês |
| **Endpoint** | `https://api.exa.ai/search` |
| **Documentação** | https://docs.exa.ai |

### Configuração
```env
EXA_API_KEY=your-api-key-here
EXA_ENABLED=true
EXA_MONTHLY_QUOTA=1000
EXA_DAILY_QUOTA=50
```

### Características
- Busca neural/semântica
- Filtros por categoria (news, academic, etc.)
- Highlights de relevância
- Similaridade de documentos

---

## 4. Jina AI

| Característica | Valor |
|----------------|-------|
| **Tipo** | API Oficial |
| **API Key** | Obrigatória |
| **Limite Gratuito** | 10.000 requisições/mês |
| **Endpoint** | `https://s.jina.ai/http://...` |
| **Documentação** | https://jina.ai/search |

### Configuração
```env
JINA_API_KEY=your-api-key-here
JINA_ENABLED=true
JINA_MONTHLY_QUOTA=10000
JINA_DAILY_QUOTA=500
```

### Características
- Maior limite gratuito
- Extração de conteúdo completo
- Suporte a múltiplos formatos
- Reader API integrada

---

## 5. DuckDuckGo (HTML Scraping)

| Característica | Valor |
|----------------|-------|
| **Tipo** | HTML Scraping |
| **API Key** | Não necessária |
| **Limite** | Ilimitado (sujeito a rate limiting) |
| **Método** | Parsing de HTML da página de resultados |

### Configuração
```env
DUCKDUCKGO_ENABLED=true
```

### Características
- Zero custo, zero configuração
- Busca privada por padrão
- Sujeito a mudanças no HTML
- Rate limiting do site pode bloquear

### Limitações
- Não usar em alta frequência
- HTML pode mudar sem aviso
- Menos metadados estruturados

---

## 6. RSS Feeds

| Característica | Valor |
|----------------|-------|
| **Tipo** | Feed Parsing |
| **API Key** | Não necessária |
| **Limite** | Ilimitado |
| **Biblioteca** | rss-parser |

### Configuração
```env
RSS_ENABLED=true
DISCOVERY_USER_AGENT=FreeSearchHub/1.0
DISCOVERY_RESPECT_ROBOTS_TXT=true
```

### Uso
O RSS não é uma busca tradicional. O Discovery Engine:
1. Descobre feeds RSS em domínios conhecidos
2. Parsing automático de itens
3. Indexa títulos, links, descrições, datas
4. Permite busca textual nos itens indexados

### Exemplo de Descoberta
```typescript
// URLs de feeds RSS descobertos automaticamente
const feeds = [
  'https://example.com/feed.xml',
  'https://blog.example.com/rss',
  'https://news.example.com/rss.xml'
];
```

---

## 7. Atom Feeds

| Característica | Valor |
|----------------|-------|
| **Tipo** | Feed Parsing |
| **API Key** | Não necessária |
| **Limite** | Ilimitado |
| **Biblioteca** | cheerio + parsing XML nativo |

### Configuração
```env
ATOM_ENABLED=true
```

### Diferenças do RSS
- Formato XML mais estruturado
- Suporte a namespaces
- Metadados mais ricos (autores, categorias)
- Parsing via cheerio para flexibilidade

---

## 8. Sitemap XML

| Característica | Valor |
|----------------|-------|
| **Tipo** | XML Parsing |
| **API Key** | Não necessária |
| **Limite** | Ilimitado |
| **Biblioteca** | xml2js + parsing recursivo |

### Configuração
```env
SITEMAP_ENABLED=true
DISCOVERY_MAX_CONCURRENT=5
DISCOVERY_TIMEOUT_MS=10000
```

### Funcionamento
1. Descobre `sitemap.xml` no domínio
2. Parseia sitemaps index (lista de sitemaps)
3. Parseia cada sitemap de URLs
4. Extrai: URL, lastmod, changefreq, priority
5. Opcional: faz fetch do conteúdo para indexação

### Exemplo de Sitemap Index
```xml
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://example.com/sitemap-posts.xml</loc>
    <lastmod>2024-01-15</lastmod>
  </sitemap>
  <sitemap>
    <loc>https://example.com/sitemap-pages.xml</loc>
    <lastmod>2024-01-10</lastmod>
  </sitemap>
</sitemapindex>
```

---

## Comparação de Limites

| Provedor | Mensal | Diário | Custo | Confiabilidade |
|----------|--------|--------|-------|----------------|
| Brave | 2.000 | ~66 | Gratuito | Alta |
| Tavily | 1.000 | ~33 | Gratuito | Alta |
| Exa | 1.000 | ~33 | Gratuito | Alta |
| Jina AI | 10.000 | ~333 | Gratuito | Alta |
| DuckDuckGo | ∞ | ∞ | Gratuito | Média |
| RSS | ∞ | ∞ | Gratuito | Alta |
| Atom | ∞ | ∞ | Gratuito | Alta |
| Sitemap | ∞ | ∞ | Gratuito | Alta |

---

## Ordem de Fallback Recomendada

```env
FALLBACK_ORDER=brave,tavily,exa,jina,duckduckgo,rss,atom,sitemap
```

**Racional:**
1. **Brave** - Melhor qualidade geral, limite razoável
2. **Tavily** - Otimizado para IA, boa complementaridade
3. **Exa** - Busca semântica única
4. **Jina** - Maior limite, boa para volume
5. **DuckDuckGo** - Backup sem API key
6. **RSS/Atom/Sitemap** - Descoberta própria como último recurso

---

## Health Checks

Cada provedor implementa `healthCheck()`:

```typescript
interface ProviderHealthStatus {
  healthy: boolean;
  latency: number;        // ms
  lastCheck: Date;
  error?: string;
  quota?: ProviderQuotaStatus;
}
```

- Executado periodicamente (configurável)
- Atualiza status no ProviderManager
- Circuit breaker usa para decisões

---

## Adicionando Novo Provedor

1. Criar `src/adapters/novo-adapter.ts`:
```typescript
export class NovoAdapter extends BaseProviderAdapter {
  readonly providerName = 'novo';
  
  async search(query: SearchQuery): Promise<SearchResponse> {
    // Implementação
  }
  
  async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    // Implementação
  }
  
  // ... outros métodos obrigatórios
}
```

2. Registrar em `src/providers/provider-factory.ts`:
```typescript
private static adapters = {
  // ...
  novo: () => new NovoAdapter(),
};
```

3. Adicionar configurações em `.env.example`
4. Testar e documentar