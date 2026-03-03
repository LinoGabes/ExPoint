/* ─────────────────────────────────────────────────────────────
   funcionario.js — Painel do Funcionário
   Depende de: funcionario.css
   ───────────────────────────────────────────────────────────── */

const API = "http://localhost:55000/api";

/* ── AUTH GUARD ─────────────────────────────────────────────── */
const token = localStorage.getItem("token");
const user  = JSON.parse(localStorage.getItem("user") || "null");

if (!token || !user || user.role !== "employee") {
  window.location.href = "../index.html";
}

/* ── POPULAR HEADER ─────────────────────────────────────────── */
document.getElementById("hdr-name").textContent    = user.name.split(" ")[0];
document.getElementById("hdr-company").textContent = user.companyName || "";
document.getElementById("dd-name").textContent     = user.name;
document.getElementById("dd-dept").textContent     = user.department || "Funcionário";
if (user.matricula) {
  document.getElementById("dd-mat").textContent = "Mat.: " + user.matricula;
}

/* ── CONSTANTES DE TIPO ──────────────────────────────────────── */
const TYPES = [
  { key: "entrada",        label: "Entrada",        color: "#10b981", bg: "rgba(16,185,129,0.12)",  border: "rgba(16,185,129,0.3)"  },
  { key: "saida_almoco",   label: "Saída Almoço",   color: "#f59e0b", bg: "rgba(245,158,11,0.12)",  border: "rgba(245,158,11,0.3)"  },
  { key: "retorno_almoco", label: "Retorno Almoço", color: "#3b82f6", bg: "rgba(59,130,246,0.12)",  border: "rgba(59,130,246,0.3)"  },
  { key: "saida",          label: "Saída",           color: "#f43f5e", bg: "rgba(244,63,94,0.12)",   border: "rgba(244,63,94,0.3)"   },
];
const TYPE_MAP = Object.fromEntries(TYPES.map((t) => [t.key, t]));

/* ── ESTADO ─────────────────────────────────────────────────── */
let todayRecords    = [];
let histPage        = 1;
let histTotal       = 0;
let adjustingRecord = null;   // null = inserção | object = correção
let reqType         = "correcao";
let clocking        = false;

/* ── HELPERS GERAIS ─────────────────────────────────────────── */

/**
 * Faz uma requisição autenticada à API.
 */
async function callApi(path, method = "GET", body = null) {
  const opts = {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
  };
  if (body) opts.body = JSON.stringify(body);
  const res  = await fetch(API + path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Erro na requisição");
  return data;
}

function logout() {
  localStorage.clear();
  window.location.href = "../index.html";
}

/* ── RELÓGIO ────────────────────────────────────────────────── */
function updateClock() {
  const now = new Date();
  document.getElementById("clock-time").textContent = now.toLocaleTimeString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  document.getElementById("clock-date").textContent =
    now.toLocaleDateString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      weekday: "long", day: "2-digit", month: "long", year: "numeric",
    }) + " · Horário de Brasília";
}
updateClock();
setInterval(updateClock, 1000);

/* ── MENU DO USUÁRIO ────────────────────────────────────────── */
function toggleMenu() {
  document.getElementById("user-dropdown").classList.toggle("open");
}

function closeDropdown() {
  document.getElementById("user-dropdown").classList.remove("open");
}

document.addEventListener("click", (e) => {
  if (!e.target.closest(".user-menu")) closeDropdown();
});

/* ── NAVEGAÇÃO POR ABAS ─────────────────────────────────────── */
function setTab(tab) {
  document.querySelectorAll(".tab-content").forEach((el) => el.classList.remove("active"));
  document.querySelectorAll(".tab-btn").forEach((b)  => b.classList.remove("active"));

  document.getElementById("tab-" + tab).classList.add("active");
  const idx = { ponto: 0, historico: 1, solicitacoes: 2 }[tab];
  document.querySelectorAll(".tab-btn")[idx].classList.add("active");

  if (tab === "historico")    { loadHistory(1); loadComprovantes48h(); }
  if (tab === "solicitacoes") loadAdjustments();
  closeDropdown();
}

/* ── ABA: PONTO ─────────────────────────────────────────────── */

