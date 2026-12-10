const id = name => document.getElementById(name);
const value = name => id(name).value.trim();
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const date = value => value ? new Date(value).toLocaleString('pt-BR') : '—';
const list = (value, separator = ',') => value.split(separator).map(item => item.trim()).filter(Boolean);
const label = {
  available: 'Disponível', disabled: 'Desabilitado', unconfigured: 'Não configurado', untested: 'Não testado',
  temporary_error: 'Temporariamente indisponível', quota_exhausted: 'Cota esgotada', circuit_open: 'Circuit breaker aberto',
  auth_error: 'Erro de autenticação', operational_error: 'Erro operacional', cost_blocked: 'Custo zero não confirmado',
  search: 'Pesquisa web', scraping: 'Scraping', crawling: 'Crawling', discovery: 'Descoberta',
  required: 'Chave obrigatória', optional: 'Chave opcional', none: 'Sem chave',
  limited: 'Limitada', unknown: 'Desconhecida', unlimited: 'Sem cota de créditos do Hub', exhausted: 'Esgotada',
  success: 'Sucesso', empty: 'Sem resultados', error: 'Erro', skipped: 'Ignorado', running: 'Em execução',
  partial: 'Parcial', interrupted: 'Interrompida', manual: 'Manual', scheduled: 'Agendada',
  closed: 'Fechado', open: 'Aberto', half_open: 'Em recuperação', web: 'Web',
};
const text = (element, content) => { id(element).textContent = content; };
const html = (element, content) => { id(element).innerHTML = content; };
const show = (element, visible) => { id(element).style.display = visible ? '' : 'none'; };
const tag = state => '<span class="badge ' + (['available', 'success'].includes(state) ? 'success' :
  ['error', 'auth_error', 'operational_error'].includes(state) ? 'danger' : 'warning') + '">' + esc(label[state] ?? state) + '</span>';
const action = (title, attrs = '') => '<button type="button" class="btn btn-secondary btn-sm" ' + attrs + '>' + esc(title) + '</button>';
const external = (url, title) => {
  try {
    if (['https:', 'http:'].includes(new URL(url).protocol)) {
      return '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(title) + '</a>';
    }
  } catch { /* Display unlinked text. */ }
  return esc(title);
};

class AdminPanel {
  adminKey = sessionStorage.getItem('fsh_admin_key') || localStorage.getItem('fsh_admin_key') || '';
  consumerKey = '';
  view = '';
  providers = [];
  projects = [];
  fallbackOrder = [];
  fallbackChanged = false;
  filters = { history: { page: 1 }, logs: { page: 1 }, sources: { page: 1 }, runs: { page: 1 } };

  async init() {
    this.bind();
    try {
      if (this.adminKey) await this.loadSettings();
    } catch { this.adminKey = ''; }
    if (!this.adminKey && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
      try {
        const session = await this.api('/admin/session', { method: 'POST', headers: { 'X-Hub-Local': '1' } });
        this.remember(session.adminApiKey);
        await this.loadSettings();
      } catch { /* The settings view accepts an existing administrative key. */ }
    }
    await this.navigate(this.adminKey ? location.hash.slice(1) || 'dashboard' : 'settings');
    this.refresh = setInterval(() => {
      if (['dashboard', 'providers', 'quotas', 'history', 'logs', 'sources', 'runs'].includes(this.view) && !this.dialogAction) {
        void this.load().catch(error => this.report(error));
      }
    }, 12000);
  }

  remember(key) {
    this.adminKey = key;
    sessionStorage.setItem('fsh_admin_key', key);
    localStorage.removeItem('fsh_admin_key');
    localStorage.removeItem('fsh_api_key');
  }

