const id = name => document.getElementById(name);
const projectForm = id('accountProject');
const lists = ['categories', 'keywords', 'negativeKeywords', 'relatedTerms', 'languages', 'regions', 'preferredDomains', 'excludedDomains'];
const dimensions = {
  relevance: 'Relevância', availability: 'Disponibilidade', activity: 'Atividade', content: 'Conteúdo',
  freshness: 'Atualidade', acceptance: 'Aproveitamento', uniqueness: 'Duplicidade', stability: 'Estabilidade',
};
for (const [dimension, label] of Object.entries(dimensions)) {
  const field = document.createElement('label');
  const input = document.createElement('input');
  input.name = 'weight-' + dimension;
  input.type = 'number';
  input.min = '0';
  input.max = '100';
  input.placeholder = 'Padrão do Hub';
  field.append(label, input);
  id('accountWeights').append(field);
}
const toList = value => value.split(',').map(item => item.trim()).filter(Boolean);
const localDate = value => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

function status(message) {
  id('accountStatus').textContent = message;
}

async function api(path, body, method = 'GET') {
  const response = await fetch(path, {
    method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 401) {
    location.assign('/login');
    throw new Error('Entre na sua conta de projeto.');
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.issues?.[0]?.message || data.message || 'Não foi possível concluir a solicitação.');
  return data;
}

const SOURCES_PAGE_SIZE = 25;
let sourcesState = { projectId: null, page: 0, total: 0 };

function sourceLink(source) {
  const link = document.createElement('a');
  link.href = source.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = source.title || source.url;
  return link;
}

function sourceMeta(source) {
  const bits = [];
  if (typeof source.quality?.score === 'number') bits.push(`score ${Math.round(source.quality.score)}`);
  if (source.quality?.classification) bits.push(source.quality.classification);
  if (source.lastSeen) bits.push(localDate(source.lastSeen));
  return bits.join(' · ');
}

function sourceRow(source) {
  const row = document.createElement('tr');
  const cell = document.createElement('td');
  cell.append(sourceLink(source));
  try {
    const domain = document.createElement('div');
    domain.className = 'help-text';
    domain.textContent = new URL(source.url).hostname;
    cell.append(domain);
  } catch { /* URL inválida: mantém apenas o título */ }
  row.append(cell);
  const score = document.createElement('td');
  const badge = document.createElement('span');
  badge.className = 'badge ' + (source.quality?.classification === 'excellent' ? 'success' : source.quality?.classification === 'relevant' ? '' : 'warning');
  badge.textContent = typeof source.quality?.score === 'number' ? Math.round(source.quality.score) : '—';
  score.append(badge);
  row.append(score);
  const classification = document.createElement('td');
  classification.textContent = source.quality?.classification || '—';
  row.append(classification);
  const seen = document.createElement('td');
  seen.textContent = source.lastSeen ? localDate(source.lastSeen) : '—';
  row.append(seen);
  return row;
}

async function loadSources(projectId, append = false) {
  const summary = id('accountSourcesSummary');
  const recentSummary = id('accountRecentSummary');
  const table = id('accountSourcesTable');
  const recent = id('accountRecentSources');
  const more = id('accountSourcesMore');
  if (!projectId) {
    sourcesState = { projectId: null, page: 0, total: 0 };
    const text = 'Nenhum projeto de descoberta vinculado a esta conta ainda.';
    summary.textContent = text;
    recentSummary.textContent = text;
    table.replaceChildren();
    recent.replaceChildren();
    more.hidden = true;
    return;
  }
  try {
    const page = append ? sourcesState.page + 1 : 1;
    const data = await api(`/api/sources?project=${encodeURIComponent(projectId)}&page=${page}&limit=${SOURCES_PAGE_SIZE}&sort=recent`);
    sourcesState = { projectId, page, total: data.total };
    const text = data.total
      ? `${data.total} ${data.total === 1 ? 'fonte descoberta' : 'fontes descobertas'}`
      : 'Nenhuma fonte descoberta ainda para este projeto.';
    summary.textContent = append ? text : `${text}${data.total ? ' · exibindo as mais recentes' : ''}`;
    recentSummary.textContent = text;
    if (!append) {
      table.replaceChildren();
      recent.replaceChildren();
    }
    if (!data.items.length && !append) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 4;
      cell.textContent = text;
      row.append(cell);
      table.append(row);
    }
    let recentCount = recent.children.length;
    for (const source of data.items) {
      table.append(sourceRow(source));
      if (!append && recentCount < 5) {
        const item = document.createElement('li');
        item.append(sourceLink(source));
        const metaText = sourceMeta(source);
        if (metaText) {
          const meta = document.createElement('span');
          meta.className = 'help-text';
          meta.textContent = ` · ${metaText}`;
          item.append(meta);
        }
        recent.append(item);
        recentCount++;
      }
    }
    more.hidden = sourcesState.page * SOURCES_PAGE_SIZE >= data.total;
  } catch {
    summary.textContent = 'Não foi possível carregar as fontes do projeto.';
    recentSummary.textContent = 'Não foi possível carregar as fontes do projeto.';
    more.hidden = true;
  }
}

