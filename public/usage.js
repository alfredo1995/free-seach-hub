const usageTerms = {
  monitored: 'Monitorado', partial: 'Parcial', unavailable: 'Indisponível', operational: 'Operacional', disabled: 'Desativado',
  near: 'Próximo do limite', exhausted: 'Esgotado', 'awaiting-renewal': 'Aguardando nova coleta', error: 'Falha de coleta',
  official: 'Oficial', internal: 'Medição interna', estimate: 'Estimativa', manual: 'Registro manual',
  high: 'Alta', medium: 'Média', low: 'Baixa', unknown: 'Desconhecido',
  point: 'Instantâneo', minute: 'Por minuto', hour: 'Horária', day: 'Diária', week: 'Semanal', month: 'Mensal',
  rolling: 'Janela móvel', nonrenewing: 'Sem renovação', promotional: 'Promocional',
  'infrastructure-free': 'Infraestrutura gratuita', 'api-free': 'API gratuita', 'recurring-credit': 'Crédito recorrente',
  subscription: 'Assinatura', usage: 'Por utilização', additional: 'Custo adicional',
  'project-operation': 'Operação do projeto', 'development-subscription': 'Ferramenta de desenvolvimento',
  threshold: 'Limiar atingido', exhaustion: 'Cota esgotada', renewal: 'Renovação observada', charge: 'Cobrança registrada',
  'plan-change': 'Mudança de plano', 'limit-change': 'Alteração de limite', 'sync-failure': 'Falha de sincronização',
  anomaly: 'Crescimento anormal', cron: 'Cron do Worker', local: 'Agendador local',
  monitoring: 'Monitoramento', recommendation: 'Recomendação', automatic: 'Automático',
};
const usageWindows = ['unknown', 'point', 'minute', 'hour', 'day', 'week', 'month', 'rolling', 'nonrenewing', 'promotional'];
const usageBilling = ['unknown', 'infrastructure-free', 'api-free', 'recurring-credit', 'promotional', 'subscription', 'usage', 'additional'];
const usageModes = ['monitoring', 'recommendation', 'automatic'];
const usageNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const valueText = value => typeof value === 'number' ? usageNumber.format(value) : '—';
const entriesText = value => Object.entries(value ?? {}).map(([currency, amount]) => currency + ' ' + valueText(amount)).join(' · ') || 'Indisponível';
const term = value => esc(usageTerms[value] ?? value ?? 'Indisponível');
const usageOption = (value, title, selected = '') => '<option value="' + esc(value) + '"' + (value === selected ? ' selected' : '') + '>' + esc(title) + '</option>';
const optionsFor = (options, selected) => options.map(value => usageOption(value, usageTerms[value] ?? value, selected)).join('');
const badgeUsage = value => '<span class="usage-status" data-status="' + esc(value) + '">' + term(value) + '</span>';
const usageButton = (action, caption, value = '', primary = false) => '<button type="button" class="btn btn-sm btn-' +
  (primary ? 'primary' : 'secondary') + '" data-usage-action="' + esc(action) + '" data-value="' + esc(value) + '">' + esc(caption) + '</button>';
const usageCard = (heading, content, action = '') => '<div class="card usage-card"><div class="card-header"><h2>' + esc(heading) +
  '</h2>' + action + '</div><div class="usage-body">' + content + '</div></div>';
const usageTable = (headers, rows, empty = 'Nenhum registro disponível.') => rows.length
  ? '<div class="usage-scroll" tabindex="0" role="region" aria-label="' + esc(headers.join(', ')) + '"><table class="usage-table"><thead><tr>' +
    headers.map(cell => '<th scope="col">' + esc(cell) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + row.map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>'
  : '<p class="usage-empty">' + esc(empty) + '</p>';

function usageField(label, name, value = '', config = '') {
  return '<label><span>' + esc(label) + '</span><input name="' + esc(name) + '" value="' + esc(value) + '" ' + config + '></label>';
}
function usageSelect(label, name, options, config = '') {
  return '<label><span>' + esc(label) + '</span><select name="' + esc(name) + '" ' + config + '>' + options + '</select></label>';
}
function usageCheckbox(label, name, checked = false) {
  return '<label class="usage-check"><input type="checkbox" name="' + esc(name) + '"' + (checked ? ' checked' : '') +
    '> <span>' + esc(label) + '</span></label>';
}
const usageDate = (value, timeZone = 'America/Sao_Paulo') => value
  ? esc(new Date(value).toLocaleString('pt-BR', { timeZone, timeZoneName: 'short' })) : '—';
const usageLinks = (project) => [project.repository && external(project.repository, 'Repositório'),
  project.production && external(project.production, 'Produção')].filter(Boolean).join(' · ');
const countDown = date => {
  const minutes = Math.ceil((Date.parse(date) - Date.now()) / 60000);
  if (minutes <= 0) return 'Aguardando coleta';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes % 1440 / 60);
  return [days ? days + ' d' : '', hours ? hours + ' h' : '', minutes % 60 + ' min'].filter(Boolean).join(' ');
};

