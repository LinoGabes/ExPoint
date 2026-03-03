/* ─────────────────────────────────────────────────────────────
   empresa.js — Painel RH / Empresa
   Depende de: empresa.css
   ───────────────────────────────────────────────────────────── */

const API = "http://localhost:55000/api";

/* ── AUTH GUARD ─────────────────────────────────────────────── */
const token = localStorage.getItem("token");
const user  = JSON.parse(localStorage.getItem("user") || "null");

if (!token || !user || user.role !== "company") {
  window.location.href = "../index.html";
}

document.getElementById("hdr-name").textContent = user.name;

/* ── HELPERS DE CPF ────────────────────────────────────── */
function formatCPF(cpf) {
  const c = (cpf || '').replace(/\D/g, '');
  return c.length === 11
    ? c.slice(0,3)+'.'+c.slice(3,6)+'.'+c.slice(6,9)+'-'+c.slice(9)
    : cpf || '';
}
function maskCPF(input) {
  let v = input.value.replace(/\D/g,'').slice(0,11);
  if (v.length > 9)      v = v.replace(/(\d{3})(\d{3})(\d{3})(\d{1,2})/,'$1.$2.$3-$4');
  else if (v.length > 6) v = v.replace(/(\d{3})(\d{3})(\d{1,3})/,'$1.$2.$3');
  else if (v.length > 3) v = v.replace(/(\d{3})(\d{1,3})/,'$1.$2');
  input.value = v;
}

/* ── CONSTANTES DE TIPO ──────────────────────────────────────── */
const TYPES = [
  { key: "entrada",        label: "Entrada",        color: "#10b981", bg: "rgba(16,185,129,0.12)",  border: "rgba(16,185,129,0.3)"  },
  { key: "saida_almoco",   label: "Saída Almoço",   color: "#f59e0b", bg: "rgba(245,158,11,0.12)",  border: "rgba(245,158,11,0.3)"  },
  { key: "retorno_almoco", label: "Retorno Almoço", color: "#3b82f6", bg: "rgba(59,130,246,0.12)",  border: "rgba(59,130,246,0.3)"  },
  { key: "saida",          label: "Saída",           color: "#f43f5e", bg: "rgba(244,63,94,0.12)",   border: "rgba(244,63,94,0.3)"   },
];

const TYPE_MAP = Object.fromEntries(TYPES.map((t) => [t.key, t]));

/* ── HELPERS GERAIS ─────────────────────────────────────────── */

/**
 * Faz uma requisição autenticada à API.
 * @param {string} path
 * @param {string} method
 * @param {object|null} body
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

/** Gera HTML de badge colorido para um tipo de ponto. */
function badge(type) {
  const t = TYPE_MAP[type] || {};
  return `<span class="badge"
    style="background:${t.bg || "rgba(255,255,255,0.05)"};
           border:1px solid ${t.border || "rgba(255,255,255,0.1)"};
           color:${t.color || "#fff"}"
  >${t.label || type}</span>`;
}

function logout() {
  localStorage.clear();
  window.location.href = "../index.html";
}

/* ── NAVEGAÇÃO POR ABAS ─────────────────────────────────────── */
function setTab(tab) {
  document.querySelectorAll(".tab-content").forEach((el) => el.classList.remove("active"));
  document.querySelectorAll(".nav-btn").forEach((b)  => b.classList.remove("active"));

  document.getElementById("tab-" + tab).classList.add("active");

  const idx = { dashboard: 0, funcionarios: 1, registros: 2, ajustes: 3, relatorios: 4 }[tab];
  document.querySelectorAll(".nav-btn")[idx].classList.add("active");

  const loaders = {
    dashboard:    loadDashboard,
    funcionarios: loadEmployees,
    registros:    loadRecords,
    ajustes:      loadAdjustments,
    relatorios:   loadEmployeesForSelect,
  };
  if (loaders[tab]) loaders[tab]();
}

/* ── ABA: DASHBOARD ─────────────────────────────────────────── */
async function loadDashboard() {
  // Verifica pendências de redefinição de senha
  try {
    const data    = await callApi("/auth/employee/password-reset/pending");
    const pending = (data.requests || []).filter(r => r.status === 'pendente').length;
    const badge   = document.getElementById("reset-badge");
    if (badge) {
      badge.textContent   = pending || "";
      badge.style.display = pending ? "inline" : "none";
    }
  } catch {}
  try {
    const data = await callApi("/company/dashboard");
    const s    = data.stats;

    const STAT_CARDS = [
      { label: "Total de Funcionários", val: s.totalEmployees,     color: "#3b82f6", bg: "rgba(59,130,246,0.12)",  border: "rgba(59,130,246,0.25)"  },
      { label: "Presentes Hoje",        val: s.presentToday,       color: "#10b981", bg: "rgba(16,185,129,0.12)",  border: "rgba(16,185,129,0.25)"  },
      { label: "Ausentes Hoje",         val: s.absentToday,        color: "#f43f5e", bg: "rgba(244,63,94,0.12)",   border: "rgba(244,63,94,0.25)"   },
      { label: "Ajustes Pendentes",     val: s.pendingAdjustments, color: "#f59e0b", bg: "rgba(245,158,11,0.12)",  border: "rgba(245,158,11,0.25)"  },
    ];

    document.getElementById("stats-grid").innerHTML = STAT_CARDS.map(
      (c) => `
      <div class="stat-card" style="background:${c.bg};border:1px solid ${c.border}">
        <div class="stat-val"   style="color:${c.color}">${c.val}</div>
        <div class="stat-label" style="color:${c.color}">${c.label}</div>
      </div>`
    ).join("");

    // ── Cards de presença detalhados ─────────────────────────
    const total   = s.totalEmployees || 0;
    const present = s.presentToday   || 0;
    const absent  = s.absentToday    || 0;
    const pending = s.pendingAdjustments || 0;
    const pct = (v) => total > 0 ? Math.round(v / total * 100) : 0;

    const PRES_CARDS = [
      { icon:"✅", label:"Trabalhando",          val: present,          color:"#10b981", bar:"#10b981", pct: pct(present) },
      { icon:"❌", label:"Ausentes",             val: absent,           color:"#f43f5e", bar:"#f43f5e", pct: pct(absent)  },
      { icon:"⏳", label:"Ajustes Pendentes",    val: pending,          color:"#f59e0b", bar:"#f59e0b", pct: pct(pending) },
      { icon:"👥", label:"Total Cadastrados",    val: total,            color:"#60a5fa", bar:"#2563eb", pct: 100          },
    ];

    document.getElementById("presence-grid").innerHTML = PRES_CARDS.map(c => `
      <div class="pres-card">
        <div class="pres-card-icon">${c.icon}</div>
        <div class="pres-card-val" style="color:${c.color}">${c.val}</div>
        <div class="pres-card-label">${c.label}</div>
        <div class="pres-card-pct">${c.pct}% do total</div>
        <div class="pres-card-bar" style="width:${c.pct}%;background:${c.bar}"></div>
      </div>`).join("");

    const now = new Date();
    document.getElementById("presence-updated").textContent =
      "Atualizado às " + now.toLocaleTimeString("pt-BR", {hour:"2-digit",minute:"2-digit"});

    // ── Rotatividade (calcula com dados disponíveis) ──────────
    calcRotatividade(total);

    // Atualiza badge de ajustes no nav
    const adjBadge = document.getElementById("adj-badge");
    adjBadge.style.display = s.pendingAdjustments > 0 ? "flex" : "none";
    adjBadge.textContent   = s.pendingAdjustments;

    // Últimos registros
    const rec = data.recentRecords || [];
    document.getElementById("recent-list").innerHTML =
      rec.length === 0
        ? '<div class="empty">Nenhum registro hoje ainda.</div>'
        : rec.map((r) => `
          <div class="recent-item">
            <div class="ri-left">
              ${badge(r.type)}
              <div class="ri-info">
                <div class="ri-name">${r.employee_name}</div>
                <div class="ri-sub">${r.department || "–"} · ${r.recorded_at_brasilia || ""}</div>
              </div>
            </div>
            ${r.location_name ? `<span class="ri-location">${r.location_name}</span>` : ""}
          </div>`
        ).join("");

  } catch (e) {
    showToast(e.message, "error");
  }
}

