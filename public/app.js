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
  ['error', 'auth_error', 'operational_error', 'unavailable'].includes(state) ? 'danger' :
  ['disabled', 'unconfigured', 'untested', 'unchecked', 'skipped', 'unimplemented'].includes(state) ? 'neutral' : 'warning') + '">' + esc(label[state] ?? state) + '</span>';
const action = (title, attrs = '') => '<button type="button" class="btn btn-secondary btn-sm" ' + attrs + '>' + esc(title) + '</button>';
const providerIcons = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  scraping: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18"/>',
  crawling: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M12 7v5M5 17v-5h14v5"/>',
  discovery: '<path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/>',
  edit: '<path d="M12 20h9M15 5l4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/>',
  test: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  toggle: '<path d="M12 3v8m5-5a8 8 0 1 1-10 0"/>',
};
const providerIcon = name => '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + providerIcons[name] + '</svg>';
const providerButton = (row, route, icon, title, disabled = false) => '<button type="button" class="btn provider-action" ' +
  'data-action="' + route + '" data-provider="' + esc(row.name) + '" aria-label="' + esc(title + ' · ' + row.name) +
  '" title="' + esc(title) + '"' + (disabled ? ' disabled' : '') + '>' + providerIcon(icon) + '</button>';

const sectionFor = {
  runs: 'discovery',
  'usage-history': 'usage-services', 'usage-alerts': 'usage-services',
  'usage-billing': 'usage-services', 'usage-optimizer': 'usage-services', 'usage-renewals': 'quotas',
};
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
          this.view === 'dashboard') {
        void this.loadView();
      }
    }, 60000);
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
        const tasks = [this.navigate(this.requestedView)];
        if (this.requestedView !== 'settings') tasks.push(this.loadSettings());
        await Promise.allSettled(tasks);
      } else {
        this.redirectToLogin();
      }
    } catch (error) {
      this.redirectToLogin();
    }
  }

  redirectToLogin() {
    if (location.pathname !== '/login') {
      location.replace('/login' + location.hash);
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
      location.replace('/login');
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
    document.querySelectorAll('#sidebar .nav-item, #sectionLinks a').forEach(link => link.addEventListener('click', event => {
      if (!this.adminUser || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      void this.navigate(link.hash.slice(1), true);
    }));
    window.addEventListener('hashchange', () => {
      const view = location.hash.slice(1);
      if (this.adminUser && view !== this.view) void this.navigate(view);
    });
    const mobile = matchMedia('(max-width: 1024px)');
    const sidebar = id('sidebar');
    const updateNavigation = () => {
      this.toggleNavigation(false);
      id('openNavigation').setAttribute('aria-expanded', String(!mobile.matches && !sidebar.classList.contains('collapsed')));
      id('openNavigation').setAttribute('aria-label', mobile.matches ? 'Abrir navegação' :
        sidebar.classList.contains('collapsed') ? 'Expandir navegação' : 'Recolher navegação');
    };
    for (const link of sidebar.querySelectorAll('.nav-item')) {
      link.title = link.textContent.trim();
      link.setAttribute('aria-label', link.title);
    }
    mobile.addEventListener('change', updateNavigation);
    updateNavigation();
    id('openNavigation').onclick = () => {
      if (mobile.matches) this.toggleNavigation(true);
      else {
        sidebar.classList.toggle('collapsed');
        updateNavigation();
      }
    };
    id('navigationBackdrop').onclick = () => this.toggleNavigation(false, true);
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
        await this.loadConsumers();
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
        await this.loadConsumers();
      });
    };
    id('saveApiKeysBtn').onclick = () => this.handle(() => this.saveKeys());
    id('logoutBtnSettings').onclick = () => this.handle(() => this.logout());
    id('saveOriginsBtn').onclick = () => this.handle(async () => {
      await this.api('/admin/origins', { method: 'PUT', body: { origins: list(value('allowedOrigins')) } });
      this.toast('Origens salvas');
    });
    id('providerSearch').oninput = id('providerStatus').onchange = () => this.renderProviders();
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
    const dialog = id('modalOverlay');
    dialog.addEventListener('close', () => {
      this.dialogAction = undefined;
      html('modalBody', '');
    });
    id('modalClose').onclick = id('modalCancel').onclick = () => dialog.close();
    id('modalConfirm').onclick = () => this.handle(async () => {
      if (!this.dialogAction || !id('modalBody').querySelector('form').reportValidity()) return;
      const button = id('modalConfirm');
      button.disabled = true;
      try {
        await this.dialogAction();
        dialog.close();
        await this.load();
      } finally {
        button.disabled = false;
      }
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
          await this.navigate('runs', true);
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

  async navigate(view, userAction = false) {
    if (!id('view-' + view)?.classList.contains('view')) view = 'dashboard';
    const section = Object.hasOwn(sectionFor, view) ? sectionFor[view] : view;
    const active = document.querySelector('.nav-item[data-view="' + section + '"]');
    const group = id('sectionLinks').querySelector('[data-section="' + (view === 'usage-overview' ? 'usage-services' : section) + '"]');
    const title = view === section ? active : group.querySelector('a[href="#' + view + '"]');
    this.view = view;
    if (location.hash !== '#' + view) history[userAction ? 'pushState' : 'replaceState'](null, '', '#' + view);
    document.querySelectorAll('.view').forEach(element => element.classList.toggle('active', element.dataset.view === view));
    document.querySelectorAll('.nav-item').forEach(element => element.classList.toggle('active', element === active));
    for (const links of id('sectionLinks').children) links.hidden = links !== group;
    id('sectionLinks').hidden = !group;
    document.querySelectorAll('#sectionLinks a, .nav-item').forEach(link => {
      if (link.hash === '#' + view) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    this.toggleNavigation(false);
    text('pageTitle', title.textContent.trim());
    window.scrollTo(0, 0);
    if (userAction) id('pageTitle').focus({ preventScroll: true });
    id('pageError').hidden = true;
    id('viewLoading').hidden = true;
    if (!['dashboard', 'settings'].includes(view) && id('statusText').textContent === 'Consultando') {
      this.initialHealth ??= this.loadHealth();
    }
    await this.loadView();
  }

  toggleNavigation(open, restoreFocus = false) {
    id('sidebar').classList.toggle('open', open);
    const openNav = id('openNavigation');
    id('navigationBackdrop').hidden = !open;
    id('mainContent').inert = open;
    if (matchMedia('(max-width: 1024px)').matches) openNav.setAttribute('aria-expanded', String(open));
    if (open) id('sidebarToggle').focus();
    else if (restoreFocus) openNav.focus();
  }

  async loadView() {
    const view = this.view;
    const panel = id('view-' + view);
    if (panel.getAttribute('aria-busy') === 'true') return;
    panel.setAttribute('aria-busy', 'true');
    if (!panel.dataset.loaded) id('viewLoading').hidden = false;
    try {
      await this.load(view);
      panel.dataset.loaded = 'true';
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
      if (this.view === view) id('viewLoading').hidden = true;
    }
  }

  async load(view = this.view) {
    if (view.startsWith('usage-')) {
      this.usagePanel ??= new UsagePanel(this);
      const loads = [this.usagePanel.load(view.slice('usage-'.length))];
      if (view === 'usage-projects') loads.push(this.loadConsumers());
      await Promise.all(loads);
      return;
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
    if (view === 'providers') {
      const [{ providers }, plan] = await Promise.all([
        this.api('/providers'),
        this.api('/admin/fallback?category=search').catch(() => null),
      ]);
      this.providers = providers;
      const first = plan?.effectiveOrder?.[0];
      text('providerFirst', first ? 'Primeiro na pesquisa web · ' + first :
        plan ? 'Pesquisa web sem provedor elegível' : 'Ordem efetiva da pesquisa web');
      const selected = value('providerStatus');
      const states = [...new Set(providers.map(row => row.status).concat(selected).filter(Boolean))]
        .sort((a, b) => (label[a] ?? a).localeCompare(label[b] ?? b, 'pt-BR'));
      html('providerStatus', '<option value="">Todos os status</option>' + states.map(state =>
        '<option value="' + esc(state) + '">' + esc(label[state] ?? state) + '</option>').join(''));
      id('providerStatus').value = selected;
      this.renderProviders();
      return;
    }
    this.providers = (await this.api('/providers')).providers;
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
    const { providers, health, metrics, productivity, lastScheduledRun } = await this.api('/admin/dashboard');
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
    html('qualityMetrics', [
      ['Provedores integrados indisponíveis', providers.filter(row => row.integrated && row.status !== 'available').length],
      ['Latência média no histórico', metrics.totalSearches ? Math.round(metrics.averageLatencyMs) + ' ms' : '—'],
      ['Última execução automática', lastScheduledRun ? date(lastScheduledRun.started) + ' · ' + (label[lastScheduledRun.status] ?? lastScheduledRun.status) : 'Sem registro'],
      ['Tentativas em cotas diárias locais', providers.some(row => row.quota.daily?.limit != null)
        ? providers.reduce((total, row) => total + (row.quota.daily?.limit == null ? 0 : row.quota.daily.used), 0) : 'Indisponível'],
      ['Consumidores ativos', productivity.activeConsumers],
    ].map(([name, count]) => '<div><dt>' + esc(name) + '</dt><dd>' + esc(count) + '</dd></div>').join(''));
    html('dashboardQuality', [
      ['Resultados úteis confirmados', productivity.usefulResults],
      ['Fontes relevantes verificadas', productivity.relevantSources],
      ['Fontes improdutivas', productivity.unproductiveSources],
      ['Aproveitamento dos resultados avaliados', productivity.evaluatedResults
        ? (100 * productivity.usefulResults / productivity.evaluatedResults).toFixed(1) + '%' : '—'],
    ].map(([name, count]) => '<div><dt>' + esc(name) + '</dt><dd>' + esc(count) + '</dd></div>').join(''));
    html('dashboardProjects', productivity.projects.map(project => '<li><strong>' + esc(project.label) +
      '</strong><span>' + esc(project.searches) + ' pesquisas hoje · ' + esc(project.totalSources) +
      ' fontes</span></li>').join('') || '<li>Nenhum projeto registrado.</li>');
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
    const query = value('providerSearch').toLocaleLowerCase('pt-BR');
    const state = value('providerStatus');
    const rows = this.providers.filter(row =>
      (!state || row.status === state) &&
      (!query || [row.name, label[row.category]].some(field => field?.toLocaleLowerCase('pt-BR').includes(query))),
    ).sort((a, b) => a.priority - b.priority);
    text('providerCount', rows.length + ' de ' + this.providers.length + ' provedores');
    const number = new Intl.NumberFormat('pt-BR');
    const format = value => value == null ? '—' : number.format(value);
    const meter = (period, window) => {
      if (period?.limit == null) return '';
      return '<div class="provider-meter"><span>' + window + '</span><span>' + format(period.used) + ' / ' +
        format(period.limit) + '</span><progress max="' + esc(period.limit) + '" value="' + esc(period.used) +
        '" aria-label="Consumo ' + window.toLowerCase() + '" title="' + esc(format(period.remaining) + ' restantes') +
        '"></progress><small>' + format(period.remaining) + ' restantes</small></div>';
    };
    html('providersTableBody', rows.map(row => {
      const observation = row.observation;
      const plan = row.quota.account?.plan ?? (row.quota.account?.freePlan ? 'Gratuito confirmado' :
        row.accessMode === 'keyless-free' ? 'Acesso público' : 'Plano indisponível');
      const access = row.accessMode === 'keyless-free' ? 'Sem chave' :
        (label[row.authentication] ?? 'Acesso indisponível') + (row.hasCredential ? ' · salva' : '');
      const notes = [...new Set([row.reason, observation?.lastError].filter(Boolean))];
      const details = notes.length ? '<details class="provider-notes"><summary>' +
        (row.status === 'available' ? 'Ver ocorrência' : 'Ver motivo') + '</summary>' +
        notes.map(note => '<p>' + esc(note) + '</p>').join('') + '</details>' : '';
      const usage = meter(row.quota.daily, 'Dia') + meter(row.quota.monthly, 'Mês');
      return '<tr><td class="provider-name-cell"><div class="provider-identity"><span class="provider-symbol">' +
        providerIcon(Object.hasOwn(providerIcons, row.category) ? row.category : 'search') +
        '</span><div><strong>' + external(row.documentation, row.name) +
        '</strong><small>' + esc(label[row.category]) + '</small></div></div></td><td class="provider-status-cell">' +
        tag(row.status) + details + '</td><td class="provider-priority" data-column="Prioridade">' + esc(row.priority) +
        '</td><td class="provider-access" data-column="Acesso e plano">' + esc(access) + '<small>' + esc(plan) +
        '</small></td><td class="provider-usage" data-column="Consumo local">' +
        (usage || '<span class="provider-muted">' + esc(label[row.quota.state] ?? 'Indisponível') + '</span>') +
        '</td><td class="provider-latency" data-column="Latência">' +
        (observation?.latencyMs == null ? '—' : format(observation.latencyMs) + ' ms') +
        (observation?.timestamp ? '<small title="Última verificação">' + esc(date(observation.timestamp)) + '</small>' : '') +
        '</td><td class="provider-management"><div class="provider-actions">' +
        providerButton(row, 'edit', 'edit', 'Configurar') +
        providerButton(row, 'test', 'test', 'Testar conexão', !row.eligible) +
        providerButton(row, 'search', 'search', 'Pesquisar', !row.eligible) +
        providerButton(row, row.enabled ? 'disable' : 'enable', 'toggle', row.enabled ? 'Desabilitar' : 'Habilitar') +
        '</div></td></tr>';
    }).join('') || '<tr><td colspan="7" class="provider-empty">Nenhum provedor corresponde aos filtros.</td></tr>');
  }

  renderQuotas(target, providers) {
    const reading = (title, period) => {
      if (!period) return '';
      const { used, limit, remaining, resetAt, checkedAt } = period;
      const percent = used != null && limit > 0 ? Math.round(100 * used / limit) : null;
      return '<div class="quota-reading"><h4>' + title + '</h4><p>' + esc(used ?? '—') + ' usados · ' +
        esc(limit ?? '—') + ' de limite · ' + esc(remaining ?? '—') + ' restantes</p>' +
        (percent == null ? '' : '<progress max="100" value="' + Math.min(100, percent) + '" aria-label="' + title +
          '"></progress><small>' + percent + '% utilizado</small>') +
        '<small>Renovação ' + date(resetAt) + (checkedAt ? ' · consultada em ' + date(checkedAt) : '') + '</small></div>';
    };
    html(target, providers.map(row => '<article class="quota-card"><div class="quota-header"><h3>' + esc(row.name) + '</h3>' + tag(row.status) + '</div>' +
      ([row.quota.daily, row.quota.monthly].some(period => period?.limit != null)
        ? reading('Cota local diária', row.quota.daily?.limit != null ? row.quota.daily : null) +
          reading('Cota local mensal', row.quota.monthly?.limit != null ? row.quota.monthly : null)
        : '<p class="help-text">Cota local · ' + esc(this.quotaLine(row.quota)) + '</p>') +
      (row.quota.account ? reading('Saldo externo', row.quota.account) :
        row.canReadAccount ? '<p class="help-text">Saldo externo indisponível</p>' : '') +
      (target === 'quotasGrid' && row.canReadAccount
        ? action('Consultar saldo', 'data-account="' + esc(row.name) + '"') : '') + '</article>').join('') ||
      '<p class="help-text">Sem provedores cadastrados.</p>');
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
      id('modalOverlay').showModal();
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
    const originalLabel = button.innerHTML;
    button.textContent = 'Pesquisando…';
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
      text('searchJson', JSON.stringify(response, null, 2));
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
    } finally {
      button.innerHTML = originalLabel;
      button.disabled = false;
    }
  }

  async loadFallback() {
    const [{ order, effectiveOrder, skipped, lastSuccess }, { providers }] = await Promise.all([
      this.api('/admin/fallback?' + new URLSearchParams({ category: value('fallbackCategory') })), this.api('/providers'),
    ]);
    if (!this.fallbackChanged) this.fallbackOrder = order;
    this.providers = providers;
    html('fallbackEffective', effectiveOrder?.map(name => '<li>' + esc(name) + '</li>').join('') ||
      '<li>Nenhum provedor elegível</li>');
    text('fallbackLastSuccess', lastSuccess ? 'Último sucesso automático: ' + lastSuccess.provider + ' · ' +
      date(lastSuccess.timestamp) : 'Sem sucesso automático registrado no histórico.');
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
    const noRows = ['history', 'sources'].includes(route)
      ? '<tr><td class="empty-state" colspan="' + (route === 'history' ? 8 : 6) + '">Nenhum registro.</td></tr>'
      : '<p class="empty-state">Nenhum registro.</p>';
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
    if (route === 'sources') return '<tr><td><strong>' + external(row.url, row.title || row.url) + '</strong><small class="source-url">' +
      esc(row.url) + '</small>' + (row.quality ? '<details><summary>Evidências</summary><p>' +
        esc(label[row.quality.classification]) + ' · ' + esc(row.quality.score) + '/100 · ' +
        esc(row.usefulResults) + ' resultados úteis</p><p>Próxima verificação ' + date(row.nextCheck) +
        ' · intervalo ' + esc(row.monitoringMinutes) + ' min</p><ul>' + row.quality.reasons.map(reason =>
          '<li>' + esc(reason.detail) + ' · ' + esc(reason.value) + '/100</li>').join('') + '</ul></details>' : '') +
      '</td><td>' + esc(row.project) + '</td><td>' + esc(row.type) +
      '<small>' + (row.kind === 'source' ? 'Fonte permanente' : 'Conteúdo') + '</small></td><td>' +
      (row.score == null ? '—' : Math.round(row.score * 100) + '%') + '</td><td>' +
      tag(row.availability ?? 'unchecked') + (row.monitoringError ? '<small>' + esc(row.monitoringError) + '</small>' : '') +
      '</td><td>' + date(row.lastChecked) + (row.lastChanged ? '<small>Atualizada ' + date(row.lastChanged) + '</small>' : '') +
      '<small>Detectada ' + date(row.lastSeen) + '</small></td></tr>';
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
        (row.queries.length ? '<details><summary>Consultas configuradas</summary><ul>' +
          row.queries.map(query => '<li>' + esc(query) + '</li>').join('') + '</ul></details>' : '') +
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
  }

  async loadConsumers() {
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