class UsagePanel {
  constructor(panel) {
    this.panel = panel;
    this.filters = {};
    this.catalog = new Map();
    this.projectNames = new Map();
  }

  api(path, options) { return this.panel.api('/usage/' + path, options); }
  get root() { return id(this.view === 'projects' ? 'usageProjectContent' : 'view-usage-' + this.view); }
  display(content) { this.root.innerHTML = content; }
  projectLabel(project) { return project ? esc(this.projectNames.get(project) ?? project) : 'Compartilhado'; }
  serviceLabel(service) { return esc(this.catalog.get(service) ?? service); }
  filter(path = this.view, values = {}) {
    return path + '?' + new URLSearchParams({ limit: 25, ...this.filters[this.view], ...values });
  }
  operation(action) { return this.panel.handle(action); }

  async load(view) {
    this.view = view;
    const root = this.root;
    const [projects, services] = await Promise.all([this.api('projects?limit=100'), this.api('services?limit=100')]);
    if (root !== this.root) return;
    this.projects = projects.items;
    this.services = services.items;
    this.projectNames = new Map(projects.items.map(row => [row.id, row.name]));
    this.catalog = new Map(services.items.map(row => [row.id, row.name]));
    root.onclick = event => {
      const button = event.target.closest('[data-usage-action]');
      if (button) void this.operation(() => this.action(button.dataset.usageAction, button.dataset.value, button));
    };
    root.onchange = event => {
      const control = event.target.closest('[data-usage-filter]');
      if (!control) return;
      const patch = { ...this.filters[view], page: 1 };
      if (control.value) patch[control.name] = control.value;
      else delete patch[control.name];
      this.filters[view] = patch;
      void this.operation(() => this.render(view));
    };
    await this.render(view);
  }

  async render(view) {
    let content;
    if (view === 'overview') {
      const [summary, rows] = await Promise.all([this.api('overview'), this.api(this.filter('quotas'))]);
      content = this.overview(summary, rows);
    }
    if (view === 'services') content = this.serviceList(await this.api(this.filter()));
    if (view === 'projects') content = this.projectList(await this.api(this.filter()));
    if (view === 'renewals') content = this.renewals(await this.api(this.filter()));
    if (view === 'history') content = this.historyPage(await this.api(this.filter()));
    if (view === 'alerts') {
      const [rows, notifications] = await Promise.all([this.api(this.filter()), this.api('notifications')]);
      content = this.alertPage(rows, notifications);
    }
    if (view === 'billing') content = this.billing(await this.api(this.filter()));
    if (view === 'optimizer') content = this.optimizer(await this.api('optimizer'));
    if (view !== this.view) return;
    this.display(content);
    this.bindSettings();
  }

  pages(result, action = 'page') {
    const total = Math.max(1, Math.ceil(result.total / result.limit));
    return '<div class="usage-pages">' + (result.page > 1 ? usageButton(action, 'Anterior', result.page - 1) : '') +
      '<span>Página ' + valueText(result.page) + ' de ' + valueText(total) + ' · ' + valueText(result.total) + ' registros</span>' +
      (result.page < total ? usageButton(action, 'Próxima', result.page + 1) : '') + '</div>';
  }

