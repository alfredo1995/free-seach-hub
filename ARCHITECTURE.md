# Arquitetura do FREE SEARCH HUB

## Visão Geral da Arquitetura

O FREE SEARCH HUB segue uma arquitetura modular baseada em componentes desacoplados, permitindo extensibilidade e manutenibilidade.

```
┌─────────────────────────────────────────────────────────────┐
│                      API HTTP (Fastify)                     │
├─────────────────────────────────────────────────────────────┤
│                    Search Engine (Core)                     │
├─────────────┬─────────────┬─────────────┬───────────────────┤
│  Provider   │   Quota     │   Circuit   │   Result          │
│  Manager    │   Manager   │   Breaker   │   Processor       │
├─────────────┴─────────────┴─────────────┴───────────────────┤
│                    Provider Adapters                          │
│  ┌──────┐ ┌──────┐ ┌─────┐ ┌──────┐ ┌────────┐ ┌────────┐  │
│  │Brave │ │Tavily│ │ Exa │ │ Jina │ │DuckDuck│ │RSS/Atom│  │
│  └──────┘ └──────┘ └─────┘ └──────┘ └────────┘ └────────┘  │
├─────────────────────────────────────────────────────────────┤
│                    Discovery Engine                           │
│  ┌─────────┐ ┌─────────┐ ┌────────────┐ ┌──────────────┐   │
│  │  RSS    │ │  Atom   │ │ Sitemap    │ │   Crawler    │   │
│  └─────────┘ └─────────┘ └────────────┘ └──────────────┘   │
├─────────────────────────────────────────────────────────────┤
│                    Storage Layer                              │
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────────────┐   │
│  │   Quotas    │ │   Cache     │ │   Metrics/Health    │   │
│  └─────────────┘ └─────────────┘ └─────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

## Componentes Principais

### 1. SearchEngine (Core)
Orquestrador principal que coordena todos os outros componentes.
- Recebe requisições de pesquisa
- Gerencia ordem de fallback
- Processa e normaliza resultados
- Expõe API pública

### 2. ProviderManager
Gerencia o ciclo de vida dos provedores:
- Registro/desregistro de provedores
- Inicialização
- Estados baseados nas configurações, cotas, circuit breaker e execuções observadas
- Elegibilidade por capacidade e custo, seguida por prioridade e desempenho observado

### 3. Provider Adapters (Padrão Adapter)
Cada provedor implementa a interface `ProviderAdapter`:
```typescript
interface ProviderAdapter {
  readonly providerName: string;
  search(query: SearchQuery): Promise<SearchResponse>;
  healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus>;
  getQuotaStatus(config: ProviderConfig): Promise<ProviderQuotaStatus>;
  normalizeResults(rawResults: unknown[]): SearchResult[];
  validateResult(result: SearchResult): boolean;
  updateConfig(config: ProviderConfig): void;
}
```

### 4. QuotaManager
Controla uso de cotas por provedor:
- Contadores mensais e diários
- Persistência no backend ativo, SQLite ou JSON
- Reset automático baseado em data configurada
- Verificação de disponibilidade antes de executar

### 5. CircuitBreaker
Protege contra falhas em cascata:
- Estados: CLOSED → OPEN → HALF_OPEN
- Threshold configurável de falhas
- Timeout para tentativa de recuperação
- Estatísticas de monitoramento

### 6. ResultProcessor
- **ResultNormalizer**: Calcula scores normalizados, aplica boosts (recência, domínio)
- **DeduplicationEngine**: Remove duplicatas por URL, mantém maior score

### 7. DiscoveryEngine
Projetos configuráveis combinam pesquisa web, RSS, Atom, Sitemap e links públicos em HTML. O motor usa as saídas normalizadas do SearchEngine, pontua relevância, deduplica URLs por projeto e persiste agendamentos, fontes e execuções. O monitor faz leituras limitadas de páginas públicas e registra a última verificação.

### 8. Storage Layer
Persistência local com fallback automático:
- **SQLiteStorageManager**: Primary backend (better-sqlite3)
- **JsonStorageManager**: Fallback when native bindings unavailable (Node.js 26+)
- Both implement `StorageBackend` interface

Dados persistidos:
- Contadores de quota (com TTL)
- Cache de pesquisas (com TTL)
- Métricas de desempenho
- Health checks históricos
- URLs descobertas

## Fluxo de Pesquisa

```
1. Cliente → POST /api/search
2. SearchEngine.search(query)
3. ProviderManager.executeWithFallback()
   Para cada provedor na ordem de fallback:
   a. Verifica se habilitado
   b. Verifica CircuitBreaker.isAvailable()
   c. Valida categoria, credencial, custo, cooldown e saldo
   d. Reserva cota e executa provider.search()
   e. Em sucesso: atualiza saúde e circuit breaker
   f. Em falha: registra falha, tenta próximo
4. Processa resultados (normalize + deduplicate)
5. Retorna SearchResponse
```

## Configuração

A configuração inicial vem do ambiente (`.env`). Alterações autenticadas no painel persistem no StorageBackend e prevalecem sobre os padrões:
- `FALLBACK_ORDER`: Ordem de prioridade dos provedores
- `*_ENABLED`: Habilita/desabilita provedor individual
- `*_API_KEY`: Credenciais dos provedores
- `*_MONTHLY_QUOTA`: Limites mensais
- `CIRCUIT_BREAKER_*`: Configurações do circuit breaker
- `CACHE_*`: Configurações de cache

## Extensibilidade

Para adicionar novo provedor:
1. Criar adapter em `src/adapters/novo-adapter.ts` extendendo `BaseProviderAdapter`
2. Registrar no `ProviderFactory`
3. Adicionar configurações no `.env.example`
4. Provedor entra automaticamente no fallback

## Padrões Utilizados

- **Adapter**: Isola diferenças entre APIs dos provedores
- **Strategy**: Fallback ordenado como estratégia de seleção
- **Circuit Breaker**: Prevenção de falhas em cascata
- **Factory**: Criação de provedores baseada em configuração
- **Singleton**: SearchEngine e ConfigurationManager
- **Dependency Injection**: ProviderManager recebe QuotaManager e Storage
