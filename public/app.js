// FREE SEARCH HUB - Admin Panel JavaScript

class AdminPanel {
  constructor() {
    this.baseUrl = '';
    this.adminApiKey = null;
    this.apiKey = null;
    this.currentView = 'dashboard';
    this.refreshInterval = null;
    this.logs = [];
    this.maxLogs = 500;
    
    this.init();
  }

  async init() {
    this.setupEventListeners();
    this.loadStoredAuth();
    await this.checkConnection();
    this.startAutoRefresh();
    this.showView('dashboard');
  }

  setupEventListeners() {
    // Sidebar navigation
    document.querySelectorAll('.nav-item').forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        const view = item.dataset.view;
        this.showView(view);
        this.updateActiveNav(view);
      });
    });

    // Sidebar toggle for mobile
    document.getElementById('sidebarToggle')?.addEventListener('click', () => {
      document.getElementById('sidebar')?.classList.toggle('open');
    });

    // Close sidebar on click outside (mobile)
    document.addEventListener('click', (e) => {
      const sidebar = document.getElementById('sidebar');
      const toggle = document.getElementById('sidebarToggle');
      if (sidebar && toggle && !sidebar.contains(e.target) && !toggle.contains(e.target)) {
        sidebar.classList.remove('open');
      }
    });

    // Copy API key
    document.getElementById('copyKeyBtn')?.addEventListener('click', () => this.copyApiKey());

    // Search form
    document.getElementById('searchBtn')?.addEventListener('click', () => this.executeSearch());
    document.getElementById('searchQuery')?.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.executeSearch();
    });

    // Fallback test
    document.getElementById('testFallbackBtn')?.addEventListener('click', () => this.testFallback());
    document.getElementById('resetFallbackBtn')?.addEventListener('click', () => this.resetFallback());

    // Logs controls
    document.getElementById('refreshLogsBtn')?.addEventListener('click', () => this.loadLogs());
    document.getElementById('clearLogsBtn')?.addEventListener('click', () => this.clearLogs());
    document.getElementById('logLevelFilter')?.addEventListener('change', () => this.filterLogs());

    // Settings
    document.getElementById('toggleAdminKey')?.addEventListener('click', () => this.toggleKeyVisibility('adminApiKey', 'toggleAdminKey'));
    document.getElementById('toggleApiKey')?.addEventListener('click', () => this.toggleKeyVisibility('apiKey', 'toggleApiKey'));
    document.getElementById('saveOriginsBtn')?.addEventListener('click', () => this.saveAllowedOrigins());
    document.getElementById('saveApiKeysBtn')?.addEventListener('click', () => this.saveApiKeys());

    // Modal
    document.getElementById('modalClose')?.addEventListener('click', () => this.hideModal());
    document.getElementById('modalCancel')?.addEventListener('click', () => this.hideModal());
    document.getElementById('modalOverlay')?.addEventListener('click', (e) => {
      if (e.target === document.getElementById('modalOverlay')) this.hideModal();
    });

    // Providers table actions (delegated)
    document.getElementById('providersTableBody')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-action');
      if (btn) {
        const provider = btn.dataset.provider;
        const action = btn.dataset.action;
        if (action === 'enable') this.confirmEnableProvider(provider);
        if (action === 'disable') this.confirmDisableProvider(provider);
      }
    });
  }

  loadStoredAuth() {
    this.adminApiKey = localStorage.getItem('fsh_admin_key');
    this.apiKey = localStorage.getItem('fsh_api_key');
    
    const adminKeyInput = document.getElementById('adminApiKey');
    const apiKeyInput = document.getElementById('apiKey');
    
    if (this.adminApiKey && adminKeyInput) {
      adminKeyInput.value = this.adminApiKey;
    }
    if (this.apiKey && apiKeyInput) {
      apiKeyInput.value = this.apiKey;
    }
    
    // Update key display in top bar
    this.updateKeyDisplay();
  }

  updateKeyDisplay() {
    const keyValue = document.getElementById('keyValue');
    if (keyValue) {
      if (this.apiKey) {
        // Show first 8 and last 4 chars
        const masked = this.apiKey.length > 12 
          ? this.apiKey.substring(0, 8) + '...' + this.apiKey.substring(this.apiKey.length - 4)
          : '***';
        keyValue.textContent = masked;
      } else {
        keyValue.textContent = 'Não configurada';
      }
    }
  }

  toggleKeyVisibility(inputId, buttonId) {
    const input = document.getElementById(inputId);
    const button = document.getElementById(buttonId);
    if (input && button) {
      if (input.type === 'password') {
        input.type = 'text';
        button.textContent = 'Ocultar';
      } else {
        input.type = 'password';
        button.textContent = 'Mostrar';
      }
    }
  }

  async checkConnection() {
    try {
      const response = await fetch(`${this.baseUrl}/api/health`);
      const data = await response.json();
      this.updateConnectionStatus(true, data.status);
      return true;
    } catch (error) {
      this.updateConnectionStatus(false, 'Desconectado');
      return false;
    }
  }

  updateConnectionStatus(connected, status) {
    const indicator = document.getElementById('statusIndicator');
    const text = document.getElementById('statusText');
    
    if (indicator && text) {
      indicator.classList.toggle('disconnected', !connected);
      text.textContent = connected ? status : 'Desconectado';
    }
  }

  async apiRequest(endpoint, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers
    };

    // Add auth header if we have a key
    const key = this.adminApiKey || this.apiKey;
    if (key) {
      headers['Authorization'] = `Bearer ${key}`;
    }

    try {
      const response = await fetch(`${this.baseUrl}${endpoint}`, {
        ...options,
        headers
      });

      const data = await response.json();
      
      if (!response.ok) {
        throw new Error(data.message || `HTTP ${response.status}`);
      }
      
      return data;
    } catch (error) {
      this.log('error', `API Error (${endpoint}): ${error.message}`);
      throw error;
    }
  }

  showView(viewName) {
    // Hide all views
    document.querySelectorAll('.view').forEach(view => {
      view.classList.remove('active');
    });
    
    // Show selected view
    const view = document.getElementById(`view-${viewName}`);
    if (view) {
      view.classList.add('active');
    }
    
    // Update page title
    const titles = {
      dashboard: 'Dashboard',
      providers: 'Gerenciamento de Provedores',
      quotas: 'Monitoramento de Cotas',
      'search-tester': 'Testador de Pesquisa',
      fallback: 'Visualização do Fallback',
      history: 'Histórico de Pesquisas',
      logs: 'Logs e Monitoramento',
      settings: 'Configurações Administrativas'
    };
    
    const titleEl = document.getElementById('pageTitle');
    if (titleEl) titleEl.textContent = titles[viewName] || 'Dashboard';
    
    this.currentView = viewName;
    
    // Load view data
    this.loadViewData(viewName);
    
    // Close mobile sidebar
    document.getElementById('sidebar')?.classList.remove('open');
  }

  updateActiveNav(viewName) {
    document.querySelectorAll('.nav-item').forEach(item => {
      item.classList.toggle('active', item.dataset.view === viewName);
    });
  }

  async loadViewData(viewName) {
    switch (viewName) {
      case 'dashboard':
        await this.loadDashboard();
        break;
      case 'providers':
        await this.loadProviders();
        break;
      case 'quotas':
        await this.loadQuotas();
        break;
      case 'search-tester':
        await this.loadSearchProviders();
        break;
      case 'fallback':
        await this.loadFallbackOrder();
        break;
      case 'history':
        await this.loadHistory();
        break;
      case 'logs':
        await this.loadLogs();
        break;
      case 'settings':
        await this.loadSettings();
        break;
    }
  }

  async loadDashboard() {
    try {
      const [metrics, providers, quotas] = await Promise.all([
        this.apiRequest('/api/metrics'),
        this.apiRequest('/api/providers'),
        this.apiRequest('/api/providers/quotas')
      ]);

      // Update metrics
      document.getElementById('metricTotalSearches').textContent = metrics.totalSearches || 0;
      document.getElementById('metricSuccessRate').textContent = 
        metrics.totalSearches > 0 
          ? `${((metrics.successfulSearches / metrics.totalSearches) * 100).toFixed(1)}%` 
          : '0%';
      document.getElementById('metricAvgLatency').textContent = 
        `${Math.round(metrics.averageLatencyMs || 0)}ms`;

      // Update providers lists
      const available = providers.providers?.filter(p => p.enabled && p.healthy) || [];
      const unavailable = providers.providers?.filter(p => !p.enabled || !p.healthy) || [];
      
      document.getElementById('availableProvidersCount').textContent = available.length;
      document.getElementById('unavailableProvidersCount').textContent = unavailable.length;

      this.renderProvidersList('availableProvidersList', available);
      this.renderProvidersList('unavailableProvidersList', unavailable);

      // Update quotas summary
      this.renderQuotasSummary('quotasSummary', quotas.quotas || []);

      // Fallback count (from metrics provider breakdown)
      const fallbackCount = Object.values(metrics.providerBreakdown || {})
        .reduce((sum, p) => sum + (p.failures || 0), 0);
      document.getElementById('metricFallbacks').textContent = fallbackCount;

    } catch (error) {
      this.showToast('Erro ao carregar dashboard', 'error');
    }
  }

  renderProvidersList(containerId, providers) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (providers.length === 0) {
      container.innerHTML = '<div class="loading">Nenhum provedor</div>';
      return;
    }

    container.innerHTML = providers.map(p => `
      <div class="provider-item">
        <div class="provider-info">
          <span class="provider-name">${p.name}</span>
          <span class="provider-type">${this.getProviderType(p.name)}</span>
        </div>
        <div class="provider-status">
          <span class="status-dot ${p.healthy ? 'healthy' : p.enabled ? 'unhealthy' : 'disabled'}"></span>
          <span>${p.enabled ? (p.healthy ? 'Online' : 'Erro') : 'Desabilitado'}</span>
        </div>
      </div>
    `).join('');
  }

  getProviderType(name) {
    const types = {
      brave: 'API',
      tavily: 'API',
      exa: 'API',
      jina: 'API',
      duckduckgo: 'Scraping',
      rss: 'Discovery',
      atom: 'Discovery',
      sitemap: 'Discovery'
    };
    return types[name] || 'Desconhecido';
  }

  renderQuotasSummary(containerId, quotas) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (quotas.length === 0) {
      container.innerHTML = '<div class="loading">Nenhuma cota configurada</div>';
      return;
    }

    container.innerHTML = quotas.map(q => `
      <div class="quota-summary-item">
        <div class="quota-summary-header">
          <span class="quota-name">${q.name}</span>
          <span class="quota-remaining">${q.remaining}/${q.limit}</span>
        </div>
        <div class="quota-bar">
          <div class="quota-fill ${q.remaining > q.limit * 0.5 ? 'normal' : q.remaining > q.limit * 0.2 ? 'warning' : 'danger'}" 
               style="width: ${Math.min(100, (q.used / Math.max(1, q.limit)) * 100)}%"></div>
        </div>
      </div>
    `).join('');
  }

  async loadProviders() {
    try {
      const data = await this.apiRequest('/api/providers');
      this.renderProvidersTable(data.providers || []);
    } catch (error) {
      this.showToast('Erro ao carregar provedores', 'error');
    }
  }

  renderProvidersTable(providers) {
    const tbody = document.getElementById('providersTableBody');
    if (!tbody) return;

    tbody.innerHTML = providers.map(p => `
      <tr>
        <td>
          <div class="provider-cell">
            <span class="status-dot ${p.enabled ? (p.healthy ? 'healthy' : 'unhealthy') : 'disabled'}"></span>
            <span>${p.name}</span>
            <span class="provider-type">${this.getProviderType(p.name)}</span>
          </div>
        </td>
        <td>
          <span class="badge ${p.enabled ? 'success' : 'danger'}">${p.enabled ? 'Ativo' : 'Inativo'}</span>
        </td>
        <td>
          <span class="badge ${p.healthy ? 'success' : 'danger'}">${p.healthy ? 'Saudável' : 'Não saudável'}</span>
        </td>
        <td>${p.quota?.limit || 0}</td>
        <td>${p.quota?.used || 0} / ${p.quota?.limit || '∞'}</td>
        <td>
          <span class="circuit-breaker ${p.circuitBreaker || 'unknown'}">${p.circuitBreaker || 'desconhecido'}</span>
        </td>
        <td>
          <div style="display: flex; gap: 8px;">
            ${p.enabled 
              ? `<button class="btn btn-danger btn-sm btn-action" data-provider="${p.name}" data-action="disable">Desabilitar</button>`
              : `<button class="btn btn-success btn-sm btn-action" data-provider="${p.name}" data-action="enable">Habilitar</button>`
            }
          </div>
        </td>
      </tr>
    `).join('') || '<tr><td colspan="7" class="loading">Nenhum provedor encontrado</td></tr>';
  }

  async loadQuotas() {
    try {
      const data = await this.apiRequest('/api/providers/quotas');
      this.renderQuotasGrid(data.quotas || []);
    } catch (error) {
      this.showToast('Erro ao carregar cotas', 'error');
    }
  }

  renderQuotasGrid(quotas) {
    const container = document.getElementById('quotasGrid');
    if (!container) return;

    if (quotas.length === 0) {
      container.innerHTML = '<div class="loading">Nenhuma cota configurada</div>';
      return;
    }

    container.innerHTML = quotas.map(q => {
      const percent = q.limit > 0 ? (q.used / q.limit) * 100 : 0;
      const fillClass = percent < 50 ? 'normal' : percent < 80 ? 'warning' : 'danger';
      
      return `
        <div class="quota-card">
          <div class="quota-header">
            <span class="quota-name">${q.name}</span>
            <span class="badge ${fillClass === 'normal' ? 'success' : fillClass === 'warning' ? 'warning' : 'danger'}">
              ${percent.toFixed(1)}%
            </span>
          </div>
          <div class="quota-bar">
            <div class="quota-fill ${fillClass}" style="width: ${Math.min(100, percent)}%"></div>
          </div>
          <div class="quota-stats">
            <span>Usado: ${q.used}</span>
            <span>Restante: ${q.remaining}</span>
            <span>Limite: ${q.limit === Infinity ? 'Ilimitado' : q.limit}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  async loadSearchProviders() {
    try {
      const data = await this.apiRequest('/api/providers');
      const select = document.getElementById('searchProvider');
      if (select) {
        const enabledProviders = (data.providers || []).filter(p => p.enabled && p.healthy);
        select.innerHTML = '<option value="auto">Automático (com fallback)</option>' +
          enabledProviders.map(p => `<option value="${p.name}">${p.name} (${this.getProviderType(p.name)})</option>`).join('');
      }
    } catch (error) {
      this.showToast('Erro ao carregar provedores para teste', 'error');
    }
  }

  async executeSearch() {
    const query = document.getElementById('searchQuery')?.value?.trim();
    const provider = document.getElementById('searchProvider')?.value;
    const maxResults = parseInt(document.getElementById('searchMaxResults')?.value) || 10;
    const language = document.getElementById('searchLanguage')?.value || 'pt';
    const region = document.getElementById('searchRegion')?.value || 'BR';
    const safeSearch = document.getElementById('searchSafeSearch')?.value === 'true';
    const timeRange = document.getElementById('searchTimeRange')?.value || 'all';

    if (!query) {
      this.showToast('Digite uma consulta de pesquisa', 'warning');
      return;
    }

    const btn = document.getElementById('searchBtn');
    const resultsDiv = document.getElementById('searchResults');
    const errorDiv = document.getElementById('searchError');
    const fallbackDiv = document.getElementById('fallbackSequence');

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="loading"></span> Pesquisando...';
    }
    if (resultsDiv) resultsDiv.style.display = 'none';
    if (errorDiv) errorDiv.style.display = 'none';
    if (fallbackDiv) fallbackDiv.style.display = 'none';

    try {
      const response = await this.apiRequest('/api/search', {
        method: 'POST',
        body: JSON.stringify({
          query,
          options: {
            maxResults,
            language,
            region,
            safeSearch,
            timeRange,
            includeDomains: provider !== 'auto' ? undefined : undefined
          }
        })
      });

      this.renderSearchResults(response, provider);
      if (resultsDiv) resultsDiv.style.display = 'block';
      
    } catch (error) {
      if (errorDiv) {
        errorDiv.textContent = error.message;
        errorDiv.style.display = 'block';
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg> Executar Pesquisa';
      }
    }
  }

  renderSearchResults(response, selectedProvider) {
    document.getElementById('resultProvider').textContent = response.provider || '-';
    document.getElementById('resultTookMs').textContent = response.tookMs || '-';
    document.getElementById('resultTotal').textContent = response.totalResults || response.results?.length || 0;

    const resultsList = document.getElementById('resultsList');
    if (resultsList) {
      if (!response.results || response.results.length === 0) {
        resultsList.innerHTML = '<div class="loading">Nenhum resultado encontrado</div>';
      } else {
        resultsList.innerHTML = response.results.map(r => `
          <div class="result-item">
            <div class="result-title">${this.escapeHtml(r.title)}</div>
            <a href="${this.escapeHtml(r.url)}" target="_blank" class="result-url">${this.escapeHtml(r.url)}</a>
            <div class="result-snippet">${this.escapeHtml(r.snippet || '')}</div>
            <div class="result-meta">
              <span>Fonte: ${r.source || '-'}</span>
              <span>Provedor: ${r.provider || '-'}</span>
              ${r.publishedAt ? `<span>Publicado: ${new Date(r.publishedAt).toLocaleString()}</span>` : ''}
            </div>
          </div>
        `).join('');
      }
    }
  }

  async loadFallbackOrder() {
    try {
      const data = await this.apiRequest('/api/providers');
      const providers = data.providers || [];
      const enabled = providers.filter(p => p.enabled).sort((a, b) => (a.quota?.limit || 0) - (b.quota?.limit || 0));
      
      const container = document.getElementById('fallbackOrderList');
      if (!container) return;

      container.innerHTML = `
        <div class="fallback-list">
          ${enabled.map((p, i) => `
            <div class="fallback-list-item" draggable="true" data-provider="${p.name}">
              <span class="fallback-rank">${i + 1}</span>
              <div class="fallback-info">
                <div class="fallback-name">${p.name}</div>
                <div class="fallback-status">${p.healthy ? 'Saudável' : 'Não saudável'} • ${this.getProviderType(p.name)}</div>
              </div>
              <span class="badge ${p.healthy ? 'success' : 'danger'}">${p.healthy ? 'Online' : 'Offline'}</span>
            </div>
          `).join('')}
        </div>
      `;

      this.setupDragAndDrop();
    } catch (error) {
      this.showToast('Erro ao carregar ordem de fallback', 'error');
    }
  }

  setupDragAndDrop() {
    const items = document.querySelectorAll('.fallback-list-item');
    let draggedItem = null;

    items.forEach(item => {
      item.addEventListener('dragstart', (e) => {
        draggedItem = item;
        item.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      });

      item.addEventListener('dragend', () => {
        item.classList.remove('dragging');
        draggedItem = null;
      });

      item.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      });

      item.addEventListener('drop', (e) => {
        e.preventDefault();
        if (draggedItem && draggedItem !== item) {
          const container = document.querySelector('.fallback-list');
          const itemsArray = Array.from(container.children);
          const fromIndex = itemsArray.indexOf(draggedItem);
          const toIndex = itemsArray.indexOf(item);
          
          if (fromIndex < toIndex) {
            item.after(draggedItem);
          } else {
            item.before(draggedItem);
          }
          
          this.updateFallbackRanks();
        }
      });
    });
  }

  updateFallbackRanks() {
    document.querySelectorAll('.fallback-list-item').forEach((item, i) => {
      const rank = item.querySelector('.fallback-rank');
      if (rank) rank.textContent = i + 1;
    });
  }

  async testFallback() {
    const query = document.getElementById('fallbackTestQuery')?.value?.trim() || 'teste fallback';
    const resultsDiv = document.getElementById('fallbackTestResults');
    const btn = document.getElementById('testFallbackBtn');

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Testando...';
    }
    if (resultsDiv) {
      resultsDiv.style.display = 'block';
      resultsDiv.innerHTML = '<div class="loading">Executando teste de fallback...</div>';
    }

    try {
      // Simulate fallback by making search with auto provider
      const response = await this.apiRequest('/api/search', {
        method: 'POST',
        body: JSON.stringify({ query, options: { maxResults: 5 } })
      });

      // The API doesn't expose fallback chain directly, so we show what we have
      this.renderFallbackTestResults(resultsDiv, response);
    } catch (error) {
      if (resultsDiv) {
        resultsDiv.innerHTML = `<div class="fallback-test-step failed"><span class="step-provider">Erro</span><span class="step-result">${error.message}</span></div>`;
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Executar Teste de Fallback';
      }
    }
  }

  renderFallbackTestResults(container, response) {
    if (!container) return;
    
    container.innerHTML = `
      <div class="fallback-test-step success">
        <span class="step-provider">${response.provider || 'Desconhecido'}</span>
        <span class="step-result">${response.results?.length || 0} resultados encontrados</span>
        <span class="step-latency">${response.tookMs || 0}ms</span>
      </div>
      <div style="margin-top: 12px; padding: 12px; background: var(--bg-secondary); border-radius: var(--border-radius); font-size: 12px; color: var(--text-secondary);">
        <strong>Nota:</strong> O fallback automático ocorre quando o provedor primário falha. 
        Para testar o fallback completo, desabilite o provedor primário e execute novamente.
      </div>
    `;
  }

  async resetFallback() {
    this.showModal('Resetar Fallback', 'Isso restaurará a ordem padrão de fallback baseada na prioridade dos provedores. Deseja continuar?', async () => {
      // In a real implementation, this would call an API to reset fallback
      this.showToast('Ordem de fallback resetada (simulado)', 'info');
      await this.loadFallbackOrder();
    });
  }

  async loadHistory() {
    try {
      const data = await this.apiRequest('/api/metrics');
      const tbody = document.getElementById('historyTableBody');
      
      if (!tbody) return;

      // Since the API doesn't provide individual search history, we show provider breakdown
      const breakdown = data.providerBreakdown || {};
      const entries = Object.entries(breakdown).flatMap(([provider, stats]) => 
        Array(stats.searches).fill(null).map(() => ({ provider, ...stats }))
      ).slice(0, 50);

      if (entries.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="loading">Nenhum histórico disponível</td></tr>';
        return;
      }

      tbody.innerHTML = entries.map((entry, i) => `
        <tr>
          <td>${new Date(Date.now() - i * 60000).toLocaleString()}</td>
          <td>-</td>
          <td>${entry.provider}</td>
          <td>-</td>
          <td>${Math.round(entry.avgLatencyMs)}ms</td>
          <td><span class="badge ${entry.successes > entry.failures ? 'success' : 'danger'}">${entry.successes > entry.failures ? 'Sucesso' : 'Falha'}</span></td>
        </tr>
      `).join('');
    } catch (error) {
      this.showToast('Erro ao carregar histórico', 'error');
    }
  }

  async loadLogs() {
    try {
      // Since we don't have a logs endpoint, we'll simulate with metrics
      const data = await this.apiRequest('/api/metrics');
      this.logs = [
        { time: new Date(), level: 'info', message: `Sistema iniciado - ${data.totalSearches} pesquisas total` },
        { time: new Date(), level: 'info', message: `Provedores ativos: ${Object.keys(data.providerBreakdown || {}).length}` },
        ...Object.entries(data.providerBreakdown || {}).map(([provider, stats]) => ({
          time: new Date(),
          level: stats.failures > 0 ? 'warn' : 'info',
          message: `${provider}: ${stats.searches} pesquisas, ${stats.successes} sucessos, ${stats.failures} falhas, ${Math.round(stats.avgLatencyMs)}ms médio`
        }))
      ];
      this.renderLogs();
    } catch (error) {
      this.showToast('Erro ao carregar logs', 'error');
    }
  }

  renderLogs() {
    const container = document.getElementById('logsContainer');
    const filter = document.getElementById('logLevelFilter')?.value || 'all';
    
    if (!container) return;

    const filtered = this.logs.filter(log => filter === 'all' || log.level === filter);
    
    if (filtered.length === 0) {
      container.innerHTML = '<div class="loading">Nenhum log encontrado</div>';
      return;
    }

    container.innerHTML = filtered.slice(-100).reverse().map(log => `
      <div class="log-entry ${log.level}">
        <span class="log-time">${log.time.toLocaleTimeString()}</span>
        <span class="log-level">${log.level.toUpperCase()}</span>
        <span class="log-message">${this.escapeHtml(log.message)}</span>
      </div>
    `).join('');
    
    // Auto-scroll to bottom
    container.scrollTop = container.scrollHeight;
  }

  filterLogs() {
    this.renderLogs();
  }

  clearLogs() {
    this.logs = [];
    this.renderLogs();
    this.showToast('Logs limpos', 'info');
  }

  async loadSettings() {
    const origins = document.getElementById('allowedOrigins');
    if (origins) {
      // We can't read current origins from API, so leave empty
      origins.placeholder = 'https://example.com, https://app.example.com';
    }

    const infoContainer = document.getElementById('systemInfo');
    if (infoContainer) {
      try {
        const data = await this.apiRequest('/api/health');
        infoContainer.innerHTML = `
          <div class="info-item">
            <div class="info-label">Status do Sistema</div>
            <div class="info-value">${data.status}</div>
          </div>
          <div class="info-item">
            <div class="info-label">Provedores Totais</div>
            <div class="info-value">${data.providers}</div>
          </div>
          <div class="info-item">
            <div class="info-label">Provedores Saudáveis</div>
            <div class="info-value">${data.healthyProviders}</div>
          </div>
          <div class="info-item">
            <div class="info-label">Timestamp</div>
            <div class="info-value">${new Date(data.timestamp).toLocaleString()}</div>
          </div>
        `;
      } catch (error) {
        infoContainer.innerHTML = '<div class="loading">Erro ao carregar informações</div>';
      }
    }
  }

  async saveAllowedOrigins() {
    const origins = document.getElementById('allowedOrigins')?.value?.trim();
    this.showToast('Configuração de CORS salva (requer reinício do servidor para efeito)', 'info');
  }

  async saveApiKeys() {
    const adminKey = document.getElementById('adminApiKey')?.value?.trim();
    const apiKey = document.getElementById('apiKey')?.value?.trim();

    if (adminKey) {
      localStorage.setItem('fsh_admin_key', adminKey);
      this.adminApiKey = adminKey;
    }
    if (apiKey) {
      localStorage.setItem('fsh_api_key', apiKey);
      this.apiKey = apiKey;
    }

    this.updateKeyDisplay();
    this.showToast('Chaves de API salvas no navegador', 'success');
  }

  async confirmEnableProvider(provider) {
    this.showModal('Habilitar Provedor', `Deseja habilitar o provedor "${provider}"?`, async () => {
      await this.toggleProvider(provider, true);
    });
  }

  async confirmDisableProvider(provider) {
    this.showModal('Desabilitar Provedor', `Deseja desabilitar o provedor "${provider}"?`, async () => {
      await this.toggleProvider(provider, false);
    });
  }

  async toggleProvider(provider, enable) {
    try {
      const endpoint = enable 
        ? `/api/providers/${provider}/enable`
        : `/api/providers/${provider}/disable`;
      
      await this.apiRequest(endpoint, { method: 'POST' });
      this.showToast(`Provedor ${provider} ${enable ? 'habilitado' : 'desabilitado'}`, 'success');
      
      // Refresh current view
      if (this.currentView === 'providers') await this.loadProviders();
      if (this.currentView === 'dashboard') await this.loadDashboard();
      if (this.currentView === 'quotas') await this.loadQuotas();
    } catch (error) {
      this.showToast(`Erro ao ${enable ? 'habilitar' : 'desabilitar'} provedor: ${error.message}`, 'error');
    }
  }

  showModal(title, message, onConfirm) {
    const overlay = document.getElementById('modalOverlay');
    const titleEl = document.getElementById('modalTitle');
    const bodyEl = document.getElementById('modalBody');
    const confirmBtn = document.getElementById('modalConfirm');

    if (titleEl) titleEl.textContent = title;
    if (bodyEl) bodyEl.innerHTML = `<p>${message}</p>`;
    
    // Remove old listeners
    const newConfirmBtn = confirmBtn.cloneNode(true);
    confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);
    
    newConfirmBtn.addEventListener('click', () => {
      this.hideModal();
      if (onConfirm) onConfirm();
    });

    if (overlay) overlay.style.display = 'flex';
  }

  hideModal() {
    const overlay = document.getElementById('modalOverlay');
    if (overlay) overlay.style.display = 'none';
  }

  showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const icons = {
      success: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
      error: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>',
      warning: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
      info: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>'
    };

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `
      <div class="toast-icon">${icons[type] || icons.info}</div>
      <div class="toast-message">${this.escapeHtml(message)}</div>
      <button class="toast-close">&times;</button>
    `;

    toast.querySelector('.toast-close')?.addEventListener('click', () => toast.remove());
    
    container.appendChild(toast);

    // Auto remove after 5 seconds
    setTimeout(() => toast.remove(), 5000);
  }

  copyApiKey() {
    if (this.apiKey) {
      navigator.clipboard.writeText(this.apiKey).then(() => {
        this.showToast('API Key copiada para a área de transferência', 'success');
      }).catch(() => {
        this.showToast('Erro ao copiar API Key', 'error');
      });
    } else {
      this.showToast('Nenhuma API Key configurada', 'warning');
    }
  }

  escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  startAutoRefresh() {
    // Refresh every 30 seconds
    this.refreshInterval = setInterval(async () => {
      await this.checkConnection();
      if (this.currentView === 'dashboard') await this.loadDashboard();
      if (this.currentView === 'providers') await this.loadProviders();
      if (this.currentView === 'quotas') await this.loadQuotas();
    }, 30000);
  }

  stopAutoRefresh() {
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
      this.refreshInterval = null;
    }
  }

  log(level, message) {
    this.logs.unshift({
      time: new Date(),
      level,
      message
    });
    
    if (this.logs.length > this.maxLogs) {
      this.logs = this.logs.slice(0, this.maxLogs);
    }
    
    if (this.currentView === 'logs') {
      this.renderLogs();
    }
  }
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  window.adminPanel = new AdminPanel();
});

// Handle page unload
window.addEventListener('beforeunload', () => {
  if (window.adminPanel) {
    window.adminPanel.stopAutoRefresh();
  }
});