  filtersFor({ window = false, period = false, billing = false } = {}) {
    const current = this.filters[this.view] ?? {};
    const values = [
      usageSelect('Serviço', 'service', usageOption('', 'Todos os serviços') +
        this.services.map(row => usageOption(row.id, row.name, current.service)).join(''), 'data-usage-filter'),
      usageSelect('Projeto', 'project', usageOption('', 'Todos os projetos') +
        this.projects.map(row => usageOption(row.id, row.name, current.project)).join(''), 'data-usage-filter'),
    ];
    if (window) values.push(usageSelect('Janela', 'window', usageOption('', 'Todas as janelas') +
      optionsFor(usageWindows.filter(row => row !== 'point'), current.window), 'data-usage-filter'));
    if (period) values.push(usageSelect('Período', 'period', optionsFor(['day', 'week', 'month'], current.period ?? 'day'), 'data-usage-filter'));
    if (billing) values.push(usageSelect('Classificação', 'billing', usageOption('', 'Todas') +
      optionsFor(usageBilling, current.billing), 'data-usage-filter'));
    return '<div class="usage-filters">' + values.join('') + '</div>';
  }

  overview(summary, quotas) {
    const cards = [
      ['Serviços', summary.services, summary.operational + ' operacionais'],
      ['Projetos', summary.projects],
      ['Cotas críticas', summary.near, summary.exhausted + ' serviços com cota esgotada'],
      ['Sem telemetria', summary.noTelemetry, summary.partial + ' serviços com cobertura parcial'],
    ];
    return '<div class="usage-stats">' + cards.map(([caption, value, note]) => '<div class="card usage-stat"><span>' + esc(caption) +
      '</span><strong>' + valueText(value) + '</strong>' + (note ? '<small>' + esc(note) + '</small>' : '') + '</div>').join('') + '</div>' +
      '<div class="usage-summary"><div><strong>' + valueText(summary.free) + '</strong> serviços com política gratuita identificada · <strong>' +
      valueText(summary.paid) + '</strong> com política paga identificada</div><div>Custo registrado no mês <strong>' +
      esc(entriesText(summary.billing)) + '</strong></div><div>Última sincronização ' + usageDate(summary.lastSync) + '</div></div>' +
      usageCard('Cotas por recurso', this.filtersFor() + this.quotaTable(quotas.items) + this.pages(quotas), usageButton('sync', 'Sincronizar agora', '', true)) +
      usageCard('Sincronizações recentes', usageTable(['Horário de Brasília', 'Agendamento', 'Leituras coletadas', 'Indisponíveis ou com falha'],
        summary.recentCycles.slice(0, 8).map(row => [usageDate(row.at), term(row.trigger),
          row.collected.map(id => this.serviceLabel(id)).join(', ') || '—',
          [...row.failed, ...(row.unavailable ?? [])].map(id => this.serviceLabel(id)).join(', ') || '—'])));
  }

  quotaTable(rows) {
    return usageTable(['Serviço', 'Projeto', 'Recurso', 'Limite', 'Consumido', 'Disponível', 'Uso', 'Renovação', 'Estado'],
      rows.map(row => {
        const percent = row.percent == null || row.stale ? null : row.percent;
        const color = ['green', 'yellow', 'orange', 'red'].includes(row.color) && percent !== null ? row.color : 'gray';
        const progress = percent === null ? '—' : '<progress class="usage-progress ' + color + '" max="100" value="' +
          Math.min(100, Math.max(0, percent)) + '" aria-label="' + esc(row.label) + '"></progress>' + valueText(percent) + '%';
        return [row.service ? usageButton('service', row.serviceName ?? this.catalog.get(row.service) ?? row.service, row.service) : '—',
          this.projectLabel(row.project), '<strong>' + esc(row.label) + '</strong><small>' + esc(row.unit) + ' · ' +
          term(row.source) + ' · ' + term(row.window) + '</small>', valueText(row.limit) +
          (row.operatingLimit != null ? '<small>Operacional ' + valueText(row.operatingLimit) + '</small>' : ''),
          valueText(row.used), valueText(row.available), progress, usageDate(row.resetAt),
          badgeUsage(row.stale ? 'awaiting-renewal' : row.status)];
      }));
  }

  serviceList(rows) {
    return usageCard('Inventário de serviços', this.filtersFor({ billing: true }) +
      usageTable(['Serviço', 'Categoria', 'Projetos', 'Telemetria', 'Última coleta válida', 'Plano'], rows.items.map(row => [
        usageButton('service', row.name, row.id), esc(row.category), row.projects.map(id => this.projectLabel(id)).join(', ') || '—',
        badgeUsage(row.coverage) + '<small>' + term(row.state) + '</small>', usageDate(row.sync?.lastSuccess), esc(row.plan ?? 'Indisponível'),
      ])) + this.pages(rows), usageButton('new-service', 'Cadastrar serviço', '', true));
  }

