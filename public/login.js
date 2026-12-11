(function() {
      const form = document.getElementById('loginForm');
      const usernameInput = document.getElementById('username');
      const passwordInput = document.getElementById('password');
      const togglePassword = document.getElementById('togglePassword');
      const togglePasswordIcon = document.getElementById('togglePasswordIcon');
      const loginBtn = document.getElementById('loginBtn');
      const errorMessage = document.getElementById('errorMessage');

      let isPasswordVisible = false;

      function showError(message) {
        errorMessage.textContent = message;
        errorMessage.classList.add('visible');
        usernameInput.setAttribute('aria-invalid', 'true');
        passwordInput.setAttribute('aria-invalid', 'true');
      }

      function hideError() {
        errorMessage.classList.remove('visible');
        usernameInput.removeAttribute('aria-invalid');
        passwordInput.removeAttribute('aria-invalid');
      }

      function setLoading(loading) {
        loginBtn.disabled = loading;
        loginBtn.classList.toggle('loading', loading);
        usernameInput.disabled = loading;
        passwordInput.disabled = loading;
        togglePassword.disabled = loading;
      }

      togglePassword.addEventListener('click', function() {
        isPasswordVisible = !isPasswordVisible;
        passwordInput.type = isPasswordVisible ? 'text' : 'password';
        togglePassword.setAttribute('aria-label', isPasswordVisible ? 'Ocultar senha' : 'Mostrar senha');
        togglePassword.setAttribute('aria-pressed', String(isPasswordVisible));
        togglePasswordIcon.innerHTML = isPasswordVisible
          ? '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>'
          : '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>';
      });

      form.addEventListener('submit', async function(event) {
        event.preventDefault();
        hideError();
        setLoading(true);

        const username = usernameInput.value.trim();
        const password = passwordInput.value;

        if (!username || !password) {
          showError('Preencha usuário e senha');
          setLoading(false);
          return;
        }

        try {
          const response = await fetch('/api/admin/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password }),
            credentials: 'include'
          });

          const data = await response.json();

          if (!response.ok) {
            throw new Error(data.message || 'Credenciais inválidas');
          }

          window.location.href = '/admin';
        } catch (error) {
          showError(error.message);
          setLoading(false);
        }
      });

      usernameInput.addEventListener('input', hideError);
      passwordInput.addEventListener('input', hideError);

      const keyForm = document.getElementById('adminKeyForm');
      keyForm.addEventListener('submit', async event => {
        event.preventDefault();
        const error = document.getElementById('adminKeyError');
        error.textContent = '';
        const input = document.getElementById('loginAdminKey');
        const button = keyForm.querySelector('button');
        button.disabled = true;
        try {
          const response = await fetch('/api/admin/session', {
            method: 'POST', headers: { Authorization: 'Bearer ' + input.value.trim() },
          });
          if (!response.ok || !(await response.json()).authenticated) throw new Error('Chave administrativa inválida');
          window.location.href = '/admin';
        } catch (failure) {
          error.textContent = failure.message;
          button.disabled = false;
        }
      });
    })();
