const API = 'http://localhost:55000/api';

// Relógio
function tick() {
  document.getElementById('clock').textContent =
    new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}
tick(); setInterval(tick, 1000);

// Toggle senha visível
function togglePass() {
  const inp = document.getElementById('password');
  const ico = document.getElementById('eye-icon');
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  ico.innerHTML = show
    ? `<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>`
    : `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>`;
}

// Login
async function doLogin(e) {
  e.preventDefault();
  const errEl = document.getElementById('error-box');
  errEl.classList.remove('show');

  const btn  = document.getElementById('login-btn');
  const spin = document.getElementById('spin');
  const txt  = document.getElementById('btn-text');
  btn.disabled = true;
  spin.style.display = 'block';
  txt.style.opacity  = 0.4;

  try {
    const res = await fetch(`${API}/auth/employee/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: document.getElementById('identifier').value.trim(),
        password:   document.getElementById('password').value,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = data.error || 'Credenciais inválidas.';
      errEl.classList.add('show');
      document.getElementById('password').value = '';
      document.getElementById('identifier').focus();
      return;
    }

    sessionStorage.setItem('tablet_token', data.token);
    sessionStorage.setItem('tablet_user',  JSON.stringify(data.user));
    window.location.href = 'tablet-ponto.html';

  } catch {
    errEl.textContent = 'Não foi possível conectar ao servidor.';
    errEl.classList.add('show');
  } finally {
    btn.disabled = false;
    spin.style.display = 'none';
    txt.style.opacity  = 1;
  }
}

// Limpa sessão anterior
sessionStorage.removeItem('tablet_token');
sessionStorage.removeItem('tablet_user');

// Foco automático
window.addEventListener('load', () => {
  setTimeout(() => document.getElementById('identifier').focus(), 100);
});