  projectList(rows) {
    return usageCard('Projetos monitorados', usageTable(['Projeto', 'Integrações', 'Endereços'], rows.items.map(row => [
      usageButton('project', row.name, row.id), valueText(this.services.filter(service => service.projects.includes(row.id)).length), usageLinks(row) || '—',
    ])) + this.pages(rows), usageButton('new-project', 'Cadastrar projeto', '', true));
  }

  renewals(rows) {
    return usageCard('Calendário de renovações', this.filtersFor({ window: true }) +
      usageTable(['Serviço e recurso', 'Projeto', 'Janela', 'Brasília', 'UTC', 'Falta', 'Saldo / limite'],
        rows.items.map(row => [usageButton('service', row.serviceName, row.service) + '<small>' + esc(row.label) + '</small>',
          this.projectLabel(row.project), term(row.window), usageDate(row.resetAt), usageDate(row.resetAt, 'UTC'),
          row.resetAt ? '<span data-renewal="' + esc(row.resetAt) + '">' + esc(countDown(row.resetAt)) + '</span>' : '—',
          valueText(row.available) + ' / ' + valueText(row.limit) + '<small>' + esc(row.unit) + '</small>'])) + this.pages(rows));
  }

  historyTable(items) {
    return usageTable(['Período', 'Serviço', 'Projeto', 'Recurso', 'Última leitura', 'Variação observada', 'Origem'],
      items.map(({ date, service, reading, observedChange }) => [esc(date), this.serviceLabel(service), this.projectLabel(reading.project),
        esc(reading.label) + '<small>' + esc(reading.unit) + ' · ' + term(reading.window) + '</small>',
        valueText(reading.used ?? reading.remaining), valueText(observedChange), term(reading.source)]));
  }
  historyPage(rows) {
    return usageCard('Histórico de consumo', this.filtersFor({ period: true }) + this.historyTable(rows.items) + this.pages(rows));
  }
  forecastTable(items) {
    return usageTable(['Recurso', 'Projeto', 'Ritmo', 'Até a renovação', 'Esgotamento estimado', 'Capacidade restante'], items.map(({ reading, projection }) => [
      esc(reading.label) + '<small>' + esc(reading.unit) + ' · ' + term(reading.window) + '</small>', this.projectLabel(reading.project),
      projection ? valueText(projection.perHour) + '/h · ' + valueText(projection.perDay) + '/dia · ' +
        valueText(projection.perWeek) + '/semana<small>' + valueText(projection.sampleIntervals) + ' intervalos observados' +
        (projection.trendPercent == null ? '' : ' · Tendência ' + valueText(projection.trendPercent) + '%') + '</small>'
        : 'Histórico insuficiente',
      projection ? valueText(projection.untilReset) : '—', usageDate(projection?.exhaustedAt) +
        (projection?.probability == null ? '' : '<small>Probabilidade estimada ' + valueText(projection.probability * 100) + '%</small>'),
      projection?.remainingHours == null ? '—' : valueText(projection.remainingHours) + ' h',
    ]));
  }
  alertTable(items) {
    return usageTable(['Horário', 'Serviço', 'Projeto', 'Evento', 'Detalhe'], items.map(row => [
      usageDate(row.at), this.serviceLabel(row.service), this.projectLabel(row.project), term(row.kind), esc(row.detail),
    ]));
  }
  alertPage(rows, notifications) {
    const channels = { webhook: 'Webhook', telegram: 'Telegram' };
    const status = notifications.state === 'unavailable' ? 'Status dos canais indisponível.'
      : notifications.channels.map(name => channels[name]).join(' · ') || 'Nenhum canal externo configurado.';
    return usageCard('Alertas do monitoramento', '<p class="usage-empty">' + esc(status) + '</p>' +
      this.filtersFor() + this.alertTable(rows.items) + this.pages(rows));
  }
  billing(data) {
    return usageCard('Custos registrados no mês', '<p class="usage-total">' + esc(entriesText(data.totals)) + '</p>' +
      usageTable(['Serviço', 'Projeto', 'Valor', 'Origem', 'Período'], data.costs.items.map(row => [
        this.serviceLabel(row.service), this.projectLabel(row.project), valueText(row.used) + ' ' + esc(row.unit), term(row.source), usageDate(row.periodStart),
      ]), 'Nenhuma cobrança com valor e período disponíveis.')) +
      usageCard('Planos e políticas de cobrança', this.filtersFor() + usageTable(['Serviço', 'Plano', 'Política', 'Área'],
        data.plans.items.map(row => [this.serviceLabel(row.service), esc(row.plan ?? 'Indisponível'), term(row.classification), term(row.area)])) +
        this.pages(data.plans));
  }

