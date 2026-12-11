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

async function loadSources(projectId) {
  const summary = id('accountSourcesSummary');
  const list = id('accountSources');
  list.replaceChildren();
  if (!projectId) {
    summary.textContent = 'Nenhum projeto de descoberta vinculado a esta conta ainda.';
    return;
  }
  try {
    const data = await api(`/api/sources?project=${encodeURIComponent(projectId)}&limit=10&sort=recent`);
    summary.textContent = data.total
      ? `${data.total} ${data.total === 1 ? 'fonte descoberta' : 'fontes descobertas'} · exibindo as mais recentes`
      : 'Nenhuma fonte descoberta ainda para este projeto.';
    for (const source of data.items) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = source.title || source.url;
      item.append(link);
      const bits = [];
      if (typeof source.quality?.score === 'number') bits.push(`score ${Math.round(source.quality.score)}`);
      if (source.quality?.classification) bits.push(source.quality.classification);
      if (source.lastSeen) bits.push(localDate(source.lastSeen));
      if (bits.length) {
        const meta = document.createElement('span');
        meta.className = 'help-text';
        meta.textContent = ` · ${bits.join(' · ')}`;
        item.append(meta);
      }
      list.append(item);
    }
  } catch {
    summary.textContent = 'Não foi possível carregar as fontes do projeto.';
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

async function loadAccount() {
  const account = await api('/api/account');
  id('accountTitle').textContent = account.label;
  id('accountId').textContent = account.id;
  id('accountSearches').textContent = account.metrics.totalSearches;
  id('accountProducts').textContent = account.metrics.successfulSearches;
  id('accountQuota').textContent = account.quota.remaining;
  const quotaReset = account.quota.resetAt ? new Date(account.quota.resetAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—';
  id('accountQuotaReset').textContent = account.quota.remaining > 0 ? `Renova em ${quotaReset}` : `Cota esgotada · Renova em ${quotaReset}`;
  const project = account.project;
  id('accountRun').disabled = !project || project.paused;
  await Promise.all([loadSources(project?.id), loadProviders()]);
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

for (const link of document.querySelectorAll('.account-menu a')) {
  link.addEventListener('click', () => {
    document.querySelectorAll('.account-menu a.active').forEach(item => item.classList.remove('active'));
    link.classList.add('active');
  });
}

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