  async api(path, { method = 'GET', body, headers = {} } = {}) {
    const response = await fetch('/api' + path, {
      method,
      headers: { ...(this.adminKey ? { Authorization: 'Bearer ' + this.adminKey } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) {
      const detail = data.issues?.map(row => row.path.join('.') + ' ' + row.message).join(' · ');
      throw Object.assign(new Error(detail || data.message || 'HTTP ' + response.status), { data });
    }
    return data;
  }

  bind() {
    document.querySelectorAll('.nav-item').forEach(link => link.addEventListener('click', event => {
      event.preventDefault();
      void this.navigate(link.dataset.view);
    }));
    window.addEventListener('hashchange', () => {
      const view = location.hash.slice(1);
      if (view !== this.view) void this.navigate(view);
    });
    id('sidebarToggle').onclick = () => id('sidebar').classList.toggle('open');
    id('copyKeyBtn').onclick = () => this.handle(async () => {
      if (!this.consumerKey) throw new Error('Entre com a chave administrativa');
      await navigator.clipboard.writeText(this.consumerKey);
      this.toast('Chave de consumo copiada');
    });
    for (const [button, field] of [['toggleAdminKey', 'adminApiKey'], ['toggleApiKey', 'apiKey']]) {
      id(button).onclick = () => {
        id(field).type = id(field).type === 'password' ? 'text' : 'password';
        text(button, id(field).type === 'password' ? 'Mostrar' : 'Ocultar');
      };
    }
    id('saveApiKeysBtn').onclick = () => this.handle(() => this.saveKeys());
    id('saveOriginsBtn').onclick = () => this.handle(async () => {
      await this.api('/admin/origins', { method: 'PUT', body: { origins: list(value('allowedOrigins')) } });
      this.toast('Origens salvas');
    });
    id('providersTableBody').onclick = event => {
      const button = event.target.closest('button[data-provider]');
      if (button) void this.handle(() => this.manageProvider(button.dataset.provider, button.dataset.action));
    };
    id('searchForm').onsubmit = event => {
      event.preventDefault();
      void this.executeSearch();
    };
    id('searchProvider').onchange = () => this.sourceField();
    id('resetFallbackBtn').onclick = () => this.handle(async () => {
      await this.api('/admin/fallback/reset', { method: 'POST' });
      this.fallbackChanged = false;
      await this.loadFallback();
      this.toast('Fallback restaurado');
    });
    id('testFallbackBtn').onclick = () => this.executeSearch(true);
    id('modalClose').onclick = id('modalCancel').onclick = () => this.closeDialog();
    id('modalConfirm').onclick = () => this.handle(async () => {
      if (!this.dialogAction || !id('modalBody').querySelector('form').reportValidity()) return;
      await this.dialogAction();
      this.closeDialog();
      await this.load();
    });
    id('discoveryForm').onsubmit = event => { event.preventDefault(); void this.handle(() => this.saveProject()); };
    id('discoveryProjects').onclick = event => {
      const button = event.target.closest('button[data-project]');
      if (!button) return;
      if (button.dataset.action === 'edit') this.editProject(button.dataset.project);
      else void this.handle(async () => {
        button.disabled = true;
        try {
          const run = await this.api('/discovery/projects/' + button.dataset.project + '/run', { method: 'POST' });
          this.toast(label[run.status] + ' · ' + run.added + ' novas fontes');
          await this.navigate('runs');
        } finally { button.disabled = false; }
      });
    };
    for (const route of Object.keys(this.filters)) this.bindFilters(route);
  }

  async navigate(view) {
    const active = document.querySelector('.nav-item[data-view="' + CSS.escape(view) + '"]');
    if (!active) return this.navigate('dashboard');
    this.view = view;
    if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
    document.querySelectorAll('.view, .nav-item').forEach(element => element.classList.toggle('active', element.dataset.view === view));
    id('sidebar').classList.remove('open');
    text('pageTitle', active.textContent.trim());
    id('pageError').hidden = true;
    await this.handle(() => this.load());
  }

  async load() {
    if (this.view === 'settings') {
      if (this.adminKey) await this.loadSettings();
      await this.loadHealth();
      return;
    }
    if (!this.adminKey) throw new Error('Abra Configurações e entre com a chave administrativa');
    if (this.view === 'dashboard') return this.dashboard();
    if (this.view === 'discovery') return this.loadProjects();
    if (this.filters[this.view]) return this.loadPage(this.view);
    if (this.view === 'fallback') return this.loadFallback();
    this.providers = (await this.api('/providers')).providers;
    if (this.view === 'providers') this.renderProviders();
    if (this.view === 'quotas') this.renderQuotas('quotasGrid', this.providers);
    if (this.view === 'search-tester') this.renderSearchProviders();
  }

  async loadHealth() {
    try { this.connection(await this.api('/health')); }
    catch { this.connection({ status: 'unhealthy' }); }
  }

  connection({ status }) {
    id('statusIndicator').className = 'status-indicator ' + status;
    text('statusText', { healthy: 'Operacional', degraded: 'Degradado', unhealthy: 'Indisponível' }[status]);
  }

  async dashboard() {
    const { providers, health, metrics } = await this.api('/admin/dashboard');
    this.connection(health);
    text('metricTotalSearches', metrics.totalSearches);
    text('metricSuccessRate', metrics.totalSearches ? (100 * metrics.successfulSearches / metrics.totalSearches).toFixed(1) + '%' : '—');
    text('metricAvgLatency', metrics.totalSearches ? Math.round(metrics.averageLatencyMs) + ' ms' : '—');
    text('metricFallbacks', metrics.fallbacks);
    text('dashboardTotals', providers.length + ' provedores · ' + metrics.providerAttempts + ' tentativas · ' +
      metrics.cachedSearches + ' respostas em cache · ' + metrics.emptySearches + ' pesquisas sem resultados');
    const rows = group => group.map(row => '<div class="provider-item"><strong>' + esc(row.name) +
      '</strong><small>' + esc(label[row.category]) + '</small>' + tag(row.status) + '</div>').join('') || '<p class="help-text">Nenhum provedor neste grupo.</p>';
    const available = providers.filter(row => row.status === 'available');
    const remaining = providers.filter(row => row.status !== 'available');
    text('availableProvidersCount', available.length);
    text('unavailableProvidersCount', remaining.length);
    html('availableProvidersList', rows(available));
    html('unavailableProvidersList', rows(remaining));
    this.renderQuotas('quotasSummary', providers.filter(row => row.quota.state === 'limited' || row.quota.state === 'exhausted'));
    const errors = providers.filter(row => row.observation?.lastError).sort((a, b) =>
      b.observation.timestamp.localeCompare(a.observation.timestamp)).slice(0, 5);
    html('recentErrorsList', errors.map(row => '<p><strong>' + esc(row.name) + '</strong> ' + esc(row.observation.lastError) + '</p>').join('') ||
      '<p class="help-text">Sem erros registrados.</p>');
  }

  quotaLine(quota) {
    const amount = period => period?.limit == null ? String(period?.used ?? 0) : period.used + ' / ' + period.limit;
    return label[quota.state] + ' · Dia ' + amount(quota.daily) + ' · Mês ' + amount(quota.monthly);
  }

  renderProviders() {
    html('providersTableBody', this.providers.map(row => {
      const attrs = ' data-provider="' + esc(row.name) + '"';
      const status = row.observation;
      return '<tr><td><strong>' + esc(row.name) + '</strong><br>' + external(row.documentation, 'Documentação oficial') +
        '</td><td>' + tag(row.status) + '<br><small>' + esc(label[row.circuitBreaker] ?? '') +
        '</small></td><td>' + esc(label[row.category]) + '<br><small>' + esc(label[row.authentication]) +
        (row.hasCredential ? ' · salva' : '') + '</small></td><td>' + row.priority + '</td><td>' +
        esc(this.quotaLine(row.quota)) + '</td><td><small>Sucesso: ' + date(status?.lastSuccess) + '</small>' +
        (status?.lastError ? '<br><small>' + esc(status.lastError) + '</small>' : '') +
        '</td><td><div class="hub-actions">' + action('Configurar', attrs + ' data-action="edit"') +
        action(row.enabled ? 'Desabilitar' : 'Habilitar', attrs + ' data-action="' + (row.enabled ? 'disable' : 'enable') + '"') +
        action('Testar conexão', attrs + ' data-action="test"' + (row.eligible ? '' : ' disabled')) +
        action('Pesquisar', attrs + ' data-action="search"' + (row.eligible ? '' : ' disabled')) + '</div></td></tr>';
    }).join(''));
  }

  renderQuotas(target, providers) {
    html(target, providers.map(row => '<article class="quota-card"><strong>' + esc(row.name) + '</strong> ' + tag(row.status) +
      '<p>' + esc(this.quotaLine(row.quota)) + '</p>' +
      (row.quota.account ? '<p>Conta: ' + row.quota.account.remaining + (row.quota.account.limit == null ? '' : ' de ' + row.quota.account.limit) + ' créditos · consulta ' +
        date(row.quota.account.checkedAt) + (row.quota.account.resetAt ? ' · renovação ' + date(row.quota.account.resetAt) : '') + '</p>' : '') +
      [row.quota.daily, row.quota.monthly].map(period => period?.limit == null ? '' :
        '<small>Renovação local ' + date(period.resetAt) + ' · ' +
        Math.round(100 * period.used / period.limit) + '%</small><br>').join('') +
      (target === 'quotasGrid' && row.canReadAccount
        ? action('Consultar saldo', 'data-account="' + row.name + '"') : '') + '</article>').join('') ||
      '<p class="help-text">Sem limites de créditos em uso.</p>');
    if (target === 'quotasGrid') id(target).onclick = event => {
      const button = event.target.closest('[data-account]');
      if (button) void this.handle(async () => {
        await this.api('/providers/' + button.dataset.account + '/account', { method: 'POST' });
        await this.load();
      });
    };
  }

  async manageProvider(name, route) {
    const row = this.providers.find(provider => provider.name === name);
    if (!row) return;
    const path = '/providers/' + name;
    if (route === 'enable' || route === 'disable') {
      await this.api(path + '/' + route, { method: 'POST' });
      await this.load();
    } else if (route === 'edit') {
      text('modalTitle', 'Configurar ' + name);
      text('modalConfirm', 'Salvar');
      html('modalBody', '<form class="hub-form">' + (row.authentication !== 'none' ?
        '<div class="form-group"><label for="editCredential">Nova credencial</label><input id="editCredential" autocomplete="off" type="password" placeholder="' +
        (row.hasCredential ? 'Credencial salva' : 'Sem credencial') + '"><label><input type="checkbox" id="clearCredential"> Remover credencial</label></div>' : '') +
        (name === 'apify' ? '<div class="form-group"><label for="editActor">Actor ID</label><input id="editActor" value="' +
        esc(row.actorId) + '"></div>' : '') +
        '<div class="form-group"><label for="editPriority">Prioridade</label><input type="number" id="editPriority" min="0" max="10000" value="' +
        row.priority + '" required></div><div class="form-row">' +
        ['daily', 'monthly'].map((period, index) => '<div class="form-group"><label for="' + period + '">' +
          (index ? 'Limite mensal' : 'Limite diário') + '</label><input id="' + period + '" type="number" min="1" max="1000000000" value="' +
          (row.quota[period]?.limit ?? '') + '"></div>').join('') + '</div>' +
        (row.authentication === 'none' ? '' : '<label><input type="checkbox" id="confirmFree"' + (row.freeOnly ? ' checked' : '') +
          '> A conta bloqueia cobrança e recarga automática</label>') + '</form>');
      this.dialogAction = async () => {
        const key = id('editCredential');
        const body = { priority: Number(value('editPriority')), dailyQuota: Number(value('daily')), monthlyQuota: Number(value('monthly')) };
        if (key && (key.value || id('clearCredential').checked)) body.apiKey = id('clearCredential').checked ? '' : key.value.trim();
        if (id('editActor')) body.actorId = value('editActor');
        if (id('confirmFree')) body.freeOnly = id('confirmFree').checked;
        await this.api(path, { method: 'PATCH', body });
        this.toast('Provedor atualizado');
      };
      show('modalOverlay', true);
      id('modalOverlay').style.display = 'flex';
      id('editCredential')?.focus();
    } else {
      await this.navigate('search-tester');
      id('searchProvider').value = name;
      this.sourceField();
      if (route === 'test' && row.category !== 'discovery') {
        id('searchQuery').value = 'Node.js documentation';
        await this.executeSearch(false, path + '/test');
      } else if (row.category === 'discovery') {
        id('searchSource').focus();
      } else id('searchQuery').focus();
    }
  }

  closeDialog() {
    this.dialogAction = undefined;
    show('modalOverlay', false);
    html('modalBody', '');
  }

  renderSearchProviders() {
    const current = id('searchProvider').value;
    html('searchProvider', '<option value="auto">Automático (com fallback)</option>' + this.providers.map(row =>
      '<option value="' + esc(row.name) + '"' + (!row.eligible || ['quota_exhausted', 'circuit_open'].includes(row.status) ? ' disabled' : '') + '>' +
      esc(row.name + ' · ' + label[row.status]) + '</option>').join(''));
    if ([...id('searchProvider').options].some(option => option.value === current && !option.disabled)) id('searchProvider').value = current;
    this.sourceField();
  }

  sourceField() {
    const discovery = this.providers.find(row => row.name === value('searchProvider'))?.category === 'discovery';
    id('sourceField').hidden = !discovery;
    id('searchSource').required = Boolean(discovery);
    id('searchQuery').required = !discovery;
  }

  trace(run) {
    if (!run) return '';
    if (run.fromCache) return '<p>Resposta do cache.</p>';
    return '<ol class="hub-trace">' + run.attempts.map(attempt => '<li>' + esc(attempt.provider) + ' ' + tag(attempt.status) +
      (attempt.latencyMs == null ? '' : ' ' + attempt.latencyMs + ' ms') + (attempt.reason ? ' · ' + esc(attempt.reason) : '') + '</li>').join('') + '</ol>';
  }

  async executeSearch(fallback = false, endpoint = '/search') {
    const button = id(fallback ? 'testFallbackBtn' : 'searchBtn');
    if (button.disabled) return;
    button.disabled = true;
    if (!fallback) { show('searchError', false); show('searchResults', false); }
    const options = fallback ? { bypassCache: true, maxResults: 5 } : {
      provider: value('searchProvider') === 'auto' ? undefined : value('searchProvider'),
      sourceUrls: id('sourceField').hidden ? undefined : [value('searchSource')],
      language: value('searchLanguage') || undefined, region: value('searchRegion') || undefined,
      safeSearch: value('searchSafeSearch') === 'true', timeRange: value('searchTimeRange'),
      maxResults: Number(value('searchMaxResults')),
    };
    try {
      const response = await this.api(endpoint, { method: 'POST', body: { query: value(fallback ? 'fallbackTestQuery' : 'searchQuery'), options } });
      if (fallback) {
        show('fallbackTestResults', true);
        html('fallbackTestResults', '<p>' + esc(response.provider) + ' · ' + response.results.length + ' resultados</p>' + this.trace(response.execution));
        return;
      }
      show('searchResults', true);
      show('fallbackSequence', true);
      text('resultProvider', response.provider + (response.fromCache ? ' · cache' : ''));
      text('resultTookMs', response.tookMs);
      text('resultTotal', (response.execution?.beforeDeduplication ?? response.results.length) + ' recebidos → ' + response.results.length + ' após deduplicação');
      text('resultFallbacks', response.execution?.fallbacks ?? 0);
      html('fallbackSteps', this.trace(response.execution));
      html('resultsList', response.results.map(result => '<article class="result-item"><h4>' + external(result.url, result.title) +
        '</h4><small>' + esc(result.url) + '</small><p>' + esc(result.snippet) + '</p><small>' +
        esc(result.source + ' · ' + result.provider) + '</small></article>').join('') || '<p>Nenhum resultado para esta consulta.</p>');
    } catch (error) {
      const target = fallback ? 'fallbackTestResults' : 'searchError';
      show(target, true);
      html(target, '<p>' + esc(error.message) + '</p>' + this.trace(error.data?.execution));
    } finally { button.disabled = false; }
  }

  async loadFallback() {
    const [{ order }, { providers }] = await Promise.all([this.api('/admin/fallback'), this.api('/providers')]);
    if (!this.fallbackChanged) this.fallbackOrder = order;
    this.providers = providers;
    this.renderFallback();
  }

  renderFallback() {
    html('fallbackOrderList', this.fallbackOrder.map((name, index) => {
      const row = this.providers.find(provider => provider.name === name);
      return '<div class="fallback-item"><strong>' + (index + 1) + '. ' + esc(name) + '</strong> ' +
        tag(row.status) + ' ' + action('Subir', 'data-index="' + index + '" data-step="-1"' + (index ? '' : ' disabled')) +
        action('Descer', 'data-index="' + index + '" data-step="1"' + (index === this.fallbackOrder.length - 1 ? ' disabled' : '')) + '</div>';
    }).join('') + action('Salvar ordem', 'id="saveFallbackOrder"' + (this.fallbackChanged ? '' : ' disabled')));
    id('fallbackOrderList').onclick = event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.id === 'saveFallbackOrder') {
        void this.handle(async () => {
          await this.api('/admin/fallback', { method: 'PUT', body: { order: this.fallbackOrder } });
          this.fallbackChanged = false;
          await this.loadFallback();
          this.toast('Ordem salva');
        });
        return;
      }
      const i = Number(button.dataset.index);
      const j = i + Number(button.dataset.step);
      [this.fallbackOrder[i], this.fallbackOrder[j]] = [this.fallbackOrder[j], this.fallbackOrder[i]];
      this.fallbackChanged = true;
      this.renderFallback();
    };
  }

  bindFilters(route) {
    const statuses = { history: ['success', 'empty', 'error'], logs: ['success', 'empty', 'error', 'skipped'],
      runs: ['running', 'success', 'partial', 'error', 'interrupted'], sources: [] }[route];
    const project = ['sources', 'runs'].includes(route);
    html(route + 'Filters', '<form class="hub-filters"><label>' + (project ? 'Projeto' : 'Provedor') + '<input name="' +
      (project ? 'project' : 'provider') + '"></label>' + (route === 'runs' ? '' : '<label>Buscar<input name="q"></label>') +
      (statuses.length ? '<label>Status<select name="status"><option value="">Todos</option>' +
      statuses.map(state => '<option value="' + state + '">' + label[state] + '</option>').join('') + '</select></label>' : '') +
      '<button class="btn btn-secondary btn-sm">Filtrar</button>' + action('Atualizar', 'data-refresh') + '</form>');
    const form = id(route + 'Filters').querySelector('form');
    form.onsubmit = event => {
      event.preventDefault();
      this.filters[route] = { page: 1, ...Object.fromEntries([...new FormData(form)].filter(([, value]) => value.trim())) };
      void this.handle(() => this.loadPage(route));
    };
    form.querySelector('[data-refresh]').onclick = () => this.handle(() => this.loadPage(route));
  }

  async loadPage(route) {
    const path = ['sources', 'runs'].includes(route) ? '/discovery/' + route : '/' + route;
    const response = await this.api(path + '?' + new URLSearchParams(this.filters[route]));
    const last = Math.max(1, Math.ceil(response.total / response.limit));
    if (response.page > last) { this.filters[route].page = last; return this.loadPage(route); }
    const target = { history: 'historyTableBody', logs: 'logsContainer', sources: 'sourcesList', runs: 'runsList' }[route];
    const noRows = route === 'history' ? '<tr><td colspan="8">Nenhum registro.</td></tr>' : '<p>Nenhum registro.</p>';
    html(target, response.items.map(row => this.renderRow(route, row)).join('') || noRows);
    html(route + 'Pages', '<div class="hub-filters">' + action('Anterior', 'data-page="-1"' + (response.page <= 1 ? ' disabled' : '')) +
      '<span>Página ' + response.page + ' de ' + last + ' · ' + response.total + ' registros</span>' +
      action('Próxima', 'data-page="1"' + (response.page >= last ? ' disabled' : '')) + '</div>');
    id(route + 'Pages').onclick = event => {
      const button = event.target.closest('[data-page]');
      if (!button) return;
      this.filters[route].page += Number(button.dataset.page);
      void this.handle(() => this.loadPage(route));
    };
  }

  renderRow(route, row) {
    if (route === 'history') return '<tr><td>' + date(row.timestamp) + '</td><td>' + esc(row.query || 'Fonte direta') +
      '</td><td>' + esc(row.requestedProvider + ' → ' + (row.provider ?? '—')) + '</td><td>' + row.results + '</td><td>' +
      row.latencyMs + '</td><td>' + tag(row.status) + (row.error ? '<br><small>' + esc(row.error) + '</small>' : '') +
      '</td><td>' + (row.fromCache ? 'Cache' : 'Rede') + ' · ' + row.fallbacks + '</td><td><details><summary>Detalhes</summary><code>' +
      esc(row.id) + '</code>' + this.trace(row) + '</details></td></tr>';
    if (route === 'logs') return '<article class="hub-entry"><time>' + date(row.timestamp) + '</time> ' + tag(row.status) +
      ' <strong>' + esc(row.provider) + '</strong> ' + (row.latencyMs == null ? '' : row.latencyMs + ' ms') +
      '<p>' + esc(row.reason) + '</p><small>' + esc(row.id) + '</small></article>';
    if (route === 'sources') return '<article class="hub-entry"><h3>' + external(row.url, row.title) + '</h3><small>' +
      esc(row.url) + '</small><p>' + esc(row.project + ' · ' + row.type) + ' · relevância ' + Math.round(row.score * 100) +
      '% · última descoberta ' + date(row.lastSeen) + '</p><small>Monitoramento: ' + date(row.lastChecked) +
      (row.monitoringError ? ' · ' + esc(row.monitoringError) : '') + '</small></article>';
    return '<article class="hub-entry"><strong>' + esc(row.project) + '</strong> ' + tag(row.status) + ' · ' + label[row.trigger] +
      '<p>' + date(row.started) + ' → ' + date(row.ended) + ' · ' + row.found + ' encontradas · ' + row.added +
      ' novas</p><small>' + esc(row.id) + '</small>' + row.errors.map(error => '<p>' + esc(error) + '</p>').join('') + '</article>';
  }

  async loadProjects() {
    this.projects = (await this.api('/discovery/projects')).projects;
    html('discoveryProjects', this.projects.map(row => {
      const attrs = ' data-project="' + esc(row.id) + '"';
      return '<article class="hub-entry"><strong>' + esc(row.topic) + '</strong> <small>' + esc(row.id) + '</small><p>' +
        (row.nextRun ? 'Próxima execução ' + date(row.nextRun) : 'Execução manual') + '</p>' +
        action('Editar', attrs + ' data-action="edit"') + ' ' + action('Executar agora', attrs + ' data-action="run"') + '</article>';
    }).join('') || '<p class="help-text">Nenhum projeto cadastrado.</p>');
  }

  editProject(idValue) {
    const row = this.projects.find(item => item.id === idValue);
    if (!row) return;
    for (const [field, content] of Object.entries({
      projectId: row.id, projectTopic: row.topic, projectInterval: row.intervalMinutes, projectMax: row.maxResults,
      projectQueries: row.queries.join('\n'), projectSeeds: row.seeds.map(seed => seed.type + ' ' + seed.url).join('\n'),
      projectKeywords: row.keywords.join(', '), projectDomains: row.domains.join(', '),
      projectRelevance: row.minRelevance, projectLanguage: row.language,
    })) id(field).value = content ?? '';
    id('projectTopic').focus();
  }

  async saveProject() {
    const seeds = list(value('projectSeeds'), '\n').map(line => {
      const [type, url] = line.split(/\s+/, 2);
      return { type, url };
    });
    await this.api('/discovery/projects', { method: 'PUT', body: {
      id: value('projectId'), topic: value('projectTopic'), queries: list(value('projectQueries'), '\n'), seeds,
      intervalMinutes: Number(value('projectInterval')) || null, maxResults: Number(value('projectMax')),
      keywords: list(value('projectKeywords')), domains: list(value('projectDomains')),
      minRelevance: Number(value('projectRelevance')), language: value('projectLanguage') || undefined,
    } });
    await this.loadProjects();
    this.toast('Projeto salvo');
  }

  async loadSettings() {
    const settings = await this.api('/admin/settings');
    this.consumerKey = settings.apiKey;
    id('adminApiKey').value = settings.adminApiKey;
    id('apiKey').value = settings.apiKey;
    id('allowedOrigins').value = settings.allowedOrigins.join(', ');
    text('keyValue', '••••••••' + settings.apiKey.slice(-4));
    const health = await this.api('/health').catch(() => null);
    text('systemInfo', health ? health.providers + ' provedores cadastrados · ' + health.healthyProviders + ' disponíveis' : 'Consulte o estado do servidor');
  }

  async saveKeys() {
    const adminApiKey = value('adminApiKey');
    const apiKey = value('apiKey');
    if (!this.adminKey) {
      this.adminKey = adminApiKey;
      try { await this.loadSettings(); } catch (error) { this.adminKey = ''; throw error; }
    } else {
      const body = {};
      if (adminApiKey !== this.adminKey) body.adminApiKey = adminApiKey;
      if (apiKey !== this.consumerKey) body.apiKey = apiKey;
      await this.api('/admin/keys', { method: 'PUT', body });
    }
    this.remember(adminApiKey);
    await this.loadSettings();
    this.toast('Chaves salvas');
  }

  report(error) {
    text('pageError', error.message);
    id('pageError').hidden = false;
  }

  async handle(operation) {
    id('pageError').hidden = true;
    try { await operation(); } catch (error) { this.report(error); }
  }

  toast(message) {
    const notice = document.createElement('div');
    notice.className = 'toast success';
    notice.setAttribute('role', 'status');
    notice.textContent = message;
    id('toastContainer').append(notice);
    setTimeout(() => notice.remove(), 4000);
  }
}

document.addEventListener('DOMContentLoaded', () => { void new AdminPanel().init(); });