  optimizer({ settings, recommendations }) {
    return usageCard('Modo de operação',
      '<form class="usage-form" data-usage-settings><div class="usage-filters">' +
      usageSelect('Modo', 'mode', optionsFor(usageModes, settings.mode)) +
      usageField('Reserva para operações prioritárias (%)', 'reservePercent', settings.reservePercent, 'type="number" min="0" max="50" required') +
      usageField('Cores (%)', 'colors', settings.colors.join(', '), 'required') +
      usageField('Alertas (%)', 'thresholds', settings.thresholds.join(', ')) + '</div><div class="usage-checks">' +
      usageCheckbox('Priorizar provedores com saldo observado', 'prioritizeProviders', settings.prioritizeProviders) +
      usageCheckbox('Reaproveitar cache na descoberta agendada', 'reuseDiscoveryCache', settings.reuseDiscoveryCache) +
      usageCheckbox('Aumentar o intervalo de descoberta após ciclos improdutivos', 'slowDiscovery', settings.slowDiscovery) +
      usageCheckbox('Espaçar coletas de recursos em situação normal', 'reduceCollection', settings.reduceCollection) +
      '</div><button class="btn btn-primary" type="submit">Salvar configuração</button></form>') +
      usageCard('Oportunidades por recurso', settings.mode === 'monitoring' ? '<p class="usage-empty">Ative o modo Recomendação para visualizar sugestões.</p>'
        : usageTable(['Serviço', 'Recurso', 'Projeto', 'Ação'], recommendations.map(row => [
          this.serviceLabel(row.service), esc(row.label), this.projectLabel(row.project), esc(row.action),
        ])));
  }

  bindSettings() {
    const form = this.root.querySelector('[data-usage-settings]');
    if (!form) return;
    form.onsubmit = event => {
      event.preventDefault();
      const values = new FormData(form);
      const body = { mode: values.get('mode'), reservePercent: Number(values.get('reservePercent')),
        colors: this.numbers(values.get('colors')), thresholds: this.numbers(values.get('thresholds')) };
      for (const field of ['prioritizeProviders', 'reuseDiscoveryCache', 'slowDiscovery', 'reduceCollection']) body[field] = values.has(field);
      void this.operation(async () => {
        await this.api('settings', { method: 'PUT', body });
        this.panel.toast('Configuração salva');
        await this.render('optimizer');
      });
    };
  }

  numbers(value) { return String(value ?? '').split(',').map(item => item.trim()).filter(Boolean).map(Number); }

  async action(action, value, button) {
    if (action === 'page') {
      this.filters[this.view] = { ...this.filters[this.view], page: Number(value) };
      await this.render(this.view);
    }
    if (action === 'sync') {
      button.disabled = true;
      try {
        const result = await this.api('sync', { method: 'POST', body: value ? { service: value } : {}, timeout: 35000 });
        this.panel.toast(result.collected.length ? 'Coleta concluída' : 'Nenhum coletor com janela vencida');
        if (value) await this.showService(value);
        else await this.render(this.view);
      } finally { button.disabled = false; }
    }
    if (action === 'service') await this.showService(value);
    if (action === 'project') await this.showProject(value);
    if (action === 'back') await this.render(this.view);
    if (action === 'new-project') this.projectForm();
    if (action === 'edit-project') this.projectForm(this.projects.find(row => row.id === value));
    if (action === 'new-service') await this.serviceForm();
    if (action === 'edit-service') await this.serviceForm(this.services.find(row => row.id === value));
    if (action === 'record') this.eventForm(this.services.find(row => row.id === value));
    if (action === 'add-metric') this.root.querySelector('[data-metrics]').insertAdjacentHTML('beforeend', this.metricForm());
    if (action === 'remove-metric') button.closest('fieldset').remove();
  }

