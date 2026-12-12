const id = name => document.getElementById(name);
const value = name => id(name).value.trim();
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const date = value => value ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—';
const list = (value, separator = ',') => value.split(separator).map(item => item.trim()).filter(Boolean);
const label = {
  available: 'Disponível', disabled: 'Desabilitado', unconfigured: 'Não configurado', untested: 'Não testado',
  temporary_error: 'Temporariamente indisponível', quota_exhausted: 'Cota esgotada', circuit_open: 'Circuit breaker aberto',
  auth_error: 'Erro de autenticação', operational_error: 'Erro operacional', cost_blocked: 'Custo zero não confirmado',
  unimplemented: 'Sem adaptador', stale: 'Verificação vencida', unavailable: 'Indisponível', unchecked: 'Aguardando verificação',
  excellent: 'Excelente', relevant: 'Relevante', potential: 'Potencial', low: 'Baixa relevância', unproductive: 'Improdutiva',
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
  consumerKey = '';
  view = '';
  providers = [];
  projects = [];
  fallbackOrder = [];
  fallbackChanged = false;
  filters = { history: { page: 1 }, logs: { page: 1 }, sources: { page: 1 }, runs: { page: 1 } };
  adminUser = '';

  async init() {
    this.bind();
    this.requestedView = location.hash.slice(1) || 'dashboard';
    await this.checkSession();
    setInterval(() => {
      if (this.adminUser && !document.hidden && id('pageError').hidden && !this.dialogAction &&
          ['dashboard', 'providers', 'quotas', 'history', 'logs', 'sources', 'runs'].includes(this.view)) {
        void this.loadView();
      }
    }, 12000);
  }

  async checkSession() {
    try {
      let session = await this.api('/admin/session');
      if (session.projectAccount) {
        location.assign('/account');
        return;
      }
      if (session.authenticated) {
        this.adminUser = session.username;
        this.updateUserInfo();
        await this.navigate(this.requestedView);
      } else {
        this.redirectToLogin();
      }
    } catch (error) {
      this.redirectToLogin();
    }
  }

  redirectToLogin() {
    if (location.pathname !== '/login') {
      location.href = location.hash.startsWith('#usage-') ? '/login' + location.hash : '/login';
    }
  }

  updateUserInfo() {
    const userInfo = id('userInfo');
    if (userInfo) {
      userInfo.innerHTML = `
        <span class="user-name">${esc(this.adminUser)}</span>
        <button type="button" class="btn btn-secondary btn-sm" id="logoutBtn" title="Sair">Sair</button>
      `;
      id('logoutBtn').onclick = () => this.handle(() => this.logout());
    }
  }

  async logout() {
    try {
      await this.api('/admin/logout', { method: 'POST' });
    } finally {
      this.adminUser = '';
      this.consumerKey = '';
      this.redirectToLogin();
    }
  }

  async api(path, { method = 'GET', body, headers = {}, timeout = 15000 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch('/api' + path, {
        method, cache: 'no-store', signal: controller.signal, credentials: 'include',
        headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
      if (!response.ok) {
        const detail = data?.issues?.map(row => row.path.join('.') + ' ' + row.message).join(' · ');
        const message = detail || data?.message || 'Resposta inesperada do servidor';
        const reference = data?.requestId ? ' Referência: ' + data.requestId + '.' : '';
        throw Object.assign(new Error(message + ' (HTTP ' + response.status + ', ' + path + ').' + reference), { data, status: response.status });
      }
      if (data === null) throw new Error('Resposta fora do formato JSON (' + path + ').');
      return data;
    } catch (error) {
      if (controller.signal.aborted) throw new Error('O servidor demorou para responder (' + path + '). Tente novamente.');
      if (error instanceof TypeError) throw new Error('Não foi possível conectar ao Hub (' + path + '). Verifique se o servidor está em execução.');
      if (error instanceof SyntaxError) throw new Error('O Hub retornou JSON inválido (' + path + ').');
      throw error;
    } finally {
      clearTimeout(timer);
    }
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
    const openNav = id('openNavigation');
    if (openNav) openNav.onclick = () => this.toggleNavigation(true);
    id('sidebarToggle').onclick = () => this.toggleNavigation(false, true);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && id('sidebar').classList.contains('open')) this.toggleNavigation(false, true);
    });
    id('copyKeyBtn').onclick = () => this.handle(async () => {
      if (!this.consumerKey) await this.loadSettings();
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
    id('createConsumerForm').onsubmit = event => {
      event.preventDefault();
      void this.handle(async () => {
        const created = await this.api('/admin/consumers', { method: 'POST', body: {
          id: value('consumerIdInput'), label: value('consumerName'),
        } });
        id('consumerNewKey').value = created.apiKey;
        id('consumerNewKeyLabel').hidden = false;
        event.target.reset();
        await this.loadSettings();
      });
    };
    id('copyConsumerNewKey').onclick = () => this.handle(async () => {
      await navigator.clipboard.writeText(id('consumerNewKey').value);
      this.toast('Chave copiada');
    });
    id('consumerList').onclick = event => {
      const button = event.target.closest('button[data-consumer]');
      if (!button) return;
      const name = button.dataset.consumer;
      const task = button.dataset.action;
      let body;
      if (task === 'quota') {
        const input = window.prompt('Limite diário de buscas, de 1 a 20. Deixe em branco para usar o padrão.', button.dataset.limit ?? '');
        if (input === null) return;
        body = { dailySearchLimit: input.trim() ? Number(input) : null };
      } else if (task === 'rename') {
        const nextLabel = window.prompt('Novo nome do consumidor', button.dataset.label);
        if (!nextLabel?.trim()) return;
        body = { label: nextLabel.trim() };
      } else if (task === 'password') {
        const password = window.prompt('Nova senha de acesso do consumidor (mínimo 15 caracteres)');
        if (!password) return;
        void this.handle(async () => {
          await this.api('/admin/consumers/' + encodeURIComponent(name) + '/password', { method: 'PUT', body: { password } });
          this.toast('Senha de acesso atualizada');
        });
        return;
      } else if (task === 'remove') {
        if (!window.confirm('Excluir o consumidor? A chave e o agendamento serão desativados.')) return;
        body = { remove: true };
      } else body = { paused: task === 'pause' };
      void this.handle(async () => {
        await this.api('/admin/consumers/' + encodeURIComponent(name), { method: 'PATCH', body });
        await this.loadSettings();
      });
    };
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
    id('fallbackCategory').onchange = () => this.handle(() => this.loadFallback());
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
          const run = await this.api('/discovery/projects/' + button.dataset.project + '/run', { method: 'POST', timeout: 120000 });
          this.toast(label[run.status] + ' · ' + run.added + ' novas fontes');
          await this.navigate('runs');
        } finally { button.disabled = false; }
      });
    };
    id('retryView').onclick = () => this.handle(async () => {
      const button = id('retryView');
      button.disabled = true;
      try {
        await this.loadView();
      } finally { button.disabled = false; }
    });
    for (const route of Object.keys(this.filters)) this.bindFilters(route);
    id('productivityPeriod').onchange = () => this.renderProductivity();
  }

  async navigate(view) {
    const active = document.querySelector('.nav-item[data-view="' + CSS.escape(view) + '"]');
    if (!active) return this.navigate('dashboard');
    this.view = view;
    if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
    document.querySelectorAll('.view, .nav-item').forEach(element => element.classList.toggle('active', element.dataset.view === view));
    this.toggleNavigation(false);
    text('pageTitle', active.textContent.trim());
    id('pageError').hidden = true;
    await this.loadView();
  }

  toggleNavigation(open, restoreFocus = false) {
    id('sidebar').classList.toggle('open', open);
    const openNav = id('openNavigation');
    if (openNav) openNav.setAttribute('aria-expanded', String(open));
    if (open) id('sidebarToggle').focus();
    else if (restoreFocus && openNav) openNav.focus();
  }

  async loadView() {
    const view = this.view;
    const panel = id('view-' + view);
    if (panel.getAttribute('aria-busy') === 'true') return;
    panel.setAttribute('aria-busy', 'true');
    try {
      await this.load(view);
      if (this.view === view) id('pageError').hidden = true;
    } catch (error) {
      if (this.view === view) {
        if ([401, 403].includes(error.status)) {
          this.redirectToLogin();
          return;
        }
        this.report(error);
      }
    } finally {
      panel.setAttribute('aria-busy', 'false');
    }
  }

  async load(view = this.view) {
    if (view.startsWith('usage-')) {
      this.usagePanel ??= new UsagePanel(this);
      if (id('statusText').textContent === 'Consultando') void this.loadHealth();
      return this.usagePanel.load(view.slice('usage-'.length));
    }
    if (view === 'settings') {
      await this.loadSettings();
      await this.loadHealth();
      return;
    }
    if (view === 'dashboard') return this.dashboard();
    if (view === 'discovery') return this.loadProjects();
    if (this.filters[view]) return this.loadPage(view);
    if (view === 'fallback') return this.loadFallback();
    this.providers = (await this.api('/providers')).providers;
    if (view === 'providers') this.renderProviders();
    if (view === 'quotas') this.renderQuotas('quotasGrid', this.providers);
    if (view === 'search-tester') this.renderSearchProviders();
  }

  async loadHealth() {
    try { this.systemHealth(await this.api('/health')); }
    catch (error) { this.systemHealth(error.data?.status ? error.data : { status: 'unhealthy' }); }
  }

  connection({ status }) {
    id('statusIndicator').className = 'status-indicator ' + status;
    text('statusText', { healthy: 'Operacional', degraded: 'Degradado', unhealthy: 'Indisponível' }[status] ?? 'Estado desconhecido');
  }

  systemHealth(health) {
    this.connection(health);
    if (Number.isInteger(health.providers)) {
      text('systemInfo', health.providers + ' provedores cadastrados · ' + health.healthyProviders + ' disponíveis');
    }
  }

  async dashboard() {
    const { providers, health, metrics, productivity, fallback } = await this.api('/admin/dashboard');
    this.systemHealth(health);
    this.productivity = productivity;
    this.renderProductivity();
    text('metricTotalSearches', metrics.totalSearches);
    text('metricSearchesToday', productivity.today.searches);
    text('metricSourcesToday', productivity.today.newSources);
    text('metricSourcesTotal', productivity.totalSources);
    text('metricProviders', health.healthyProviders + ' / ' + providers.filter(row => row.integrated).length);
    text('metricNextRun', date(productivity.nextRun));
    text('metricSuccessRate', metrics.totalSearches ? (100 * metrics.successfulSearches / metrics.totalSearches).toFixed(1) + '%' : '—');
    text('dashboardTotals', metrics.providerAttempts + ' tentativas · ' + metrics.cachedSearches + ' respostas em cache · ' +
      metrics.fallbacks + ' fallbacks · horário de Brasília');
    const rate = (accepted, evaluated) => evaluated ? (100 * accepted / evaluated).toFixed(1) + '%' : '—';
    html('qualityMetrics', [
      ['Consumidores ativos', productivity.activeConsumers],
      ['Provedores temporariamente indisponíveis', providers.filter(row => ['temporary_error', 'circuit_open'].includes(row.status)).length],
      ['Resultados úteis confirmados', productivity.usefulResults], ['Fontes relevantes verificadas', productivity.relevantSources],
      ['Fontes improdutivas', productivity.unproductiveSources],
      ['Aproveitamento dos resultados avaliados', rate(productivity.usefulResults, productivity.evaluatedResults)],
    ].map(([name, count]) => '<div class="metric-card"><div><span class="metric-value">' + esc(count) +
      '</span><span class="metric-label">' + esc(name) + '</span></div></div>').join(''));
    html('dashboardProjects', productivity.projects.map(row => '<tr><td><strong>' + esc(row.label) + '</strong><br><small>' +
      esc(row.id) + '</small></td><td>' + row.searches + '</td><td>' + row.newSources + '</td><td>' + row.totalSources +
      '</td><td>' + row.relevantSources + '</td><td>' + row.received + '</td><td>' + row.accepted + '</td><td>' + row.rejected +
      '</td><td>' + rate(row.accepted, row.accepted + row.rejected) + '</td><td>' + date(row.lastRun) + '</td><td>' + date(row.nextRun) + '</td></tr>').join('') ||
      '<tr><td colspan="11">Nenhum projeto registrado.</td></tr>');
    html('dashboardProviders', [...providers].sort((a, b) => Number(b.healthy) - Number(a.healthy) || a.name.localeCompare(b.name)).map(row => {
      const stats = metrics.providerBreakdown[row.name];
      const usage = productivity.usageByProvider[row.name];
      const account = row.quota.account;
      const evaluated = productivity.feedbackByProvider[row.name];
      const position = fallback.effectiveOrder.indexOf(row.name);
      const reason = fallback.priorityReasons?.[row.name] ?? fallback.skipped.find(item => item.name === row.name)?.reason;
      const local = [row.quota.daily, row.quota.monthly].map((quota, index) => quota?.limit == null ? '' :
        quota.used + ' / ' + quota.limit + (index === 0 ? ' hoje' : ' no mês')).filter(Boolean);
      if (account?.remaining != null) local.push(account.remaining + ' créditos disponíveis');
      if (usage?.tokens) local.push(usage.tokens.toLocaleString('pt-BR') + ' tokens hoje');
      if (usage?.credits) local.push(usage.credits + ' créditos usados hoje');
      return '<tr><td><strong>' + esc(row.name) + '</strong></td><td>' + tag(row.status) +
        (row.reason ? '<small class="provider-reason">' + esc(row.reason) + '</small>' : '') + '</td><td>' +
        (stats?.searches ?? 0) + '</td><td>' + (stats?.successes ?? 0) + ' (' + rate(stats?.successes ?? 0, stats?.searches ?? 0) + ')</td><td>' + (stats?.failures ?? 0) + '</td><td>' +
        (productivity.sourcesByProvider[row.name] ?? 0) + '</td><td>' +
        (stats ? Math.round(stats.avgLatencyMs) + ' ms' : '—') + '</td><td>' +
        esc(local.join(' · ') || label[row.quota.state] || '—') + '</td><td>' + date(stats?.lastExecutionAt ?? row.observation?.timestamp) +
        '</td><td>' + (evaluated?.accepted ?? 0) + '</td><td>' + rate(evaluated?.accepted ?? 0, (evaluated?.accepted ?? 0) + (evaluated?.rejected ?? 0)) +
        '</td><td>' + (position >= 0 ? '#' + (position + 1) + ' no fallback' : 'Prioridade ' + row.priority) +
        (reason ? '<small class="provider-reason">' + esc(reason) + '</small>' : '') + '</td></tr>';
    }).join(''));
  }

  renderProductivity() {
    if (!this.productivity) return;
    const period = value('productivityPeriod');
    const { hourly, daily } = this.productivity;
    const rows = period === 'today' ? hourly : daily.slice(period === 'week' ? -7 : -30);
    const peak = Math.max(1, ...rows.flatMap(row => [row.searches, row.newSources]));
    const labelFor = row => period === 'today' ? row.date : row.date.slice(8) + '/' + row.date.slice(5, 7);
    html('productivityChart', '<div class="productivity-bars" aria-hidden="true">' + rows.map(row => {
      const title = labelFor(row) + ' · ' + row.searches + ' pesquisas · ' + row.newSources + ' fontes';
      return '<div class="productivity-column" title="' + esc(title) + '"><div class="productivity-pair">' +
        '<span style="height:' + (100 * row.searches / peak) + '%"></span>' +
        '<span style="height:' + (100 * row.newSources / peak) + '%"></span></div><small>' + esc(labelFor(row)) + '</small></div>';
    }).join('') + '</div>');
    html('productivityValues', rows.map(row => '<tr><th scope="row">' + esc(labelFor(row)) + '</th><td>' +
      row.searches + '</td><td>' + row.newSources + '</td></tr>').join(''));
  }

  quotaLine(quota) {
    const remaining = [];
    if (quota.daily?.limit != null) remaining.push(quota.daily.remaining + ' de ' + quota.daily.limit + ' hoje');
    if (quota.monthly?.limit != null) remaining.push(quota.monthly.remaining + ' de ' + quota.monthly.limit + ' no mês');
    return remaining.length ? remaining.join(' · ') + ' restantes' : label[quota.state];
  }

  renderProviders() {
    html('providersTableBody', this.providers.map(row => {
      const attrs = ' data-provider="' + esc(row.name) + '"';
      const status = row.observation;
      return '<tr><td><strong>' + esc(row.name) + '</strong><br>' + external(row.documentation, 'Documentação oficial') +
        '</td><td>' + tag(row.status) + '<br><small>' + esc(row.reason || label[row.circuitBreaker] || '') +
        '</small></td><td>' + esc(label[row.category]) + '<br><small>' + esc(label[row.authentication]) +
        (row.accessMode === 'keyless-free' ? ' · acesso gratuito sem chave' : row.hasCredential ? ' · salva' : '') +
        '</small></td><td>' + row.priority + '</td><td>' +
        esc(this.quotaLine(row.quota)) + '</td><td><small>Sucesso: ' + date(status?.lastSuccess) + '</small>' +
        (status?.lastError && status.lastError !== row.reason ? '<br><small>' + esc(status.lastError) + '</small>' : '') +
        '</td><td><div class="hub-actions">' + action('Configurar', attrs + ' data-action="edit"') +
        action(row.enabled ? 'Desabilitar' : 'Habilitar', attrs + ' data-action="' + (row.enabled ? 'disable' : 'enable') + '"') +
        action('Testar conexão', attrs + ' data-action="test"' + (row.eligible ? '' : ' disabled')) +
        action('Pesquisar', attrs + ' data-action="search"' + (row.eligible ? '' : ' disabled')) + '</div></td></tr>';
    }).join(''));
  }

  renderQuotas(target, providers) {
    html(target, providers.map(row => '<article class="quota-card"><strong>' + esc(row.name) + '</strong> ' + tag(row.status) +
      '<p>' + esc(this.quotaLine(row.quota)) + '</p>' +
      (row.reason ? '<p>' + esc(row.reason) + '</p>' : '') +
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
    const category = value('fallbackCategory');
    const input = value(fallback ? 'fallbackTestQuery' : 'searchQuery');
    const source = fallback && category === 'discovery';
    const options = fallback ? { category, bypassCache: true, maxResults: 5, ...(source ? { sourceUrls: [input] } : {}) } : {
      provider: value('searchProvider') === 'auto' ? undefined : value('searchProvider'),
      sourceUrls: id('sourceField').hidden ? undefined : [value('searchSource')],
      language: value('searchLanguage') || undefined, region: value('searchRegion') || undefined,
      safeSearch: value('searchSafeSearch') === 'true', timeRange: value('searchTimeRange'),
      maxResults: Number(value('searchMaxResults')),
    };
    try {
      const response = await this.api(endpoint, { method: 'POST', timeout: 120000, body: { query: source ? '' : input, options } });
      if (fallback) {
        show('fallbackTestResults', true);
        html('fallbackTestResults', '<p>' + esc(response.provider) + ' · ' + response.results.length + ' resultados</p>' + this.trace(response.execution));
        await this.loadFallback();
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
    const [{ order, effectiveOrder, skipped }, { providers }] = await Promise.all([
      this.api('/admin/fallback?' + new URLSearchParams({ category: value('fallbackCategory') })), this.api('/providers'),
    ]);
    if (!this.fallbackChanged) this.fallbackOrder = order;
    this.providers = providers;
    text('fallbackEffective', effectiveOrder?.join(' → ') || 'Nenhum provedor elegível');
    this.fallbackSkipped = new Map((skipped ?? []).map(row => [row.name, row.reason]));
    this.renderFallback();
  }

  renderFallback() {
    const rows = this.fallbackOrder.map((name, index) => {
      const row = this.providers.find(provider => provider.name === name);
      const reason = this.fallbackSkipped?.get(name) || row?.reason;
      return '<tr class="fallback-item"><td>' + (index + 1) + '</td><td><strong>' + esc(name) + '</strong></td><td>' +
        esc(label[row?.category]) + '</td><td>' + tag(row?.status ?? 'unconfigured') +
        (reason ? '<small class="provider-reason">' + esc(reason) + '</small>' : '') + '</td><td>' +
        (row ? esc(this.quotaLine(row.quota)) : '—') + '</td><td><div class="hub-actions">' +
        action('Subir', 'data-index="' + index + '" data-step="-1"' + (index ? '' : ' disabled')) +
        action('Descer', 'data-index="' + index + '" data-step="1"' + (index === this.fallbackOrder.length - 1 ? ' disabled' : '')) +
        '</div></td></tr>';
    }).join('');
    html('fallbackOrderList', '<div class="table-container"><table class="data-table"><thead><tr><th scope="col">Ordem</th>' +
      '<th scope="col">Provedor</th><th scope="col">Categoria</th><th scope="col">Disponibilidade</th>' +
      '<th scope="col">Cota local</th><th scope="col">Ações</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      action('Salvar ordem', 'id="saveFallbackOrder"' + (this.fallbackChanged ? '' : ' disabled')));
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
      id('fallbackOrderList').querySelector('[data-index="' + j + '"][data-step="' + button.dataset.step + '"]:enabled')?.focus();
    };
  }

  bindFilters(route) {
    const statuses = { history: ['success', 'empty', 'error'], logs: ['success', 'empty', 'error', 'skipped'],
      runs: ['running', 'success', 'partial', 'error', 'interrupted'],
      sources: ['excellent', 'relevant', 'potential', 'low', 'unproductive', 'available', 'unavailable', 'stale', 'unchecked'] }[route];
    const project = ['sources', 'runs'].includes(route);
    html(route + 'Filters', '<form class="hub-filters"><label>' + (project ? 'Projeto' : 'Provedor') + '<input name="' +
      (project ? 'project' : 'provider') + '"></label>' + (route === 'runs' ? '' : '<label>Buscar<input name="q"></label>') +
      (statuses.length ? '<label>Status<select name="status"><option value="">Todos</option>' +
      statuses.map(state => '<option value="' + state + '">' + label[state] + '</option>').join('') + '</select></label>' : '') +
      (route === 'sources' ? '<label>Score mínimo<input name="minScore" type="number" min="0" max="100"></label>' +
        '<label>Ordenar<select name="sort"><option value="quality">Score</option><option value="recent">Mais recentes</option>' +
        '<option value="useful">Mais aproveitadas</option></select></label>' : '') +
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
      esc(row.id) + '</code>' + (row.consumer || row.project ? '<p>' + esc(row.consumer ?? row.project) + '</p>' : '') +
      this.trace(row) + '</details></td></tr>';
    if (route === 'logs') return '<article class="hub-entry"><time>' + date(row.timestamp) + '</time> ' + tag(row.status) +
      ' <strong>' + esc(row.provider) + '</strong> ' + (row.latencyMs == null ? '' : row.latencyMs + ' ms') +
      '<p>' + esc(row.reason) + '</p><small>' + esc(row.id) + '</small></article>';
    if (route === 'sources') return '<article class="hub-entry"><h3>' + external(row.url, row.title) + '</h3><small>' +
      esc(row.url) + '</small><p>' + esc(row.project + ' · ' + row.type + ' · ' + (row.domain ?? '')) + ' · ' +
      (row.kind === 'source' ? 'Fonte permanente' : 'Conteúdo') + ' · relevância ' + Math.round(row.score * 100) +
      '% · última descoberta ' + date(row.lastSeen) + '</p><small>' + (row.lastChecked
        ? 'Verificada ' + date(row.lastChecked) + ' · ' + esc(label[row.availability] || 'Disponível') +
          (row.monitoringError ? ' · ' + esc(row.monitoringError) : '')
        : 'Aguardando verificação') + (row.lastChanged ? ' · atualização detectada ' + date(row.lastChanged) : '') + '</small>' +
      (row.quality ? '<p><strong>' + row.quality.score + '/100</strong> · ' + esc(label[row.quality.classification]) +
        ' · ' + row.usefulResults + ' resultados úteis · verificação a cada ' + row.monitoringMinutes + ' min</p>' +
        (row.nextCheck ? '<small>Próxima verificação ' + date(row.nextCheck) + '</small>' : '') +
        '<details><summary>Evidências</summary><ul>' + row.quality.reasons.map(reason =>
          '<li>' + esc(reason.detail) + ' · ' + reason.value + '/100</li>').join('') + '</ul></details>' : '') + '</article>';
    return '<article class="hub-entry"><strong>' + esc(row.project) + '</strong> ' + tag(row.status) + ' · ' + label[row.trigger] +
      '<p>' + date(row.started) + ' → ' + date(row.ended) + ' · ' + row.found + ' encontradas · ' + row.added +
      ' novas' + (row.domainsAdded == null ? '' : ' · ' + row.domainsAdded + ' domínios inéditos') + '</p>' +
      (row.monitored == null ? '' : '<p>' + row.monitored + ' verificadas · ' + row.monitoringFailures + ' falhas</p>') +
      (row.generatedQueries?.length ? '<p>Consulta gerada · ' + esc(row.generatedQueries.join(', ')) + '</p>' : '') +
      '<small>' + esc(row.id) + '</small>' + row.errors.map(error => '<p>' + esc(error) + '</p>').join('') + '</article>';
  }

  async loadProjects() {
    this.projects = (await this.api('/discovery/projects')).projects;
    html('discoveryProjects', this.projects.map(row => {
      const attrs = ' data-project="' + esc(row.id) + '"';
      return '<article class="hub-entry"><strong>' + esc(row.topic) + '</strong> <small>' + esc(row.id) + '</small><p>' +
        (row.nextRun ? 'Próxima execução ' + date(row.nextRun) : 'Execução manual') +
        (row.lastRun ? ' · Última execução ' + date(row.lastRun) : '') + '</p>' +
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
      projectConsumer: row.consumerId, projectSearchProvider: row.searchProvider,
      projectMinQuality: row.minQuality, projectMonitor: row.monitorMinutes,
    })) id(field).value = content ?? '';
    id('projectAutoQueries').checked = row.autoQueries === true;
    id('projectAdaptive').checked = row.adaptiveSchedule === true;
    id('projectPaused').checked = row.paused === true;
    id('projectTopic').focus();
  }

  async saveProject() {
    const saved = this.projects.find(row => row.id === value('projectId')) ?? {};
    const { nextRun, lastRun, cycles, ...previous } = saved;
    const seeds = list(value('projectSeeds'), '\n').map(line => {
      const [type, url] = line.split(/\s+/, 2);
      return { type, url };
    });
    await this.api('/discovery/projects', { method: 'PUT', body: {
      ...previous,
      id: value('projectId'), topic: value('projectTopic'), queries: list(value('projectQueries'), '\n'), seeds,
      autoQueries: id('projectAutoQueries').checked,
      intervalMinutes: Number(value('projectInterval')) || null, maxResults: Number(value('projectMax')),
      keywords: list(value('projectKeywords')), domains: list(value('projectDomains')),
      minRelevance: Number(value('projectRelevance')), language: value('projectLanguage') || undefined,
      consumerId: value('projectConsumer') || undefined, searchProvider: value('projectSearchProvider') || undefined,
      minQuality: value('projectMinQuality') ? Number(value('projectMinQuality')) : undefined,
      monitorMinutes: Number(value('projectMonitor')) || undefined,
      adaptiveSchedule: id('projectAdaptive').checked, paused: id('projectPaused').checked,
    } });
    await this.loadProjects();
    this.toast('Projeto salvo');
  }

  async loadSettings() {
    const settings = await this.api('/admin/settings');
    if (typeof settings?.apiKey !== 'string' || typeof settings.adminApiKey !== 'string' || !Array.isArray(settings.allowedOrigins)) {
      throw new Error('Configurações incompletas na resposta do Hub (/api/admin/settings).');
    }
    this.consumerKey = settings.apiKey;
    const adminApiKeyInput = id('adminApiKey');
    adminApiKeyInput.value = settings.adminApiKey;
    adminApiKeyInput.defaultValue = settings.adminApiKey;
    id('apiKey').value = settings.apiKey;
    id('allowedOrigins').value = settings.allowedOrigins.join(', ');
    text('keyValue', '••••••••' + settings.apiKey.slice(-4));
    const { consumers } = await this.api('/admin/consumers');
    html('consumerList', consumers.map(row => {
      const attrs = ' data-consumer="' + esc(row.id) + '"';
      return '<li><strong>' + esc(row.label) + '</strong> · ' + esc(row.id) + ' · ' + (row.paused ? 'Pausado' : 'Ativo') +
        (row.hasPassword ? ' · com senha de acesso' : ' · sem senha de acesso') +
        '<div class="hub-actions">' + action('Editar nome', attrs + ' data-action="rename" data-label="' + esc(row.label) + '"') +
        action('Senha de acesso', attrs + ' data-action="password"') +
        action(row.paused ? 'Reativar' : 'Pausar', attrs + ' data-action="' + (row.paused ? 'resume' : 'pause') + '"') +
        action('Cota diária', attrs + ' data-action="quota" data-limit="' + esc(row.dailySearchLimit ?? '') + '"') +
        action('Excluir', attrs + ' data-action="remove"') + '</div></li>';
    }).join('') ||
      '<li>Nenhum consumidor com chave individual.</li>');
    id('logoutBtnSettings').onclick = () => this.handle(() => this.logout());
  }

  async saveKeys() {
    const adminApiKey = value('adminApiKey');
    const apiKey = value('apiKey');
    if (!this.consumerKey) throw new Error('Carregue as configurações antes de alterar as chaves.');
    const body = {};
    if (adminApiKey !== id('adminApiKey').defaultValue) body.adminApiKey = adminApiKey;
    if (apiKey !== this.consumerKey) body.apiKey = apiKey;
    await this.api('/admin/keys', { method: 'PUT', body });
    await this.loadSettings();
    this.toast('Chaves salvas');
  }

  report(error) {
    text('pageErrorMessage', error.message);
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
