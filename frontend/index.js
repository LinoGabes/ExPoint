/* ═══════════════════════════════════════════════════════════════
   login.js — ExPoint
   Lógica da tela de login + animação de transição "Bater Ponto"
   ═══════════════════════════════════════════════════════════════ */

/* ── Configuração ── */
const API = "http://localhost:55000/api";

/* ══════════════════════════════════════════════════════════════
   TABS — alterna entre formulário de Funcionário e Empresa
══════════════════════════════════════════════════════════════ */
function setTab(tab) {
  document.getElementById("form-employee").style.display =
    tab === "employee" ? "block" : "none";
  document.getElementById("form-company").style.display =
    tab === "company" ? "block" : "none";
  document.querySelectorAll(".tab-btn").forEach((b, i) => {
    b.classList.toggle(
      "active",
      (i === 0 && tab === "employee") || (i === 1 && tab === "company"),
    );
  });
  hideError();
}

/* ══════════════════════════════════════════════════════════════
   SENHA — mostrar / esconder
══════════════════════════════════════════════════════════════ */
function togglePass(inputId, btn) {
  const input = document.getElementById(inputId);
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  btn.innerHTML = show
    ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
         <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94
                  M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
         <line x1="1" y1="1" x2="23" y2="23"/>
       </svg>`
    : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
         <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
         <circle cx="12" cy="12" r="3"/>
       </svg>`;
}

/* ══════════════════════════════════════════════════════════════
   ERRO
══════════════════════════════════════════════════════════════ */
function showError(msg) {
  const el = document.getElementById("error-box");
  el.textContent = msg;
  el.classList.add("show");
}
function hideError() {
  document.getElementById("error-box").classList.remove("show");
}

/* ══════════════════════════════════════════════════════════════
   LOADING — spinner no botão
══════════════════════════════════════════════════════════════ */
function setLoading(type, on) {
  const btn = document.getElementById(`btn-${type}`);
  const spin = document.getElementById(`spin-${type}`);
  const txt = document.getElementById(
    `btn-${type === "employee" ? "emp" : "co"}-text`,
  );
  btn.disabled = on;
  spin.style.display = on ? "block" : "none";
  txt.style.opacity = on ? 0.5 : 1;
}

/* ══════════════════════════════════════════════════════════════
   LOGIN — envia credenciais para a API
══════════════════════════════════════════════════════════════ */
async function doLogin(e, type) {
  e.preventDefault();
  hideError();
  setLoading(type, true);

  try {
    const body =
      type === "employee"
        ? {
            identifier: document.getElementById("emp-identifier").value.trim(),
            password: document.getElementById("emp-password").value,
          }
        : {
            email: document.getElementById("co-email").value.trim(),
            password: document.getElementById("co-password").value,
          };

    const res = await fetch(`${API}/auth/${type}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const data = await res.json();

    if (!res.ok) {
      showError(data.error || "Erro ao fazer login.");
      return;
    }

    // Salva sessão
    localStorage.setItem("token", data.token);
    localStorage.setItem("user", JSON.stringify(data.user));

    // Destino após o login
    const dest =
      type === "employee"
        ? "./funcionario/funcionario.html"
        : "./empresa/empresa.html";

    // Inicia a animação de transição — redireciona ao fim dela
    const btn = document.getElementById(`btn-${type}`);
    playTransition(btn, dest);
  } catch {
    showError(
      "Não foi possível conectar ao servidor. Verifique se o backend está rodando.",
    );
  } finally {
    setLoading(type, false);
  }
}

/* ══════════════════════════════════════════════════════════════
   ANIMAÇÃO DE TRANSIÇÃO — "BATER PONTO"
══════════════════════════════════════════════════════════════ */
function playTransition(btnEl, destUrl) {
  const rect = btnEl.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;

  const maxDist = Math.sqrt(
    Math.max(cx, window.innerWidth - cx) ** 2 +
      Math.max(cy, window.innerHeight - cy) ** 2,
  );
  const dotSize = 2;
  const scale = (maxDist * 2) / dotSize;

  const dot = document.getElementById("transition-dot");
  dot.style.width = dotSize + "px";
  dot.style.height = dotSize + "px";
  dot.style.left = cx + "px";
  dot.style.top = cy + "px";
  dot.style.setProperty("--dot-scale", scale);

  btnEl.classList.add("confirming", "ring-pulse");
  const shell = document.querySelector(".login-shell");
if (shell) shell.classList.add("fade-out");

  setTimeout(() => dot.classList.add("wipe"), 80);

  const dur =
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--anim-duration",
      ),
    ) || 600;

  setTimeout(() => {
    window.location.href = destUrl;
  }, dur + 80);
}

/* ══════════════════════════════════════════════════════════════
   AUTO-REDIRECT — se já houver sessão salva, pula o login
══════════════════════════════════════════════════════════════ */
(function checkExistingSession() {
  const saved = localStorage.getItem("user");
  if (!saved) return;
  try {
    const u = JSON.parse(saved);
    window.location.href =
      u.role === "company"
        ? "./empresa/empresa.html"
        : "./funcionario/funcionario.html";
  } catch {
    localStorage.removeItem("user");
    localStorage.removeItem("token");
  }
})();

/* ══════════════════════════════════════════════════════════════
   LOGO INTERATIVA — ponteiro segue o mouse (ExPoint)
══════════════════════════════════════════════════════════════ */
/* ══════════════════════════════════════════════════════════════
   LOGO INTERATIVA — ponteiro segue o mouse na tela toda (ExPoint)
══════════════════════════════════════════════════════════════ */
(function expointPointerFollowGlobal() {
  const logo = document.getElementById("expointLogo"); // SVG
  const hands = document.getElementById("ex_hands");  // grupo dos ponteiros
  if (!logo || !hands) return;

  let rafId = null;
  let targetDeg = 0;
  let currentDeg = 0;

  const setHands = (deg) => {
    hands.setAttribute("transform", `translate(60 60) rotate(${deg})`);
  };

  const animate = () => {
    currentDeg += (targetDeg - currentDeg) * 0.16; // suavização
    setHands(currentDeg);
    rafId = requestAnimationFrame(animate);
  };

  const onMove = (ev) => {
    // Centro do SVG na tela (bem mais preciso do que usar o brand todo)
    const r = logo.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    const x = ev.clientX - cx;
    const y = ev.clientY - cy;

    // atan2: 0° aponta pra direita. +90° faz 0° virar "pra cima" (12h)
    targetDeg = (Math.atan2(y, x) * 180) / Math.PI + 90;

    if (!rafId) rafId = requestAnimationFrame(animate);
  };

  // Quando o mouse sai da janela, volta pro centro (opcional)
  const onLeaveWindow = () => {
    targetDeg = 0;
    // não cancela a animação imediatamente pra voltar suave
    setTimeout(() => {
      // se o usuário não voltou com o mouse, paramos pra economizar CPU
      if (document.hidden) return;
      // mantém parado se ninguém mexeu
    }, 200);
  };

  // Melhor compatibilidade: mouse e touch/pen (pointermove)
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("blur", onLeaveWindow);
  document.addEventListener("mouseleave", onLeaveWindow);

  // acessibilidade / performance: se usuário prefere menos animação
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  if (reduce?.matches) {
    window.removeEventListener("pointermove", onMove);
    setHands(0);
  }
})();