  async showService(service, period = 'day', page = 1) {
    const view = this.view;
    const result = await this.api('services/' + encodeURIComponent(service) + '?' + new URLSearchParams({ period, page, limit: 25 }));
    if (view !== this.view) return;
    const row = result.service;
    const overview = '<dl class="usage-details">' + [
      ['Plano', esc(row.plan ?? 'Indisponível')], ['Conta', esc(row.account ?? 'Indisponível')], ['Cobertura', badgeUsage(row.coverage)],
      ['Integração', badgeUsage(row.state)], ['Política de cobrança', term(row.billing)],
      ['Projetos', row.projects.map(id => this.projectLabel(id)).join(', ') || '—'],
      ['Última leitura válida', usageDate(row.sync?.lastSuccess)], ['Origem da coleta', esc(row.adapterLabel ?? '—')],
    ].map(([name, text]) => '<div><dt>' + esc(name) + '</dt><dd>' + text + '</dd></div>').join('') + '</dl>' +
      (row.note ? '<p>' + esc(row.note) + '</p>' : '') + (row.sync?.detail ? '<p>' + esc(row.sync.detail) + '</p>' : '') +
      external(row.url, 'Painel ou documentação oficial');
    const actions = '<div class="usage-actions">' + usageButton('back', 'Voltar') + usageButton('edit-service', 'Editar', service) +
      (row.metrics?.length ? usageButton('record', 'Registrar leitura', service) : '') + usageButton('sync', 'Sincronizar', service) + '</div>';
    this.display(usageCard(row.name, overview, actions) + usageCard('Recursos e cotas',
      this.quotaTable(row.quotas.map(quota => ({ ...quota, service, serviceName: row.name }))) +
      usageTable(['Recurso', 'Atualização', 'Origem', 'Confiabilidade'], row.quotas.map(item => [
        esc(item.label), usageDate(item.observedAt), esc(item.evidence), term(item.confidence),
      ]))) + usageCard('Projeções', this.forecastTable(result.forecast.items)) + this.detailHistory(result.history, period) +
      usageCard('Alertas do serviço', this.alertTable(result.alerts.items)));
    this.bindDetailHistory((next, index) => this.showService(service, next, index), period);
  }

  async showProject(project, period = 'day', page = 1) {
    const view = this.view;
    const [result, optimizer] = await Promise.all([
      this.api('projects/' + encodeURIComponent(project) + '?' + new URLSearchParams({ period, page, limit: 25 })), this.api('optimizer'),
    ]);
    if (view !== this.view) return;
    this.display(usageCard(result.project.name, '<p>' + usageLinks(result.project) + '</p><p>Custo registrado do projeto <strong>' +
      esc(entriesText(result.billing.totals)) + '</strong></p>', '<div class="usage-actions">' + usageButton('back', 'Voltar') +
      usageButton('edit-project', 'Editar', project) + '</div>') + usageCard('Tecnologias vinculadas',
      usageTable(['Serviço', 'Categoria', 'Telemetria'], result.services.items.map(row => [
        usageButton('service', row.name, row.id), esc(row.category), badgeUsage(row.coverage),
      ]))) + usageCard('Cotas e recursos', this.quotaTable(result.services.items.flatMap(service =>
      service.quotas.map(row => ({ ...row, service: service.id, serviceName: service.name }))))) +
      usageCard('Projeções', this.forecastTable(result.forecast.items)) + this.detailHistory(result.history, period) +
      usageCard('Recomendações', usageTable(['Serviço', 'Recurso', 'Ação'],
        optimizer.settings.mode === 'monitoring' ? [] : optimizer.recommendations.filter(row => row.project === project)
          .map(row => [this.serviceLabel(row.service), esc(row.label), esc(row.action)]))));
    this.bindDetailHistory((next, index) => this.showProject(project, next, index), period);
  }

  detailHistory(history, period) {
    return usageCard('Histórico', '<div class="usage-filters">' +
      usageSelect('Período', 'detail-period', optionsFor(['day', 'week', 'month'], period)) + '</div>' +
      this.historyTable(history.items) + this.pages(history, 'detail-page'));
  }
  bindDetailHistory(load, period) {
    this.root.querySelector('[name="detail-period"]').onchange = event => void this.operation(() => load(event.target.value, 1));
    for (const button of this.root.querySelectorAll('[data-usage-action="detail-page"]')) {
      button.onclick = () => void this.operation(() => load(period, Number(button.dataset.value)));
    }
  }