/** Renderiza a barra de progresso e os steps da jornada. */
function renderProgress() {
  const done = TYPES.map((t) => ({
    ...t,
    rec: todayRecords.find((r) => r.type === t.key),
  }));
  const cnt = done.filter((t) => t.rec).length;

  document.getElementById("progress-count").textContent = cnt + "/4 registros";
  document.getElementById("progress-fill").style.width  = (cnt / 4) * 100 + "%";

  document.getElementById("progress-steps").innerHTML = done.map((t) => `
    <div class="step ${t.rec ? "done" : ""}"
      style="--step-color:${t.color};--step-bg:${t.bg};--step-border:${t.border}">
      <div class="step-icon">${t.rec ? "✓" : "○"}</div>
      <div class="step-label">${t.label}</div>
      ${t.rec ? `<div class="step-time">${_timeFromBrasilia(t.rec.recorded_at_brasilia)}</div>` : ""}
    </div>
  `).join("");
}

/** Renderiza os 4 botões de tipo (grid inferior). */
function renderTypeGrid() {
  document.getElementById("type-grid").innerHTML = TYPES.map((t) => {
    const rec = todayRecords.find((r) => r.type === t.key);
    return `
      <button class="type-btn ${rec ? "done" : ""}"
        style="--tb-color:${t.color}; ${rec ? `border-color:${t.border};background:${t.bg};` : ""}"
        onclick="${rec ? "" : `handleClockIn('${t.key}')`}"
        ${rec ? "disabled" : ""}>
        <div>
          <div class="type-btn-name">${t.label}</div>
          ${rec ? `<div class="type-btn-time">${_timeFromBrasilia(rec.recorded_at_brasilia)}</div>` : ""}
        </div>
        <span class="type-btn-check" style="color:${rec ? t.color : "rgba(255,255,255,0.15)"}">${rec ? "✓" : "○"}</span>
      </button>`;
  }).join("");
}

/** Renderiza o botão circular principal (próximo registro ou jornada completa). */
function renderMainBtn() {
  const next = TYPES.find((t) => !todayRecords.some((r) => r.type === t.key));
  const wrap = document.getElementById("ponto-main-content");

  if (!next) {
    wrap.innerHTML = `
      <div class="all-done">
        <div class="emoji">🎉</div>
        <h3>Jornada Completa!</h3>
        <p>Todos os 4 registros do dia foram realizados.</p>
      </div>`;
    return;
  }

  wrap.innerHTML = `
    <div class="clock-btn-wrap">
      <div class="clock-btn-hint">Próximo Registro</div>
      <button class="clock-btn" id="main-clock-btn"
        style="border-color:${next.border}; background:${next.bg};
               box-shadow: 0 0 36px ${next.bg}, 0 0 0 0 ${next.color}44;
               animation: ringPulse 2s ease-out infinite;"
        onclick="handleClockIn('${next.key}')">
        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="${next.color}" stroke-width="1.5">
          <circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/>
        </svg>
        <span class="clock-btn-label" style="color:${next.color}">${next.label}</span>
      </button>
      <div class="clock-btn-sub">Toque para registrar · localização capturada automaticamente</div>
    </div>`;

  // Injeta keyframe apenas uma vez
  if (!document.getElementById("ring-style")) {
    const s = document.createElement("style");
    s.id = "ring-style";
    s.textContent = `@keyframes ringPulse{0%{box-shadow:0 0 0 0 rgba(59,130,246,0.4)}70%{box-shadow:0 0 0 16px rgba(59,130,246,0)}100%{box-shadow:0 0 0 0 rgba(59,130,246,0)}}`;
    document.head.appendChild(s);
  }
}

/** Renderiza a lista de registros de hoje. */
function renderTodayList() {
  const card = document.getElementById("today-card");
  const list = document.getElementById("today-list");
  if (!todayRecords.length) { card.style.display = "none"; return; }
  card.style.display = "block";
  list.innerHTML = todayRecords.map((r) => recordRowHTML(r)).join("");
}

