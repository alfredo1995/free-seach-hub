const id = name => document.getElementById(name);
let hasKey = false;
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

async function loadAccount() {
  const account = await api('/api/account');
  hasKey = account.hasKey;
  id('accountTitle').textContent = account.label;
  id('accountId').textContent = account.id;
  id('accountSearches').textContent = account.metrics.totalSearches;
  id('accountProducts').textContent = account.metrics.successfulSearches;
  id('accountQuota').textContent = account.quota.remaining;
  id('generateKey').textContent = hasKey ? 'Gerar nova chave' : 'Gerar chave';
  id('generateKey').disabled = false;
  const project = account.project;
  id('accountRun').disabled = !project || project.paused;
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

id('generateKey').onclick = async () => {
  if (hasKey && !window.confirm('A chave anterior será desativada. Gerar outra chave?')) return;
  id('generateKey').disabled = true;
  status('');
  try {
    const result = await api('/api/account/key', { replace: hasKey }, 'POST');
    id('projectKey').type = 'password';
    id('projectKey').value = result.apiKey;
    id('toggleProjectKey').textContent = 'Mostrar';
    id('issuedKey').hidden = false;
    hasKey = true;
    id('generateKey').textContent = 'Gerar nova chave';
  } catch (error) {
    status(error.message);
  } finally {
    id('generateKey').disabled = false;
  }
};

id('toggleProjectKey').onclick = () => {
  const key = id('projectKey');
  key.type = key.type === 'password' ? 'text' : 'password';
  id('toggleProjectKey').textContent = key.type === 'password' ? 'Mostrar' : 'Ocultar';
};
id('copyProjectKey').onclick = async () => {
  try {
    await navigator.clipboard.writeText(id('projectKey').value);
    status('Chave copiada.');
  } catch { status('Use Mostrar e copie a chave manualmente.'); }
};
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