  projectForm(project = {}) {
    this.display(usageCard(project.id ? 'Editar projeto' : 'Cadastrar projeto', '<form class="usage-form" data-form="project">' +
      '<div class="usage-filters">' + usageField('Identificador', 'id', project.id, 'required pattern="[a-z0-9][a-z0-9\\-]{0,63}" ' + (project.id ? 'readonly' : '')) +
      usageField('Nome', 'name', project.name, 'required maxlength="100"') + usageField('Repositório HTTPS', 'repository', project.repository, 'type="url"') +
      usageField('Produção HTTPS', 'production', project.production, 'type="url"') +
      usageField('Identificador do consumidor do Hub', 'consumer', project.consumer, project.consumer ? 'readonly' : '') +
      '</div><button type="submit" class="btn btn-primary">Salvar projeto</button></form>', usageButton('back', 'Voltar')));
    this.submit('project', async form => {
      const body = Object.fromEntries([...new FormData(form)].filter(([, value]) => value));
      await this.api('projects', { method: 'PUT', body });
      this.panel.toast('Projeto salvo');
      await this.load(this.view);
    });
  }

  metricForm(metric = {}) {
    return '<fieldset><legend>Recurso</legend><div class="usage-filters">' +
      usageField('Identificador', 'metric-id', metric.id, 'required pattern="[a-z0-9][a-z0-9\\-]{0,63}"') +
      usageField('Nome', 'metric-label', metric.label, 'required') + usageField('Unidade', 'metric-unit', metric.unit, 'required') +
      usageSelect('Tipo', 'metric-kind', ['counter', 'gauge', 'balance', 'cost'].map((kind, i) =>
        usageOption(kind, ['Contador', 'Valor instantâneo', 'Saldo', 'Cobrança'][i], metric.kind)).join('')) +
      usageSelect('Janela', 'metric-window', optionsFor(usageWindows, metric.window)) +
      usageField('Limite cadastrado', 'metric-limit', metric.limit, 'type="number" min="0.000001" step="any"') +
      usageField('Limite operacional', 'metric-operatingLimit', metric.operatingLimit, 'type="number" min="0.000001" step="any"') +
      usageField('Renovação exata (ISO 8601)', 'metric-resetAt', metric.resetAt, 'placeholder="2027-01-01T03:00:00Z"') +
      '</div>' + usageButton('remove-metric', 'Remover recurso') + '</fieldset>';
  }