/** Gera HTML de uma linha de registro. */
function recordRowHTML(r) {
  const t    = TYPE_MAP[r.type] || {};
  const time = _timeFromBrasilia(r.recorded_at_brasilia);
  return `
    <div class="record-row">
      <div class="record-left">
        <span class="badge"
          style="background:${t.bg||""};border:1px solid ${t.border||""};color:${t.color||""}">
          ${t.label || r.type}
        </span>
        <div>
          <div class="record-time">${time}</div>
          ${r.location_name ? `<div class="record-loc">📍 <span>${r.location_name}</span></div>` : ""}
          ${r.is_adjusted   ? `<div style="font-size:10px;color:#f59e0b;margin-top:2px;">• Ajustado</div>` : ""}
        </div>
      </div>
      <button class="edit-btn" onclick='openAdjustModal(${JSON.stringify(r)})' title="Solicitar ajuste">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
        </svg>
      </button>
    </div>`;
}

/** Carrega registros de hoje e re-renderiza tudo. */
async function loadToday() {
  try {
    const data    = await callApi("/records/today");
    todayRecords  = data.todayRecords || [];
    renderProgress();
    renderMainBtn();
    renderTypeGrid();
    renderTodayList();
  } catch (e) {
    showToast(e.message, "error");
  }
}

/** Registra um ponto com geolocalização. */
async function handleClockIn(type) {
  if (clocking) return;
  const next = type || TYPES.find((t) => !todayRecords.some((r) => r.type === t.key))?.key;
  if (!next) return;
  clocking = true;

  const btn = document.getElementById("main-clock-btn");
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<div class="spin"></div><span class="clock-btn-label" style="opacity:.5">Registrando...</span>`;
  }

  try {
    let lat = null, lng = null, locationName = null;
    try {
      const pos = await new Promise((res, rej) =>
        navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 10000 })
      );
      lat = pos.coords.latitude;
      lng = pos.coords.longitude;
      try {
        const geo = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=14&accept-language=pt-BR`
        );
        const gd = await geo.json();
        const a  = gd.address;
        locationName = [a.neighbourhood || a.suburb, a.city || a.town || a.municipality, a.state]
          .filter(Boolean).join(", ");
      } catch {}
    } catch {
      showToast("⚠️ Localização negada — ponto registrado sem localização.", "error");
    }

    const clockResult = await callApi("/records/clock-in", "POST", { type: next, latitude: lat, longitude: lng, locationName });
    await loadToday();
    const label = TYPE_MAP[next]?.label || next;
    showToast(`✅ ${label} registrada!${locationName ? " 📍 " + locationName : ""}`, "success");

    // Comprovante automático após cada batida (Portaria 671/2021)
    if (clockResult?.record?.id) {
      setTimeout(() => offerComprovante(clockResult.record.id, label), 800);
    }
  } catch (e) {
    showToast(e.message, "error");
    renderMainBtn();
  } finally {
    clocking = false;
  }
}

/* ── ABA: HISTÓRICO ─────────────────────────────────────────── */

async function loadHistory(page = 1) {
  histPage = page;
  const list = document.getElementById("history-list");
  list.innerHTML = '<div class="empty"><div class="spin"></div></div>';

  try {
    const params = new URLSearchParams({ page, limit: 20 });
    const s = document.getElementById("filter-start").value;
    const e = document.getElementById("filter-end").value;
    if (s) params.append("startDate", s);
    if (e) params.append("endDate",   e);

    const data = await callApi("/records/history?" + params);
    histTotal  = data.total || 0;
    document.getElementById("hist-count").textContent = histTotal + " registros encontrados";

    if (!data.records?.length) {
      list.innerHTML = '<div class="empty"><div class="emoji">📋</div><p>Nenhum registro encontrado.</p></div>';
      document.getElementById("pagination").style.display = "none";
      renderBancoHoras([]);
      return;
    }

    renderBancoHoras(data.records);

    // Agrupa por data (dd/mm/yyyy — antes da vírgula do formato pt-BR)
    const grouped = {};
    data.records.forEach((r) => {
      const day = (r.recorded_at_brasilia || "").split(",")[0].trim() || "Sem data";
      if (!grouped[day]) grouped[day] = [];
      grouped[day].push(r);
    });

    list.innerHTML = Object.entries(grouped).map(([date, recs]) => `
      <div class="day-group">
        <div class="day-label">
          <span>${date}</span>
          <span>${recs.length} registro${recs.length !== 1 ? "s" : ""}</span>
        </div>
        ${recs.map((r) => recordRowHTML(r)).join("")}
      </div>
    `).join("");

    const totalPages = Math.ceil(histTotal / 20);
    const pagEl      = document.getElementById("pagination");
    if (totalPages > 1) {
      pagEl.style.display = "flex";
      document.getElementById("page-info").textContent = `Página ${page} de ${totalPages}`;
      document.getElementById("page-prev").disabled   = page <= 1;
      document.getElementById("page-next").disabled   = page >= totalPages;
    } else {
      pagEl.style.display = "none";
    }
  } catch (e) {
    list.innerHTML = '<div class="empty"><p>Erro ao carregar histórico.</p></div>';
    showToast(e.message, "error");
  }
}

