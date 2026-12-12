(() => {
  const key = 'fsh-theme';
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
  } catch { /* The system preference is available without storage. */ }

  document.addEventListener('DOMContentLoaded', () => {
    const system = matchMedia('(prefers-color-scheme: dark)');
    const isDark = () => (document.documentElement.dataset.theme ?? (system.matches ? 'dark' : 'light')) === 'dark';
    const buttons = document.querySelectorAll('[data-theme-toggle]');
    function update() {
      for (const button of buttons) {
        button.textContent = isDark() ? 'Tema claro' : 'Tema escuro';
      }
    }
    for (const button of buttons) button.addEventListener('click', () => {
      const theme = isDark() ? 'light' : 'dark';
      document.documentElement.dataset.theme = theme;
      try { localStorage.setItem(key, theme); } catch { /* Apply the theme for this page. */ }
      update();
    });
    system.addEventListener('change', update);
    update();
  });
})();