  async serviceForm(service = {}) {
    const view = this.view;
    const { adapters } = await this.api('adapters');
    if (view !== this.view) return;
    const locked = service.id && !['manual', 'events'].includes(service.adapter);
    this.display(usageCard(service.id ? 'Editar serviço' : 'Cadastrar serviço', '<form class="usage-form" data-form="service">' +
      '<div class="usage-filters">' + usageField('Identificador', 'id', service.id, 'required pattern="[a-z0-9][a-z0-9\\-]{0,63}" ' + (service.id ? 'readonly' : '')) +
      usageField('Nome', 'name', service.name, 'required') + usageField('Categoria', 'category', service.category, 'required') +
      usageField('Página oficial HTTPS', 'url', service.url, 'type="url" required') +
      usageSelect('Adaptador', 'adapter', adapters.map(row => usageOption(row.id, row.label, service.adapter ?? 'manual')).join(''), locked ? 'disabled' : '') +
      usageSelect('Autenticação', 'authentication', [['none', 'Sem credencial'], ['bearer', 'Token de leitura'], ['existing', 'Configuração do Hub'],
        ['project-key', 'Chave do projeto']].map(([value, label]) => usageOption(value, label, service.authentication)).join('')) +
      usageField('Identificador do alvo no provedor', 'target', service.target, locked ? 'readonly' : '') +
      usageField('Conta (rótulo)', 'account', service.account) + usageField('Plano', 'plan', service.plan) +
      usageSelect('Política de cobrança', 'billing', optionsFor(usageBilling, service.billing)) +
      usageSelect('Área', 'billingArea', optionsFor(['project-operation', 'development-subscription'], service.billingArea)) +
      usageField('Intervalo de coleta (minutos)', 'intervalMinutes', service.intervalMinutes ?? 60, 'type="number" min="' +
        (service.adapter === 'hub-runtime' ? '1' : '5') + '" max="1440" required') +
      usageField('Alertas (%)', 'thresholds', service.thresholds?.join(', ')) +
      usageField('Observações', 'note', service.note, 'maxlength="400"') + '</div>' +
      '<fieldset><legend>Projetos vinculados</legend><div class="usage-checks">' +
      this.projects.map(row => usageCheckbox(row.name, 'project-' + row.id, service.projects?.includes(row.id))).join('') + '</div></fieldset>' +
      '<div class="usage-metrics-editor" data-metrics>' + (service.metrics ?? []).map(row => this.metricForm(row)).join('') + '</div>' +
      '<div class="usage-actions">' + usageButton('add-metric', 'Adicionar recurso') + usageCheckbox('Coleta habilitada', 'enabled', service.enabled ?? true) +
      '</div><button type="submit" class="btn btn-primary">Salvar serviço</button></form>', usageButton('back', 'Voltar')));
    this.submit('service', async form => {
      const values = new FormData(form);
      const body = Object.fromEntries(['id', 'name', 'category', 'url', 'authentication', 'target', 'account', 'plan', 'billing', 'billingArea', 'note']
        .map(key => [key, values.get(key)]).filter(([, value]) => value));
      body.adapter = locked ? service.adapter : values.get('adapter');
      body.enabled = values.has('enabled');
      body.intervalMinutes = Number(values.get('intervalMinutes'));
      if (values.get('thresholds').trim()) body.thresholds = this.numbers(values.get('thresholds'));
      body.projects = this.projects.filter(project => values.has('project-' + project.id)).map(row => row.id);
      body.metrics = [...form.querySelector('[data-metrics]').children].map(fieldset => {
        const metric = {};
        for (const control of fieldset.querySelectorAll('[name]')) {
          if (control.value) metric[control.name.slice(7)] = control.type === 'number' ? Number(control.value) : control.value;
        }
        return metric;
      });
      await this.api('services', { method: 'PUT', body });
      this.panel.toast('Serviço salvo');
      await this.load(this.view);
    });
  }

  eventForm(service) {
    if (!service?.metrics?.length) return;
    const eventId = crypto.randomUUID();
    this.display(usageCard('Registrar leitura · ' + service.name, '<form class="usage-form" data-form="event"><div class="usage-filters">' +
      usageSelect('Recurso', 'metric', service.metrics.map(row => usageOption(row.id, row.label)).join('')) +
      usageSelect('Projeto', 'project', usageOption('', 'Compartilhado pela conta') +
        this.projects.filter(row => service.projects.includes(row.id)).map(row => usageOption(row.id, row.name)).join('')) +
      usageField('Consumido ou valor registrado', 'used', '', 'type="number" min="0" step="any"') +
      usageField('Saldo', 'remaining', '', 'type="number" min="0" step="any"') +
      usageField('Limite', 'limit', '', 'type="number" min="0.000001" step="any"') +
      usageField('Início do ciclo (ISO 8601)', 'periodStart') + usageField('Renovação (ISO 8601)', 'resetAt') + '</div>' +
      usageCheckbox('Valor estimado', 'estimate') + '<button class="btn btn-primary" type="submit">Registrar leitura</button></form>',
    usageButton('service', 'Voltar ao serviço', service.id)));
    this.submit('event', async form => {
      const values = new FormData(form);
      const body = { id: eventId, service: service.id, metric: values.get('metric'), estimate: values.has('estimate') };
      for (const name of ['project', 'periodStart', 'resetAt']) if (values.get(name)) body[name] = values.get(name);
      for (const name of ['used', 'remaining', 'limit']) if (values.get(name)) body[name] = Number(values.get(name));
      await this.api('events', { method: 'POST', body });
      this.panel.toast('Leitura registrada');
      await this.showService(service.id);
    });
  }

  submit(name, action) {
    const form = this.root.querySelector('[data-form="' + name + '"]');
    form.onsubmit = event => {
      event.preventDefault();
      void this.operation(async () => {
        const button = form.querySelector('[type=submit]');
        button.disabled = true;
        try { await action(form); } finally { button.disabled = false; }
      });
    };
  }
}

setInterval(() => {
  for (const element of document.querySelectorAll('[data-renewal]')) element.textContent = countDown(element.dataset.renewal);
}, 15000);
