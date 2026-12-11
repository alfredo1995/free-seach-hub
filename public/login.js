const loginForm = document.getElementById('loginForm');
const registerForm = document.getElementById('registerForm');
const passwordInput = document.getElementById('password');
const togglePassword = document.getElementById('togglePassword');
const showRegister = document.getElementById('showRegister');
const confirmation = document.getElementById('confirmPassword');
const ownerAdminKeySection = document.getElementById('ownerAdminKeySection');
const adminKeyLogin = document.getElementById('adminKeyLogin');
const showConsumer = document.getElementById('showConsumer');
const showOwner = document.getElementById('showOwner');
let consumerAccess = location.pathname === '/consumer-login'
  || new URLSearchParams(location.search).get('mode') === 'consumer';

function displayError(element, message = '') {
  element.textContent = message;
  element.classList.toggle('visible', Boolean(message));
}

function setConsumerMode(on) {
  consumerAccess = on;
  ownerAdminKeySection.hidden = on;
  adminKeyLogin.hidden = on;
  showRegister.hidden = on;
  showConsumer.hidden = on;
  showOwner.hidden = !on;
  document.getElementById('consumerHint').hidden = !on;
  document.getElementById('loginTitle').textContent = on ? 'Acesso do consumidor' : 'Entrar no Hub';
  loginForm.elements.username.placeholder = on ? 'Usuário do projeto (ex.: job-agent-ai)' : 'Digite seu usuário';
  registerForm.hidden = true;
  loginForm.hidden = false;
  if (on) {
    document.getElementById('ownerAdminKey').value = '';
    displayError(document.getElementById('registerError'));
    displayError(document.getElementById('errorMessage'));
  } else {
    showRegister.textContent = 'Criar conta';
    showRegister.setAttribute('aria-expanded', 'false');
  }
  loginForm.elements.username.focus();
}

async function submit(endpoint, options) {
  const response = await fetch(endpoint, { method: 'POST', ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.issues?.[0]?.message || data.message || 'Não foi possível concluir o acesso.');
  return data;
}

async function submitCredentials(form, error, endpoint, payload) {
  const button = form.querySelector('[type=submit]');
  displayError(error);
  button.disabled = true;
  button.classList.add('loading');
  try {
    const session = await submit(endpoint, {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    window.location.assign(session.role === 'account' ? '/account' : '/admin');
  } catch (failure) {
    displayError(error, failure.message);
  } finally {
    button.classList.remove('loading');
    button.disabled = false;
  }
}

togglePassword.addEventListener('click', () => {
  const visible = passwordInput.type === 'password';
  passwordInput.type = visible ? 'text' : 'password';
  togglePassword.setAttribute('aria-label', visible ? 'Ocultar senha' : 'Mostrar senha');
  togglePassword.setAttribute('aria-pressed', String(visible));
});

showRegister.addEventListener('click', () => {
  const registering = registerForm.hidden;
  registerForm.hidden = !registering;
  loginForm.hidden = registering;
  document.getElementById('adminKeyLogin').hidden = registering;
  document.getElementById('loginTitle').textContent = registering ? 'Criar conta de projeto' : 'Entrar no Hub';
  showRegister.textContent = registering ? 'Voltar para entrar' : 'Criar conta';
  showRegister.setAttribute('aria-expanded', String(registering));
  if (!registering) registerForm.reset();
  displayError(document.getElementById('registerError'));
  (registering ? registerForm.elements.project : loginForm.elements.username).focus();
});

showConsumer.addEventListener('click', () => setConsumerMode(true));
showOwner.addEventListener('click', () => setConsumerMode(false));
if (consumerAccess) setConsumerMode(true);

loginForm.addEventListener('submit', event => {
  event.preventDefault();
  if (!loginForm.reportValidity()) return;
  const ownerKey = consumerAccess ? '' : document.getElementById('ownerAdminKey').value.trim();
  void submitCredentials(loginForm, document.getElementById('errorMessage'), '/api/login', {
    username: loginForm.elements.username.value.trim().toLowerCase(), password: passwordInput.value,
    adminKey: ownerKey || undefined,
  });
});

registerForm.addEventListener('input', () => confirmation.setCustomValidity(''));
registerForm.addEventListener('submit', event => {
  event.preventDefault();
  const { project, username, password } = registerForm.elements;
  confirmation.setCustomValidity(confirmation.value === password.value ? '' : 'As senhas precisam ser iguais.');
  if (!registerForm.reportValidity()) return;
  void submitCredentials(registerForm, document.getElementById('registerError'), '/api/register', {
    project: project.value.trim(), username: username.value.trim(), password: password.value,
  });
});

const adminKeyForm = document.getElementById('adminKeyForm');
adminKeyForm.addEventListener('submit', async event => {
  event.preventDefault();
  const error = document.getElementById('adminKeyError');
  displayError(error);
  const input = document.getElementById('loginAdminKey');
  const button = adminKeyForm.querySelector('button');
  button.disabled = true;
  try {
    const session = await submit('/api/admin/session', { headers: { Authorization: 'Bearer ' + input.value.trim() } });
    if (!session.authenticated) throw new Error('Chave administrativa inválida');
    window.location.assign('/admin');
  } catch (failure) {
    displayError(error, failure.message);
    button.disabled = false;
  }
});