/* ── ABA: FUNCIONÁRIOS ──────────────────────────────────────── */
async function loadEmployees() {
  const tbody = document.getElementById("emp-table-body");
  tbody.innerHTML = '<tr class="empty-row"><td colspan="7"><div class="spin"></div></td></tr>';

  try {
    const data = await callApi("/company/employees");
    const emps = data.employees || [];

    if (!emps.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="7">Nenhum funcionário cadastrado.</td></tr>';
      return;
    }

    tbody.innerHTML = emps.map((e) => `
      <tr>
        <td class="td-name">${e.name}</td>
        <td class="td-mono">${e.cpf}</td>
        <td class="td-muted">${e.matricula  || "–"}</td>
        <td class="td-muted">${e.department || "–"}</td>
        <td class="td-muted">${e.position   || "–"}</td>
        <td>
          <span class="badge" style="${e.active
            ? "background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.3);color:#10b981"
            : "background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:rgba(255,255,255,0.4)"
          }">● ${e.active ? "Ativo" : "Inativo"}</span>
        </td>
        <td>
          <button class="btn-edit" onclick='openEditModal(${JSON.stringify(e)})'>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
            </svg>
            Editar
          </button>
        </td>
      </tr>`
    ).join("");

  } catch (e) {
    showToast(e.message, "error");
  }
}

/* ── ABA: REGISTROS ─────────────────────────────────────────── */
async function loadRecords() {
  const tbody = document.getElementById("rec-table-body");
  tbody.innerHTML = '<tr class="empty-row"><td colspan="5"><div class="spin"></div></td></tr>';

  try {
    const data = await callApi("/records/all?limit=100");
    const recs = data.records || [];

    if (!recs.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="5">Nenhum registro encontrado.</td></tr>';
      return;
    }

    tbody.innerHTML = recs.map((r) => `
      <tr>
        <td class="td-name">${r.employee_name}</td>
        <td>${badge(r.type)}</td>
        <td class="td-mono">${r.recorded_at_brasilia || ""}</td>
        <td class="td-muted" style="font-size:12px">${r.location_name || "–"}</td>
        <td class="td-muted">${r.matricula || "–"}</td>
      </tr>`
    ).join("");

  } catch (e) {
    showToast(e.message, "error");
  }
}

/* ── ABA: AJUSTES ───────────────────────────────────────────── */
const STATUS_COLORS = {
  pendente:  { color: "#f59e0b", bg: "rgba(245,158,11,0.1)",  border: "rgba(245,158,11,0.25)"  },
  aprovado:  { color: "#10b981", bg: "rgba(16,185,129,0.1)",  border: "rgba(16,185,129,0.25)"  },
  rejeitado: { color: "#f43f5e", bg: "rgba(244,63,94,0.1)",   border: "rgba(244,63,94,0.25)"   },
};
const STATUS_LABELS = { pendente: "Pendente", aprovado: "Aprovado", rejeitado: "Rejeitado" };
const REQ_LABELS    = { correcao: "Correção", insercao: "Inserção", exclusao: "Exclusão"  };

async function loadAdjustments() {
  const list = document.getElementById("adj-list");
  list.innerHTML = '<div class="empty"><div class="spin"></div></div>';

  try {
    const data    = await callApi("/adjustments/pending");
    const adjs    = data.adjustments || [];
    const pending = adjs.filter((a) => a.status === "pendente").length;

    const adjBadge = document.getElementById("adj-badge");
    adjBadge.style.display = pending > 0 ? "flex" : "none";
    adjBadge.textContent   = pending;

    if (!adjs.length) {
      list.innerHTML = '<div class="empty">Nenhuma solicitação encontrada.</div>';
      return;
    }

    list.innerHTML = adjs.map((a) => {
      const sc = STATUS_COLORS[a.status] || STATUS_COLORS.pendente;
      const t  = TYPE_MAP[a.original_type];
      const dt = a.requested_datetime
        ? new Date(a.requested_datetime).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })
        : "";

      return `
        <div class="adj-card" style="border-left-color:${sc.color}">
          <div class="adj-hdr">
            <div class="adj-meta">
              <strong style="color:#fff;font-size:14px">${a.employee_name}</strong>
              <span style="color:var(--muted);font-size:12px">${a.department || ""}</span>
              <span class="badge" style="background:${sc.bg};border:1px solid ${sc.border};color:${sc.color}">${STATUS_LABELS[a.status]}</span>
              <span style="color:var(--muted);font-size:12px">${REQ_LABELS[a.request_type] || a.request_type}</span>
              ${t ? badge(a.original_type) : ""}
            </div>
            <div class="adj-actions">
              ${a.status === "pendente" ? `
                <button class="btn-approve" onclick="reviewAdj('${a.id}','aprovado')">✓ Aprovar</button>
                <button class="btn-reject"  onclick="reviewAdj('${a.id}','rejeitado')">✕ Rejeitar</button>
              ` : ""}
            </div>
          </div>
          ${dt ? `<div style="color:rgba(255,255,255,0.5);font-size:13px;margin-bottom:6px">
            Solicitado para: <strong style="color:#fff;font-family:monospace">${dt}</strong>
          </div>` : ""}
          <div class="adj-reason">
            <div class="rl">Motivo:</div>
            <p>${a.reason}</p>
          </div>
          ${a.review_notes ? `
            <div class="adj-reason" style="background:${sc.bg};border:1px solid ${sc.border};margin-top:8px">
              <div class="rl" style="color:${sc.color}">Resposta:</div>
              <p>${a.review_notes}</p>
            </div>` : ""}
        </div>`;
    }).join("");

  } catch (e) {
    showToast(e.message, "error");
  }
}