async function loadProviders() {
  const summary = id('accountProvidersSummary');
  const list = id('accountProviders');
  list.replaceChildren();
  try {
    const data = await api('/api/providers');
    const providers = data.providers ?? [];
    const available = providers.filter(provider => provider.eligible);
    summary.textContent = providers.length
      ? `${available.length} de ${providers.length} provedores disponíveis para sua conta`
      : 'Nenhum provedor disponível para sua conta no momento.';
    for (const provider of providers) {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = provider.name + (provider.category ? ` · ${provider.category}` : '');
      const badge = document.createElement('span');
      badge.className = 'badge ' + (provider.eligible ? 'success' : 'warning');
      badge.textContent = provider.eligible ? 'Disponível' : 'Indisponível';
      item.append(label, badge);
      list.append(item);
    }
  } catch {
    summary.textContent = 'Não foi possível carregar os provedores da sua conta.';
  }
}

async function loadDashboardChart() {
  const chart = id('accountDailyChart');
  const empty = id('accountDailyEmpty');
  chart.replaceChildren();
  try {
    const metrics = await api('/api/metrics');
    const daily = (metrics.aggregates?.daily ?? []).slice(-14);
    empty.hidden = daily.length > 0;
    const max = Math.max(1, ...daily.map(row => row.searches));
    for (const row of daily) {
      const wrap = document.createElement('div');
      wrap.className = 'account-bar-wrap';
      const bar = document.createElement('div');
      bar.className = 'account-bar';
      bar.style.height = `${Math.max(4, Math.round(row.searches / max * 100))}%`;
      bar.title = `${row.date}: ${row.searches} pesquisas`;
      const count = document.createElement('span');
      count.className = 'account-bar-date';
      count.textContent = row.searches;
      const date = document.createElement('span');
      date.className = 'account-bar-date';
      date.textContent = `${row.date.slice(8, 10)}/${row.date.slice(5, 7)}`;
      wrap.append(bar, count, date);
      chart.append(wrap);
    }
  } catch {
    empty.hidden = false;
    empty.textContent = 'Não foi possível carregar o histórico de pesquisas.';
  }
}