function changePage(delta) {
  loadHistory(histPage + delta);
}

function toggleFilterPanel() {
  document.getElementById("filter-panel").classList.toggle("open");
}

/* ── BANCO DE HORAS ─────────────────────────────────────────── */
// recorded_at_brasilia = "dd/mm/yyyy, HH:MM:SS" (pt-BR short + medium)

/** Extrai HH:MM de "dd/mm/yyyy, HH:MM:SS". */
function _timeFromBrasilia(raw) {
  if (!raw) return "";
  const m = (raw || "").match(/(\d{2}:\d{2}):\d{2}$/);
  return m ? m[1] : "";
}

/** Extrai total em minutos de "dd/mm/yyyy, HH:MM:SS". */
function _bhParseMin(raw) {
  if (!raw) return null;
  const m = raw.match(/(\d{2}):(\d{2}):\d{2}$/);
  if (!m) return null;
  return parseInt(m[1]) * 60 + parseInt(m[2]);
}

/** Formata minutos absolutos em "HH:MM". */
function _fmtMin(min) {
  const abs = Math.abs(min);
  return `${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

const JORNADA = 6 * 60; // 8h - 2h almoço = 6h líquidas

function renderBancoHoras(records) {
  const card = document.getElementById("bh-card");
  if (!records || !records.length) { card.style.display = "none"; return; }

  // Agrupa por dia
  const byDay = {};
  records.forEach((r) => {
    const day = (r.recorded_at_brasilia || "").split(",")[0].trim();
    if (!day) return;
    if (!byDay[day]) byDay[day] = [];
    byDay[day].push(r);
  });

  let totalWorked = 0;
  let diasTrab    = 0;

  Object.values(byDay).forEach((recs) => {
    const get = (type) => {
      const r = recs.find((x) => x.type === type);
      return r ? _bhParseMin(r.recorded_at_brasilia) : null;
    };
    const e  = get("entrada");
    const sa = get("saida_almoco");
    const ra = get("retorno_almoco");
    const s  = get("saida");
    let mins = 0;
    if (e  !== null && sa !== null) mins += sa - e;
    if (ra !== null && s  !== null) mins += s  - ra;
    if (mins > 0) { totalWorked += mins; diasTrab++; }
  });

  const expected = diasTrab * JORNADA;
  const diff     = totalWorked - expected;
  const pos      = diff >= 0;
  const color    = pos ? "#10b981"               : "#f43f5e";
  const bg       = pos ? "rgba(16,185,129,0.08)" : "rgba(244,63,94,0.08)";
  const border   = pos ? "rgba(16,185,129,0.25)" : "rgba(244,63,94,0.25)";

  card.style.background  = bg;
  card.style.borderColor = border;

  document.getElementById("bh-total").textContent = (pos ? "+" : "-") + _fmtMin(diff);
  document.getElementById("bh-total").style.color  = color;
  document.getElementById("bh-label").textContent  = pos ? "✓ Horas extras" : "⚠ Horas em débito";
  document.getElementById("bh-label").style.color  = color;
  document.getElementById("bh-days").textContent   = diasTrab + "d";
  document.getElementById("bh-days").style.color   = color;
  document.getElementById("bh-worked").textContent = _fmtMin(totalWorked) + "h";
  document.getElementById("bh-expected").textContent = _fmtMin(expected) + "h";

  card.style.display = "block";
}

/* ── ABA: SOLICITAÇÕES ──────────────────────────────────────── */
const STATUS_COLORS = {
  pendente:  { color: "#f59e0b", bg: "rgba(245,158,11,0.08)",  border: "rgba(245,158,11,0.25)"  },
  aprovado:  { color: "#10b981", bg: "rgba(16,185,129,0.08)",  border: "rgba(16,185,129,0.25)"  },
  rejeitado: { color: "#f43f5e", bg: "rgba(244,63,94,0.08)",   border: "rgba(244,63,94,0.25)"   },
};
const STATUS_LABELS = { pendente: "Pendente", aprovado: "Aprovado", rejeitado: "Rejeitado" };
const REQ_LABELS    = { correcao: "Correção", insercao: "Inserção", exclusao: "Exclusão"  };

async function loadAdjustments() {
  const list = document.getElementById("adj-list");
  list.innerHTML = '<div class="empty"><div class="spin"></div></div>';

  try {
    const data    = await callApi("/adjustments/mine");
    const adjs    = data.adjustments || [];
    const pending = adjs.filter((a) => a.status === "pendente").length;

    document.getElementById("adj-count").textContent = pending > 0
      ? `${pending} aguardando aprovação`
      : "Nenhuma solicitação pendente";

    if (!adjs.length) {
      list.innerHTML = '<div class="empty"><div class="emoji">✉️</div><p>Nenhuma solicitação enviada ainda.</p></div>';
      return;
    }

    list.innerHTML = adjs.map((a) => {
      const sc      = STATUS_COLORS[a.status] || STATUS_COLORS.pendente;
      const t       = TYPE_MAP[a.original_type];
      const dt      = a.requested_datetime
        ? new Date(a.requested_datetime).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })
        : "";
      const created = new Date(a.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

      return `
        <div class="adj-card" style="border-left-color:${sc.color}">
          <div class="adj-header">
            <div class="adj-badges">
              <span class="badge" style="background:${sc.bg};border:1px solid ${sc.border};color:${sc.color}">
                ${STATUS_LABELS[a.status] || a.status}
              </span>
              <span style="color:var(--muted);font-size:12px">${REQ_LABELS[a.request_type] || a.request_type}</span>
              ${t ? `<span class="badge" style="background:${t.bg};border:1px solid ${t.border};color:${t.color}">${t.label}</span>` : ""}
            </div>
            <span class="adj-date">${created}</span>
          </div>
          ${dt ? `<div class="adj-detail">Solicitado para: <strong>${dt}</strong></div>` : ""}
          <div class="adj-reason">
            <span>Motivo: </span>
            <p>${a.reason}</p>
          </div>
          ${a.review_notes ? `
            <div class="adj-review" style="background:${sc.bg};border:1px solid ${sc.border}">
              <span style="color:${sc.color}">Resposta RH: </span>
              <p>${a.review_notes}</p>
            </div>` : ""}
        </div>`;
    }).join("");

  } catch (e) {
    list.innerHTML = '<div class="empty"><p>Erro ao carregar solicitações.</p></div>';
  }
}

/* ── MODAL: AJUSTE DE PONTO ─────────────────────────────────── */
function openAdjustModal(record) {
  adjustingRecord = record;
  reqType = record?.id ? "correcao" : "insercao";

  document.getElementById("modal-sub").textContent = record?.id
    ? `Ponto: ${TYPE_MAP[record.type]?.label || record.type} · ${record.recorded_at_brasilia || ""}`
    : "Nova solicitação de inserção de ponto";

  document.querySelectorAll(".type-select-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.req === reqType);
  });

  document.getElementById("modal-datetime").value = "";
  document.getElementById("modal-reason").value   = "";
  document.getElementById("modal-error").classList.remove("show");
  document.getElementById("modal-overlay").classList.add("open");
}

function closeModal() {
  document.getElementById("modal-overlay").classList.remove("open");
}

function setReqType(type) {
  reqType = type;
  document.querySelectorAll(".type-select-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.req === type);
  });
}

async function submitAdjust() {
  const reason   = document.getElementById("modal-reason").value.trim();
  const datetime = document.getElementById("modal-datetime").value;
  const errEl    = document.getElementById("modal-error");
  errEl.classList.remove("show");

  if (!reason) {
    errEl.textContent = "Informe o motivo.";
    errEl.classList.add("show");
    return;
  }
  if (!datetime) {
    errEl.textContent = "Informe a data e hora.";
    errEl.classList.add("show");
    return;
  }

  const btn = document.getElementById("modal-confirm-btn");
  btn.disabled    = true;
  btn.textContent = "Enviando...";

  try {
    await callApi("/adjustments", "POST", {
      timeRecordId:      adjustingRecord?.id   || null,
      requestType:       reqType,
      requestedDatetime: new Date(datetime).toISOString(),
      originalDatetime:  adjustingRecord?.recorded_at || null,
      reason,
    });
    closeModal();
    showToast("✅ Solicitação enviada com sucesso!", "success");
    setTab("solicitacoes");
  } catch (e) {
    errEl.textContent = e.message;
    errEl.classList.add("show");
  } finally {
    btn.disabled    = false;
    btn.textContent = "Enviar Solicitação";
  }
}

/* ── TOAST ──────────────────────────────────────────────────── */
function showToast(msg, type = "success") {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className   = `toast show ${type}`;
  clearTimeout(t._tid);
  t._tid = setTimeout(() => t.classList.remove("show"), 4000);
}

/* ── COMPROVANTES PDF (Portaria MTP 671/2021) ───────────────── */

/** Baixa o comprovante PDF com autenticação via fetch+blob */
async function downloadComprovante(recordId, filename) {
  try {
    const res = await fetch(`${API}/records/${recordId}/comprovante`, {
      headers: { Authorization: "Bearer " + token }
    });
    if (!res.ok) throw new Error("Erro ao gerar PDF");
    const blob = await res.blob();
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href     = url;
    a.download = filename || `comprovante_${recordId}.pdf`;
    a.target   = "_blank";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) {
    showToast("Erro ao baixar comprovante: " + e.message, "error");
  }
}

/** Exibe notificação com botão de download do comprovante */
function offerComprovante(recordId, label) {
  const t = document.getElementById("toast");
  const filename = `comprovante_${label.toLowerCase().replace(/ /g,"_")}_${new Date().toISOString().slice(0,10)}.pdf`;
  t.innerHTML = `
    ✅ ${label} registrada! &nbsp;
    <button onclick="downloadComprovante('${recordId}','${filename}')"
      style="background:none;border:none;color:#6ee7b7;font-weight:700;
             text-decoration:underline;cursor:pointer;font-size:inherit;padding:0;margin-left:8px">
      📄 Baixar Comprovante
    </button>`;
  t.className = "toast show success";
  clearTimeout(t._tid);
  t._tid = setTimeout(() => t.classList.remove("show"), 8000);
}

/** Carrega registros das últimas 48h e renderiza na aba histórico */
async function loadComprovantes48h() {
  const container = document.getElementById("comprovantes-48h");
  if (!container) return;

  try {
    const data    = await callApi("/records/comprovantes/48h");
    const records = data.records || [];

    if (!records.length) {
      container.innerHTML = '<p style="color:var(--muted);font-size:13px;text-align:center;padding:16px">Nenhum registro nas últimas 48 horas.</p>';
      return;
    }

    container.innerHTML = records.map(r => `
      <div style="display:flex;align-items:center;justify-content:space-between;
                  padding:10px 12px;border-radius:10px;margin-bottom:8px;
                  background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.06)">
        <div>
          <div style="font-weight:700;font-size:13px;color:#fff">${r.type_label}</div>
          <div style="font-size:11px;color:var(--muted);margin-top:2px;font-family:monospace">${r.recorded_at_brasilia || '–'}</div>
          ${r.location_name ? `<div style="font-size:11px;color:var(--muted);margin-top:1px">📍 ${r.location_name}</div>` : ''}
        </div>
        <button onclick="downloadComprovante('${r.id}', 'comprovante_${r.type}_${(r.recorded_at_brasilia||'').split(',')[0].replace(/\//g,'-')}.pdf')"
           style="display:flex;align-items:center;gap:6px;padding:8px 14px;
                  border-radius:9px;background:rgba(37,99,235,0.15);
                  border:1px solid rgba(37,99,235,0.3);color:#93c5fd;
                  font-size:12px;font-weight:700;cursor:pointer;
                  transition:all 0.2s;white-space:nowrap;font-family:inherit"
           onmouseover="this.style.background='rgba(37,99,235,0.25)'"
           onmouseout="this.style.background='rgba(37,99,235,0.15)'">
          📄 PDF
        </button>
      </div>`).join('');

  } catch (e) {
    container.innerHTML = '<p style="color:#f87171;font-size:13px;padding:8px">Erro ao carregar comprovantes.</p>';
  }
}

/* ── INIT ───────────────────────────────────────────────────── */
loadToday();