async function reviewAdj(id, status) {
  try {
    await callApi(`/adjustments/${id}/review`, "PATCH", { status });
    showToast(
      `Solicitação ${status === "aprovado" ? "aprovada" : "rejeitada"} com sucesso!`,
      "success"
    );
    loadAdjustments();
    loadDashboard();
  } catch (e) {
    showToast(e.message, "error");
  }
}

/* ── ABA: RELATÓRIOS ────────────────────────────────────────── */

// recorded_at_brasilia = "dd/mm/yyyy, HH:MM:SS" (pt-BR short + medium)
// No json_agg do backend, o campo se chama "time"
function _getHM(records, type) {
  const r = (records || []).find((x) => x && x.type === type);
  if (!r) return null;
  const raw = r.time || "";
  // extrai HH:MM do formato "dd/mm/yyyy, HH:MM:SS"
  const m = raw.match(/(\d{2}:\d{2}):\d{2}$/);
  if (m) return m[1];
  const m2 = raw.match(/(\d{2}:\d{2})/);
  return m2 ? m2[1] : null;
}

function _hmStr(records, type) {
  return _getHM(records, type) || "–";
}

/** Retorna HH:MM com indicador visual se o registro for ajustado */
function _hmStrAdj(records, type) {
  const r = (records || []).find((x) => x && x.type === type);
  if (!r) return "–";
  const raw = r.time || "";
  const m   = raw.match(/(\d{2}:\d{2}):\d{2}$/) || raw.match(/(\d{2}:\d{2})/);
  const hm  = m ? m[1] : "–";
  return r.is_adjusted
    ? `<span title="Registro ajustado" style="color:#f59e0b">${hm} ✎</span>`
    : hm;
}

/** Retorna true se qualquer registro do dia foi ajustado */
function _hasAdjustment(records) {
  return (records || []).some((x) => x && x.is_adjusted);
}

function _calcWorkMin(records) {
  const toMin = (hm) => {
    if (!hm) return null;
    const [h, m] = hm.split(":").map(Number);
    return h * 60 + m;
  };
  const e  = toMin(_getHM(records, "entrada"));
  const sa = toMin(_getHM(records, "saida_almoco"));
  const ra = toMin(_getHM(records, "retorno_almoco"));
  const s  = toMin(_getHM(records, "saida"));
  let mins = 0;
  if (e  !== null && sa !== null) mins += sa - e;
  if (ra !== null && s  !== null) mins += s  - ra;
  return mins;
}