async function loadAccount() {
  const account = await api('/api/account');
  id('accountTitle').textContent = account.label;
  id('accountId').textContent = account.id;
  id('accountSearches').textContent = account.metrics.totalSearches;
  id('accountProducts').textContent = account.metrics.successfulSearches;
  id('accountQuota').textContent = account.quota.remaining;
  const quotaReset = account.quota.resetAt ? new Date(account.quota.resetAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—';
  id('accountQuotaReset').textContent = account.quota.remaining > 0 ? `Renova em ${quotaReset}` : `Cota esgotada · Renova em ${quotaReset}`;
  id('accountInfoName').textContent = account.label;
  id('accountInfoId').textContent = account.id;
  id('accountInfoQuota').textContent = account.quota.limit === null || account.quota.limit === undefined
    ? 'Sem limite diário' : `${account.quota.used ?? 0} de ${account.quota.limit} hoje`;
  id('accountInfoReset').textContent = quotaReset;
  const project = account.project;
  id('accountInfoStatus').textContent = !project ? 'Sem projeto de descoberta' : project.paused ? 'Descoberta pausada' : 'Descoberta ativa';
  id('accountRun').disabled = !project || project.paused;
  await Promise.all([loadSources(project?.id), loadProviders(), loadDashboardChart()]);
  if (!project) return;
  for (const field of lists) projectForm.elements[field].value = project[field]?.join(', ') ?? '';
  for (const dimension of Object.keys(dimensions)) {
    projectForm.elements['weight-' + dimension].value = project.qualityWeights?.[dimension] ?? '';
  }
  for (const field of ['sourceTypes', 'topic', 'intervalMinutes', 'monitorMinutes', 'minQuality', 'maxResults', 'webhookUrl']) {
    projectForm.elements[field].value = field === 'sourceTypes' ? project[field]?.join(', ') ?? '' : project[field] ?? '';
  }
  const [seed] = project.seeds;
  projectForm.elements.seed.value = seed ? seed.type + ' ' + seed.url : '';
  projectForm.elements.adaptiveSchedule.checked = Boolean(project.adaptiveSchedule);
  projectForm.elements.paused.checked = Boolean(project.paused);
  id('projectSchedule').textContent = project.nextRun ? 'Próxima execução ' + localDate(project.nextRun) : 'Execução manual ou pausada';
}

const viewTitles = { dashboard: 'Dashboard', sources: 'Fontes', discovery: 'Descoberta', providers: 'Provedores', connect: 'Como conectar', account: 'Minha conta' };
function showView(name) {
  document.querySelectorAll('.account-main .view').forEach(view => view.classList.toggle('active', view.id === 'view-' + name));
  document.querySelectorAll('.account-nav .nav-item').forEach(item => item.classList.toggle('active', item.dataset.nav === name));
  id('accountPageTitle').textContent = viewTitles[name] ?? 'Dashboard';
  id('accountSidebar').classList.remove('open');
  id('accountMenuToggle').setAttribute('aria-expanded', 'false');
}
for (const link of document.querySelectorAll('.account-nav .nav-item')) {
  link.addEventListener('click', event => {
    event.preventDefault();
    showView(link.dataset.nav);
  });
}
for (const button of document.querySelectorAll('[data-goto]')) {
  button.addEventListener('click', () => showView(button.dataset.goto));
}
id('accountMenuToggle').addEventListener('click', () => {
  const open = id('accountSidebar').classList.toggle('open');
  id('accountMenuToggle').setAttribute('aria-expanded', String(open));
});
id('accountSourcesMore').addEventListener('click', () => { void loadSources(sourcesState.projectId, true); });

id('accountLogout').onclick = async () => {
  try {
    await api('/api/admin/logout', undefined, 'POST');
    location.assign('/login');
  } catch (error) { status(error.message); }
};
projectForm.onsubmit = async event => {
  event.preventDefault();
  const button = projectForm.querySelector('[type=submit]');
  button.disabled = true;
  try {
    const fields = new FormData(projectForm);
    const get = name => String(fields.get(name) ?? '').trim();
    const values = Object.fromEntries(lists.map(field => [field, toList(get(field))]));
    const qualityWeights = Object.fromEntries(Object.keys(dimensions).flatMap(dimension => {
      const weight = get('weight-' + dimension);
      return weight ? [[dimension, Number(weight)]] : [];
    }));
    const [type, url] = get('seed').split(/\s+/, 2);
    await api('/api/account/project', {
      ...values, topic: get('topic'), autoQueries: true, paused: fields.has('paused'), adaptiveSchedule: fields.has('adaptiveSchedule'), qualityWeights,
      sourceTypes: get('sourceTypes') ? toList(get('sourceTypes')) : undefined, seeds: type ? [{ type, url }] : [],
      intervalMinutes: Number(get('intervalMinutes')) || null, monitorMinutes: Number(get('monitorMinutes')) || undefined,
      minQuality: Number(get('minQuality')), maxResults: Number(get('maxResults')) || 10, webhookUrl: get('webhookUrl') || undefined,
    }, 'PUT');
    await loadAccount();
    status('Configuração de descoberta salva.');
  } catch (error) { status(error.message); }
  finally { button.disabled = false; }
};
id('accountRun').onclick = async () => {
  id('accountRun').disabled = true;
  status('Descoberta em execução…');
  try {
    const run = await api('/api/discovery/run', {}, 'POST');
    await loadAccount();
    status(run.added + ' fontes novas foram registradas.');
  } catch (error) {
    status(error.message);
    id('accountRun').disabled = false;
  }
};

void loadAccount().catch(error => status(error.message));