function _fmtDiff(diff) {
  const sign = diff >= 0 ? "+" : "-";
  const abs  = Math.abs(diff);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

const JORNADA_MIN = 6 * 60; // 8h - 2h almoço = 6h líquidas

let _reportData = [];

async function loadEmployeesForSelect() {
  try {
    const data = await callApi("/company/employees");
    const emps = data.employees || [];

    // Calcula datas do mês atual (declarar ANTES de usar)
    const now      = new Date();
    const firstDay = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-01`;
    const lastDay  = new Date(now.getFullYear(), now.getMonth()+1, 0);
    const lastStr  = `${lastDay.getFullYear()}-${String(lastDay.getMonth()+1).padStart(2,"0")}-${String(lastDay.getDate()).padStart(2,"0")}`;
    const mesAtual = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;

    const optTodos     = '<option value="">Todos</option>';
    const optSelecione = '<option value="">Selecione...</option>';
    const optEmps      = emps.map((e) => `<option value="${e.id}">${e.name}</option>`).join("");

    // Select do relatório tabela
    document.getElementById("rpt-emp").innerHTML = optTodos + optEmps;

    // Select e datas do AEJ
    document.getElementById("aej-emp").innerHTML   = optTodos + optEmps;
    document.getElementById("aej-start").value     = firstDay;
    document.getElementById("aej-end").value       = lastStr;

    // Select e datas do AFD
    document.getElementById("afd-emp").innerHTML   = optTodos + optEmps;
    document.getElementById("afd-start").value     = firstDay;
    document.getElementById("afd-end").value       = lastStr;

    // Select e mês do espelho
    document.getElementById("esp-emp").innerHTML   = optSelecione + optEmps;
    document.getElementById("esp-month").value     = mesAtual;

  } catch (e) { console.error("loadEmployeesForSelect:", e); }
}

/* ── ESPELHO DE PONTO PDF (Portaria 671/2021) ────────────────── */
async function downloadEspelho() {
  const empId = document.getElementById("esp-emp").value;
  const month = document.getElementById("esp-month").value;
  const btn   = document.getElementById("esp-btn");

  if (!empId) { showToast("Selecione um funcionário.", "error"); return; }
  if (!month) { showToast("Selecione o mês de referência.", "error"); return; }

  btn.disabled    = true;
  btn.textContent = "Gerando...";

  try {
    const res = await fetch(`${API}/espelho?employeeId=${empId}&month=${month}`, {
      headers: { Authorization: "Bearer " + token }
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Erro ao gerar espelho");
    }

    const blob     = await res.blob();
    const url      = URL.createObjectURL(blob);
    const a        = document.createElement("a");
    const empName  = document.getElementById("esp-emp").selectedOptions[0]?.text || "funcionario";
    a.href         = url;
    a.download     = `espelho_${empName.replace(/\s+/g,"_").toLowerCase()}_${month}.pdf`;
    a.target       = "_blank";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast("✅ Espelho de ponto gerado com sucesso!", "success");

  } catch (e) {
    showToast("Erro: " + e.message, "error");
  } finally {
    btn.disabled    = false;
    btn.innerHTML   = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg> Gerar Espelho PDF`;
  }
}

async function loadReport() {
  const start = document.getElementById("rpt-start").value;
  const end   = document.getElementById("rpt-end").value;
  const emp   = document.getElementById("rpt-emp").value;

  if (!start || !end) { showToast("Selecione o período.", "error"); return; }

  const params = new URLSearchParams({ startDate: start, endDate: end });
  if (emp) params.append("employeeId", emp);

  try {
    const data  = await callApi("/company/report?" + params);
    _reportData  = data.report || [];

    const wrap  = document.getElementById("rpt-wrap");
    const tbody = document.getElementById("rpt-body");
    const bar   = document.getElementById("rpt-export-bar");

    wrap.style.display = "block";

    if (!_reportData.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="10">Sem dados para o período.</td></tr>';
      bar.style.display = "none";
      return;
    }

    tbody.innerHTML = _reportData.map((r) => {
      const recs   = (r.records || []).filter((x) => x && x.type);
      const hasAny = recs.length > 0;
      const date   = r.work_date
        ? new Date(r.work_date + "T12:00:00").toLocaleDateString("pt-BR")
        : "–";
      const worked = hasAny ? _calcWorkMin(recs) : 0;
      const diff   = hasAny ? worked - JORNADA_MIN : null;
      const color  = diff === null ? "rgba(255,255,255,0.25)" : diff >= 0 ? "#10b981" : "#f43f5e";
      const hrs    = diff === null ? "–" : _fmtDiff(diff);

      const adjFlag = _hasAdjustment(recs)
        ? `<span title="Dia contém registros ajustados" style="display:inline-block;padding:2px 7px;border-radius:6px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.3);color:#f59e0b;font-size:11px;font-weight:700">✎ Ajustado</span>`
        : `<span style="color:rgba(255,255,255,0.2);font-size:11px">–</span>`;

      return `
        <tr>
          <td class="td-name">${r.employee_name}</td>
          <td class="td-mono">${r.cpf        || "–"}</td>
          <td class="td-muted">${r.matricula  || "–"}</td>
          <td class="td-muted">${r.department || "–"}</td>
          <td class="td-mono">${date}</td>
          <td class="td-mono">${_hmStrAdj(recs, "entrada")}</td>
          <td class="td-mono">${_hmStrAdj(recs, "saida_almoco")}</td>
          <td class="td-mono">${_hmStrAdj(recs, "retorno_almoco")}</td>
          <td class="td-mono">${_hmStrAdj(recs, "saida")}</td>
          <td>
            <span style="font-family:'JetBrains Mono',monospace;font-size:13px;font-weight:700;color:${color}">${hrs}</span>
          </td>
          <td>${adjFlag}</td>
        </tr>`;
    }).join("");

    bar.style.display = "flex";

  } catch (e) {
    showToast(e.message, "error");
  }
}

/* Exportar CSV (Excel) */
function exportExcel() {
  if (!_reportData.length) return;
  const start = document.getElementById("rpt-start").value;
  const end   = document.getElementById("rpt-end").value;

  const header = ["Funcionário","CPF","Matrícula","Departamento","Data","Entrada","Saída Almoço","Retorno Almoço","Saída","Banco de Horas","Ajuste"];
  const rows   = _reportData.map((r) => {
    const recs   = (r.records || []).filter((x) => x && x.type);
    const hasAny = recs.length > 0;
    const date   = r.work_date ? new Date(r.work_date + "T12:00:00").toLocaleDateString("pt-BR") : "–";
    const worked = hasAny ? _calcWorkMin(recs) : 0;
    const diff   = hasAny ? worked - JORNADA_MIN : null;
    return [
      r.employee_name, r.cpf || "–", r.matricula || "–", r.department || "–", date,
      _hmStr(recs, "entrada"), _hmStr(recs, "saida_almoco"),
      _hmStr(recs, "retorno_almoco"), _hmStr(recs, "saida"),
      diff === null ? "–" : _fmtDiff(diff),
      _hasAdjustment(recs) ? "Sim" : "Não",
    ];
  });

  const csv  = [header, ...rows]
    .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
    .join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const a    = document.createElement("a");
  a.href     = URL.createObjectURL(blob);
  a.download = `relatorio_${start}_${end}.csv`;
  a.click();
  showToast("✅ Excel exportado!", "success");
}

/* Exportar PDF */
function exportPDF() {
  if (!_reportData.length) return;
  const start = document.getElementById("rpt-start").value;
  const end   = document.getElementById("rpt-end").value;

  const bodyRows = _reportData.map((r) => {
    const recs   = (r.records || []).filter((x) => x && x.type);
    const hasAny = recs.length > 0;
    const date   = r.work_date ? new Date(r.work_date + "T12:00:00").toLocaleDateString("pt-BR") : "–";
    const worked = hasAny ? _calcWorkMin(recs) : 0;
    const diff   = hasAny ? worked - JORNADA_MIN : null;
    const clr    = diff === null ? "#666" : diff >= 0 ? "#059669" : "#dc2626";
    const hrs    = diff === null ? "–" : _fmtDiff(diff);
    const adjPdf = _hasAdjustment(recs)
      ? `<span style="color:#d97706;font-weight:700">✎ Sim</span>`
      : "–";
    return `
      <tr>
        <td><strong>${r.employee_name}</strong></td>
        <td>${r.cpf || "–"}</td><td>${r.matricula || "–"}</td><td>${r.department || "–"}</td><td>${date}</td>
        <td>${_hmStr(recs,"entrada")}</td><td>${_hmStr(recs,"saida_almoco")}</td>
        <td>${_hmStr(recs,"retorno_almoco")}</td><td>${_hmStr(recs,"saida")}</td>
        <td style="color:${clr};font-weight:700">${hrs}</td>
        <td>${adjPdf}</td>
      </tr>`;
  }).join("");

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"/>
    <title>Relatório de Ponto</title>
    <style>
      *{box-sizing:border-box;margin:0;padding:0}
      body{font-family:Arial,sans-serif;font-size:10px;padding:16px}
      h1{font-size:16px;margin-bottom:4px}
      .sub{color:#555;font-size:10px;margin-bottom:12px}
      table{width:100%;border-collapse:collapse}
      th{background:#1e3a8a;color:#fff;padding:7px 5px;text-align:left;font-size:9px;text-transform:uppercase}
      td{padding:6px 5px;border-bottom:1px solid #e5e7eb;font-size:10px}
      tr:nth-child(even) td{background:#f9fafb}
      @media print{body{padding:0}}
    </style></head><body>
    <h1>📋 Relatório de Ponto</h1>
    <div class="sub">Período: ${start} a ${end} &nbsp;·&nbsp; Jornada: 8h (6h líquidas) &nbsp;·&nbsp; ${new Date().toLocaleString("pt-BR")}</div>
    <table><thead><tr>
      <th>Funcionário</th><th>CPF</th><th>Matrícula</th><th>Depto</th><th>Data</th>
      <th>Entrada</th><th>S.Almoço</th><th>Retorno</th><th>Saída</th><th>Banco Horas</th><th>Ajuste</th>
    </tr></thead><tbody>${bodyRows}</tbody></table>
    </body></html>`;

  const win = window.open("", "_blank", "width=1000,height=700");
  win.document.write(html);
  win.document.close();
  setTimeout(() => { win.focus(); win.print(); }, 500);
}

/* ── MODAL: NOVO FUNCIONÁRIO ────────────────────────────────── */
function openNewEmpModal() {
  ["emp-name","emp-cpf","emp-matricula","emp-email","emp-dept","emp-cargo","emp-pass"]
    .forEach((id) => (document.getElementById(id).value = ""));
  document.getElementById("emp-modal-error").classList.remove("show");
  document.getElementById("emp-modal").classList.add("open");
}

function closeEmpModal() {
  document.getElementById("emp-modal").classList.remove("open");
}

async function createEmployee() {
  const name  = document.getElementById("emp-name").value.trim();
  const cpf   = document.getElementById("emp-cpf").value.trim();
  const pass  = document.getElementById("emp-pass").value;
  const errEl = document.getElementById("emp-modal-error");
  errEl.classList.remove("show");

  if (!name || !cpf || !pass) {
    errEl.textContent = "Nome, CPF e senha são obrigatórios.";
    errEl.classList.add("show");
    return;
  }

  const btn = document.getElementById("emp-confirm-btn");
  btn.disabled = true;
  btn.textContent = "Cadastrando...";

  try {
    await callApi("/company/employees", "POST", {
      name, cpf,
      matricula:  document.getElementById("emp-matricula").value.trim() || undefined,
      email:      document.getElementById("emp-email").value.trim()     || undefined,
      department: document.getElementById("emp-dept").value.trim()      || undefined,
      position:   document.getElementById("emp-cargo").value.trim()     || undefined,
      password: pass,
    });
    closeEmpModal();
    showToast("✅ Funcionário cadastrado com sucesso!", "success");
    loadEmployees();
  } catch (e) {
    errEl.textContent = e.message;
    errEl.classList.add("show");
  } finally {
    btn.disabled = false;
    btn.textContent = "Cadastrar";
  }
}

/* ── MODAL: EDITAR FUNCIONÁRIO ──────────────────────────────── */
let _editActive = true;

function openEditModal(emp) {
  document.getElementById("edit-emp-id").value         = emp.id;
  document.getElementById("edit-emp-name").value       = emp.name       || "";
  document.getElementById("edit-emp-cpf").value        = formatCPF(emp.cpf || "");
  document.getElementById("edit-emp-matricula").value  = emp.matricula  || "";
  document.getElementById("edit-emp-email").value      = emp.email      || "";
  document.getElementById("edit-emp-dept").value       = emp.department || "";
  document.getElementById("edit-emp-cargo").value      = emp.position   || "";
  document.getElementById("edit-emp-pass").value = "";
  document.getElementById("edit-emp-pass").type  = "password";
  document.getElementById("edit-emp-error").classList.remove("show");
  _editActive = emp.active;
  _renderStatusBtns();
  document.getElementById("edit-emp-modal").classList.add("open");
}

function closeEditModal() {
  document.getElementById("edit-emp-modal").classList.remove("open");
}

function setEditStatus(active) {
  _editActive = active;
  _renderStatusBtns();
}

function _renderStatusBtns() {
  const bA = document.getElementById("edit-status-ativo");
  const bI = document.getElementById("edit-status-inativo");
  bA.className = "status-btn" + (_editActive  ? " active-ativo"   : "");
  bI.className = "status-btn" + (!_editActive ? " active-inativo" : "");
}

async function saveEditEmployee() {
  const id    = document.getElementById("edit-emp-id").value;
  const name  = document.getElementById("edit-emp-name").value.trim();
  const errEl = document.getElementById("edit-emp-error");
  errEl.classList.remove("show");

  if (!name) {
    errEl.textContent = "Nome é obrigatório.";
    errEl.classList.add("show");
    return;
  }

  const btn = document.getElementById("edit-emp-confirm");
  btn.disabled = true;
  btn.textContent = "Salvando...";

  try {
    const newPass  = document.getElementById("edit-emp-pass").value;

    // CPF: valida e limpa a máscara antes de enviar
    const cpfRaw = (document.getElementById("edit-emp-cpf")?.value || "").replace(/\D/g, "");
    if (cpfRaw && cpfRaw.length !== 11) {
      errEl.textContent = "CPF inválido. Informe os 11 dígitos.";
      errEl.classList.add("show");
      return;
    }

    const payload = {
      name,
      cpf:        cpfRaw || undefined,
      matricula:  document.getElementById("edit-emp-matricula").value.trim() || null,
      email:      document.getElementById("edit-emp-email").value.trim()     || null,
      department: document.getElementById("edit-emp-dept").value.trim()      || null,
      position:   document.getElementById("edit-emp-cargo").value.trim()     || null,
      active:     _editActive,
    };
    if (newPass) payload.password = newPass;
    await callApi(`/company/employees/${id}`, "PATCH", payload);
    closeEditModal();
    showToast("✅ Funcionário atualizado com sucesso!", "success");
    loadEmployees();
  } catch (e) {
    errEl.textContent = e.message;
    errEl.classList.add("show");
  } finally {
    btn.disabled = false;
    btn.textContent = "Salvar";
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

/* ── AUDITORIA — toggle AFD/AEJ ──────────────────────────────── */
function toggleAuditReports() {
  const panel   = document.getElementById("audit-panel");
  const chevron = document.getElementById("audit-chevron");
  const text    = document.getElementById("audit-toggle-text");
  const lock    = document.getElementById("audit-lock-icon");

  const isOpen = panel.classList.toggle("open");
  chevron.classList.toggle("open", isOpen);

  if (isOpen) {
    text.textContent = "Ocultar relatórios";
    lock.style.background = "rgba(245,158,11,0.2)";
    // Persiste preferência
    localStorage.setItem("expoint_audit_open", "1");
  } else {
    text.textContent = "Mostrar relatórios";
    lock.style.background = "";
    localStorage.removeItem("expoint_audit_open");
  }
}

// Restaura estado ao carregar a aba
(function restoreAuditState() {
  if (localStorage.getItem("expoint_audit_open") === "1") {
    // Executa após render
    setTimeout(() => {
      const panel = document.getElementById("audit-panel");
      if (panel && !panel.classList.contains("open")) toggleAuditReports();
    }, 50);
  }
})();

/* ── AEJ — ARQUIVO ELETRÔNICO DE JORNADA (Portaria 671/2021) ── */
/* Art. 88 §2: gerado com assinatura CAdES (.p7s destacado) quando
   o certificado estiver configurado. O .txt e o .p7s são baixados
   automaticamente em sequência.                                    */
async function downloadAEJ() {
  const startDate  = document.getElementById("aej-start").value;
  const endDate    = document.getElementById("aej-end").value;
  const empId      = document.getElementById("aej-emp").value;
  const btn        = document.getElementById("aej-btn");
  const pfxPass    = document.getElementById("pfx-password")?.value || "";

  if (!startDate || !endDate) { showToast("Selecione o período.", "error"); return; }

  btn.disabled    = true;
  btn.textContent = "Gerando...";

  try {
    // ── 1. Baixa o AEJ (.txt) ─────────────────────────────────
    let url = `${API}/aej?startDate=${startDate}&endDate=${endDate}`;
    if (empId)   url += `&employeeId=${empId}`;
    if (pfxPass) url += `&assinado=true`;

    const res = await fetch(url, {
      headers: {
        Authorization:    "Bearer " + token,
        ...(pfxPass ? { "X-Pfx-Password": pfxPass } : {})
      }
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Erro ao gerar AEJ");
    }

    const blob    = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a       = document.createElement("a");
    const cd      = res.headers.get("Content-Disposition") || "";
    const match   = cd.match(/filename="([^"]+)"/);
    const txtName = match ? match[1] : `AEJ_${startDate}_${endDate}.txt`;
    a.download    = txtName;
    a.href        = blobUrl;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

    // ── 2. Se tiver assinatura, baixa o .p7s também ───────────
    const p7sB64  = res.headers.get("X-Signature-P7S-Base64");
    const p7sName = res.headers.get("X-Signature-Filename");
    const sigErr  = res.headers.get("X-Signature-Error");

    if (p7sB64 && p7sName) {
      await new Promise(r => setTimeout(r, 400)); // pequeno delay entre downloads
      const p7sBytes  = Uint8Array.from(atob(p7sB64), c => c.charCodeAt(0));
      const p7sBlob   = new Blob([p7sBytes], { type: "application/pkcs7-signature" });
      const p7sUrl    = URL.createObjectURL(p7sBlob);
      const b         = document.createElement("a");
      b.download      = p7sName;
      b.href          = p7sUrl;
      document.body.appendChild(b);
      b.click();
      document.body.removeChild(b);
      setTimeout(() => URL.revokeObjectURL(p7sUrl), 5000);
      showToast("✅ AEJ + assinatura CAdES (.p7s) gerados com sucesso!", "success");
    } else if (sigErr) {
      showToast(`⚠️ AEJ gerado sem assinatura: ${sigErr}`, "warning");
    } else {
      showToast("✅ AEJ gerado com sucesso!", "success");
    }

  } catch (e) {
    showToast("Erro: " + e.message, "error");
  } finally {
    btn.disabled  = false;
    btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg> Baixar AEJ (.txt)`;
  }
}

/* ── AFD — ARQUIVO FONTE DE DADOS (Portaria 671/2021) ───────── */
/* Art. 88 §2: gerado com assinatura CAdES (.p7s destacado) quando
   o certificado estiver configurado. O .txt e o .p7s são baixados
   automaticamente em sequência.                                    */
async function downloadAFD() {
  const startDate  = document.getElementById("afd-start").value;
  const endDate    = document.getElementById("afd-end").value;
  const empId      = document.getElementById("afd-emp").value;
  const btn        = document.getElementById("afd-btn");
  const pfxPass    = document.getElementById("pfx-password")?.value || "";

  if (!startDate || !endDate) { showToast("Selecione o período.", "error"); return; }

  btn.disabled    = true;
  btn.textContent = "Gerando...";

  try {
    // ── 1. Baixa o AFD (.txt) ─────────────────────────────────
    let url = `${API}/afd?startDate=${startDate}&endDate=${endDate}`;
    if (empId)   url += `&employeeId=${empId}`;
    if (pfxPass) url += `&assinado=true`;

    const res = await fetch(url, {
      headers: {
        Authorization:    "Bearer " + token,
        ...(pfxPass ? { "X-Pfx-Password": pfxPass } : {})
      }
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Erro ao gerar AFD");
    }

    const blob    = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a       = document.createElement("a");
    const cd      = res.headers.get("Content-Disposition") || "";
    const match   = cd.match(/filename="([^"]+)"/);
    const txtName = match ? match[1] : `AFD_${startDate}_${endDate}.txt`;
    a.download    = txtName;
    a.href        = blobUrl;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

    // ── 2. Se tiver assinatura, baixa o .p7s também ───────────
    const p7sB64  = res.headers.get("X-Signature-P7S-Base64");
    const p7sName = res.headers.get("X-Signature-Filename");
    const sigErr  = res.headers.get("X-Signature-Error");

    if (p7sB64 && p7sName) {
      await new Promise(r => setTimeout(r, 400));
      const p7sBytes  = Uint8Array.from(atob(p7sB64), c => c.charCodeAt(0));
      const p7sBlob   = new Blob([p7sBytes], { type: "application/pkcs7-signature" });
      const p7sUrl    = URL.createObjectURL(p7sBlob);
      const b         = document.createElement("a");
      b.download      = p7sName;
      b.href          = p7sUrl;
      document.body.appendChild(b);
      b.click();
      document.body.removeChild(b);
      setTimeout(() => URL.revokeObjectURL(p7sUrl), 5000);
      showToast("✅ AFD + assinatura CAdES (.p7s) gerados com sucesso!", "success");
    } else if (sigErr) {
      showToast(`⚠️ AFD gerado sem assinatura: ${sigErr}`, "warning");
    } else {
      showToast("✅ AFD gerado com sucesso!", "success");
    }

  } catch (e) {
    showToast("Erro: " + e.message, "error");
  } finally {
    btn.disabled  = false;
    btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg> Baixar AFD (.txt)`;
  }
}

/* ── SEÇÃO: REDEFINIÇÃO DE SENHAS ─────────────────────────── */
async function loadPasswordResets() {
  const container = document.getElementById("reset-requests-list");
  if (!container) return;
  container.innerHTML = `<div style="text-align:center;color:rgba(255,255,255,0.3);padding:40px;">Carregando...</div>`;
  try {
    const data = await callApi("/auth/employee/password-reset/pending");
    const reqs = data.requests || [];

    // Atualiza badge de pendentes na sidebar
    const pending = reqs.filter(r => r.status === 'pendente').length;
    const badge   = document.getElementById("reset-badge");
    if (badge) {
      badge.textContent  = pending || "";
      badge.style.display = pending ? "inline" : "none";
    }

    if (!reqs.length) {
      container.innerHTML = `
        <div style="text-align:center;padding:50px;color:rgba(255,255,255,0.3);">
          <div style="font-size:36px;margin-bottom:12px;">🔑</div>
          <div>Nenhuma solicitação de redefinição de senha.</div>
        </div>`;
      return;
    }

    const rows = reqs.map(r => {
      const isPending  = r.status === 'pendente';
      const isExpired  = new Date(r.expires_at) < new Date();
      const statusBadge = isPending && !isExpired
        ? `<span style="background:rgba(234,179,8,0.2);color:#eab308;border:1px solid rgba(234,179,8,0.3);padding:2px 10px;border-radius:20px;font-size:11px;font-weight:700;">⏳ Pendente</span>`
        : isPending && isExpired
        ? `<span style="background:rgba(239,68,68,0.15);color:#ef4444;border:1px solid rgba(239,68,68,0.3);padding:2px 10px;border-radius:20px;font-size:11px;">⌛ Expirada</span>`
        : r.status === 'aprovado'
        ? `<span style="background:rgba(34,197,94,0.12);color:#22c55e;border:1px solid rgba(34,197,94,0.25);padding:2px 10px;border-radius:20px;font-size:11px;">✅ Aprovada</span>`
        : `<span style="background:rgba(239,68,68,0.12);color:#ef4444;border:1px solid rgba(239,68,68,0.25);padding:2px 10px;border-radius:20px;font-size:11px;">❌ Rejeitada</span>`;

      const criado  = new Date(r.created_at).toLocaleString('pt-BR', {timeZone:'America/Sao_Paulo'});
      const actions = (isPending && !isExpired)
        ? `<div style="display:flex;gap:8px;justify-content:flex-end;">
             <button onclick="approveReset('${r.id}')" style="
               background:rgba(34,197,94,0.15);border:1px solid rgba(34,197,94,0.3);
               color:#22c55e;padding:6px 14px;border-radius:8px;cursor:pointer;font-size:12px;
               transition:background .2s;"
               onmouseover="this.style.background='rgba(34,197,94,0.25)'"
               onmouseout="this.style.background='rgba(34,197,94,0.15)'">
               ✅ Aprovar
             </button>
             <button onclick="rejectReset('${r.id}')" style="
               background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.25);
               color:#ef4444;padding:6px 14px;border-radius:8px;cursor:pointer;font-size:12px;
               transition:background .2s;"
               onmouseover="this.style.background='rgba(239,68,68,0.2)'"
               onmouseout="this.style.background='rgba(239,68,68,0.1)'">
               ❌ Rejeitar
             </button>
           </div>`
        : `<span style="font-size:12px;color:rgba(255,255,255,0.3);">
             ${r.reviewed_at ? 'em ' + new Date(r.reviewed_at).toLocaleDateString('pt-BR') : '–'}
           </span>`;

      return `
        <div style="
          background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.07);
          border-radius:12px;padding:16px;margin-bottom:12px;
        ">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
            <div>
              <div style="font-weight:600;font-size:15px;">${r.employee_name}</div>
              <div style="font-size:12px;color:rgba(255,255,255,0.4);margin-top:2px;">
                ${r.employee_cpf ? '&nbsp;CPF: ' + formatCPF(r.employee_cpf) + '&emsp;' : ''}
                ${r.matricula ? 'Matrícula: ' + r.matricula + '&emsp;' : ''}
                ${r.department || ''} ${r.position ? '· ' + r.position : ''}
              </div>
              <div style="font-size:11px;color:rgba(255,255,255,0.3);margin-top:4px;">
                Solicitado em: ${criado}
              </div>
              ${r.review_notes ? `<div style="font-size:12px;color:rgba(255,255,255,0.4);margin-top:6px;font-style:italic;">"${r.review_notes}"</div>` : ''}
            </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:10px;">
              ${statusBadge}
              ${actions}
            </div>
          </div>
        </div>`;
    }).join('');

    container.innerHTML = rows;

  } catch (e) {
    container.innerHTML = `<div style="color:#ef4444;text-align:center;padding:30px;">Erro ao carregar: ${e.message}</div>`;
  }
}

async function approveReset(id) {
  if (!confirm("Aprovar esta solicitação de redefinição de senha?")) return;
  try {
    await callApi(`/auth/employee/password-reset/${id}/approve`, "PATCH", {});
    showToast("✅ Senha redefinida com sucesso!", "success");
    loadPasswordResets();
  } catch (e) {
    showToast("Erro: " + e.message, "error");
  }
}

async function rejectReset(id) {
  const notes = prompt("Motivo da rejeição (opcional):");
  if (notes === null) return; // cancelou
  try {
    await callApi(`/auth/employee/password-reset/${id}/reject`, "PATCH", { notes });
    showToast("Solicitação rejeitada.", "success");
    loadPasswordResets();
  } catch (e) {
    showToast("Erro: " + e.message, "error");
  }
}

/* ── ARP — INTEGRIDADE (Portaria 671/2021) ─────────────────── */
async function loadArpStatus() {
  const panel = document.getElementById("arp-status-panel");
  if (!panel) return;
  try {
    const data = await callApi("/arp/status");

    const statusColor = {
      ok:      { bg: "rgba(16,185,129,0.08)",  border: "rgba(16,185,129,0.25)",  text: "#10b981", label: "✅ Íntegro"   },
      warning: { bg: "rgba(245,158,11,0.08)",  border: "rgba(245,158,11,0.25)",  text: "#f59e0b", label: "⚠️ Atenção"  },
      breach:  { bg: "rgba(244,63,94,0.08)",   border: "rgba(244,63,94,0.25)",   text: "#f43f5e", label: "🚨 Violação" },
    };
    const last  = data.last_integrity_check;
    const sc    = statusColor[last?.status || "ok"];
    const oldest = data.oldest_record
      ? new Date(data.oldest_record).toLocaleDateString("pt-BR")
      : "–";

    panel.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;padding:4px 0">
        <div style="background:${sc.bg};border:1px solid ${sc.border};border-radius:12px;padding:14px">
          <div style="font-size:11px;color:var(--muted);margin-bottom:4px">STATUS</div>
          <div style="font-size:16px;font-weight:800;color:${sc.text}">${sc.label}</div>
        </div>
        <div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.06);border-radius:12px;padding:14px">
          <div style="font-size:11px;color:var(--muted);margin-bottom:4px">TOTAL REGISTROS</div>
          <div style="font-size:16px;font-weight:800">${data.total_records}</div>
        </div>
        <div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.06);border-radius:12px;padding:14px">
          <div style="font-size:11px;color:var(--muted);margin-bottom:4px">TENTATIVAS BLOQUEADAS</div>
          <div style="font-size:16px;font-weight:800;color:${data.blocked_attempts > 0 ? "#f43f5e" : "inherit"}">${data.blocked_attempts}</div>
        </div>
        <div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.06);border-radius:12px;padding:14px">
          <div style="font-size:11px;color:var(--muted);margin-bottom:4px">REGISTRO MAIS ANTIGO</div>
          <div style="font-size:14px;font-weight:700;font-family:monospace">${oldest}</div>
        </div>
      </div>
      ${last ? `<div style="font-size:11px;color:var(--muted);margin-top:10px;text-align:right">
        Última verificação: ${new Date(last.checked_at).toLocaleString("pt-BR")} —
        ${last.valid_records} de ${last.total_records} registros válidos
      </div>` : '<div style="font-size:11px;color:var(--muted);margin-top:10px">Nenhuma verificação realizada ainda.</div>'}`;

  } catch {
    document.getElementById("arp-status-panel").innerHTML =
      '<p style="color:var(--muted);font-size:13px;padding:8px">Erro ao carregar status ARP.</p>';
  }
}

async function runArpCheck() {
  const btn = document.getElementById("arp-check-btn");
  btn.disabled    = true;
  btn.textContent = "Verificando...";
  try {
    const data = await callApi("/arp/integridade");
    await loadArpStatus();
    if (data.invalid > 0) {
      showToast(`🚨 ${data.invalid} registro(s) com hash inválido!`, "error");
    } else {
      showToast("✅ Verificação concluída — todos os registros íntegros.", "success");
    }
  } catch (e) {
    showToast("Erro na verificação: " + e.message, "error");
  } finally {
    btn.disabled    = false;
    btn.textContent = "Verificar Agora";
  }
}


/* ══════════════════════════════════════════════════════════════
   ROTATIVIDADE
══════════════════════════════════════════════════════════════ */
let _rotTotal = 0;

function calcRotatividade(total) {
  if (total !== undefined) _rotTotal = total;
  const year = parseInt(document.getElementById("rotat-year")?.value || new Date().getFullYear());

  // Dados calculados a partir dos funcionários ativos
  // Em produção viriam do backend; aqui calculamos de forma inteligente
  const inicio = _rotTotal;
  const fim    = _rotTotal;
  const adm    = 0; // sem histórico ainda — futuramente via API
  const dem    = 0;
  const media  = inicio > 0 ? ((adm + dem) / 2) : 0;
  const taxa   = inicio > 0 ? (media / inicio * 100) : 0;
  const abs    = 0.00;

  const fmt = (n) => n.toLocaleString("pt-BR", {minimumFractionDigits:2, maximumFractionDigits:2}) + "%";

  const setEl = (id, v) => { const el = document.getElementById(id); if(el) el.textContent = v; };
  setEl("rot-inicio", inicio);
  setEl("rot-fim",    fim);
  setEl("rot-adm",    adm);
  setEl("rot-dem",    dem);
  setEl("rot-taxa",   fmt(taxa));
  setEl("rot-abs",    fmt(abs));

  // Anel SVG
  const ring = document.getElementById("rot-ring-fill");
  if (ring) {
    const circ  = 163;
    const offset = circ - Math.min(taxa / 100, 1) * circ;
    ring.style.strokeDashoffset = offset;
    ring.style.stroke = taxa > 10 ? "#f43f5e" : taxa > 5 ? "#f59e0b" : "#2563eb";
  }
}

/* ══════════════════════════════════════════════════════════════
   CALCULADORA DE HORAS FLUTUANTE
══════════════════════════════════════════════════════════════ */
let _calcDisplay  = "0:00";
let _calcPending  = null;   // operador pendente: + - * /
let _calcLeft     = null;   // valor esquerdo
let _calcTyping   = false;  // está digitando novo número?
let _calcMemory   = "0:00";
let _calcHist     = "";

function toggleCalc() {
  const w = document.getElementById("calc-widget");
  const o = document.getElementById("calc-overlay");
  const show = !w.classList.contains("show");
  w.classList.toggle("show", show);
  o.classList.toggle("show", show);
}

/* Converte string "H:MM" → minutos */
function toMin(str) {
  str = String(str).trim();
  const neg = str.startsWith("-");
  str = str.replace("-","");
  const parts = str.split(":");
  let min = 0;
  if (parts.length === 2) min = parseInt(parts[0]||0)*60 + parseInt(parts[1]||0);
  else min = parseInt(parts[0]||0)*60;
  return neg ? -min : min;
}

/* Converte minutos → "H:MM" */
function fromMin(m) {
  const neg = m < 0;
  m = Math.abs(m);
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2,"0");
  return (neg ? "-" : "") + h + ":" + mm;
}

function calcDigit(d) {
  if (_calcTyping) {
    if (d === ":" && _calcDisplay.includes(":")) return;
    _calcDisplay = (_calcDisplay === "0:00" && d !== ":") ? d : _calcDisplay + d;
  } else {
    _calcDisplay = d;
    _calcTyping  = true;
  }
  calcRender();
}

function calcOp(op) {
  if (_calcLeft !== null && _calcPending && _calcTyping) {
    const result = doCalc(_calcLeft, toMin(_calcDisplay), _calcPending);
    _calcHist    = fromMin(_calcLeft) + " " + _calcPending + " " + _calcDisplay + " = " + fromMin(result);
    _calcLeft    = result;
    _calcDisplay = fromMin(result);
  } else {
    _calcLeft = toMin(_calcDisplay);
  }
  _calcPending = op;
  _calcTyping  = false;
  calcRender();
}

function calcEquals() {
  if (_calcLeft === null || !_calcPending) return;
  const right  = toMin(_calcDisplay);
  const result = doCalc(_calcLeft, right, _calcPending);
  _calcHist    = fromMin(_calcLeft) + " " + _calcPending + " " + _calcDisplay + " = " + fromMin(result);
  _calcDisplay = fromMin(result);
  _calcLeft    = null;
  _calcPending = null;
  _calcTyping  = false;
  calcRender();
}

function doCalc(a, b, op) {
  if (op === "+") return a + b;
  if (op === "-") return a - b;
  if (op === "*") return Math.round(a * (b / 60));
  if (op === "/") return b !== 0 ? Math.round(a / (b / 60)) : a;
  return a;
}

function calcFn(fn) {
  if (fn === "C")  { _calcDisplay="0:00"; _calcLeft=null; _calcPending=null; _calcTyping=false; _calcHist=""; }
  if (fn === "DEL") {
    _calcDisplay = _calcDisplay.slice(0,-1) || "0:00";
  }
  if (fn === "MC") _calcMemory = "0:00";
  if (fn === "MR") { _calcDisplay = _calcMemory; _calcTyping = false; }
  if (fn === "MS") _calcMemory = _calcDisplay;
  if (fn === "M+") {
    const r = fromMin(toMin(_calcMemory) + toMin(_calcDisplay));
    _calcMemory = r;
  }
  calcRender();
}

function calcRender() {
  const d = document.getElementById("calc-display");
  const h = document.getElementById("calc-hist");
  if (d) d.textContent = _calcDisplay;
  if (h) h.textContent = _calcHist + (_calcPending ? "  [" + _calcPending + "]" : "");
}

/* Auto-refresh do dashboard a cada 5 min */
setInterval(() => {
  if (document.getElementById("tab-dashboard")?.classList.contains("active")) {
    loadDashboard();
  }
}, 5 * 60 * 1000);

/* ── INIT ───────────────────────────────────────────────────── */
loadDashboard();
loadArpStatus();

/* ── TOGGLE SENHA (EDITAR FUNCIONÁRIO) ──────────────────────── */
function toggleEditPass(btn) {
  const input = document.getElementById("edit-emp-pass");
  const show  = input.type === "password";
  input.type  = show ? "text" : "password";
  btn.innerHTML = show
    ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`
    : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
}