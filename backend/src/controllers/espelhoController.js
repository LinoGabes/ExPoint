/* ─────────────────────────────────────────────────────────────
   espelhoController.js — Espelho de Ponto Eletrônico v2
   Portaria MTP nº 671/2021

   Layout profissional:
   - Cabeçalho: empresa + funcionário + horário contratual
   - Tabela: DATA | E1 | S1 | E2 | S2 | EXTRAS | FALTAS | BTOTAL | BSALDO
   - Ajustes: original em cinza acima + ajustado* em negrito abaixo
   - Totais + legenda + assinaturas
   ───────────────────────────────────────────────────────────── */

const PDFDocument = require('pdfkit');
const db          = require('../config/database');
const sig         = require('../services/signatureService');

function formatCPF(cpf = '') {
  const c = cpf.replace(/\D/g, '');
  return c.length === 11 ? `${c.slice(0,3)}.${c.slice(3,6)}.${c.slice(6,9)}-${c.slice(9)}` : cpf;
}
function formatCNPJ(cnpj = '') {
  if (!cnpj) return '–';
  const c = cnpj.replace(/\D/g, '');
  return c.length === 14 ? `${c.slice(0,2)}.${c.slice(2,5)}.${c.slice(5,8)}/${c.slice(8,12)}-${c.slice(12)}` : cnpj;
}
function parseHM(brasilia) {
  if (!brasilia) return null;
  const m = brasilia.match(/(\d{2}):(\d{2}):\d{2}$/);
  return m ? parseInt(m[1]) * 60 + parseInt(m[2]) : null;
}
function extractHM(brasilia) {
  if (!brasilia) return null;
  const m = brasilia.match(/(\d{2}:\d{2}):\d{2}$/);
  return m ? m[1] : null;
}
function fmtMin(min) {
  if (min === null || min === undefined) return '–';
  const abs = Math.abs(min);
  return `${String(Math.floor(abs/60)).padStart(2,'0')}:${String(abs%60).padStart(2,'0')}`;
}
function fmtDiff(diff) {
  if (diff === null) return '–';
  return (diff >= 0 ? '+' : '-') + fmtMin(diff);
}
function nomeMes(month) {
  const [ano, mes] = month.split('-');
  const meses = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho',
                 'Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  return `${meses[parseInt(mes)-1]}/${ano}`;
}
function diaSemanaIdx(dateStr) {
  return new Date(dateStr + 'T12:00:00').getDay();
}
const DIAS_SEMANA_LABELS = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];

async function fetchEspelhoData(companyId, employeeId, month) {
  const [year, mon] = month.split('-');
  const startDate   = `${month}-01`;
  const lastDay     = new Date(parseInt(year), parseInt(mon), 0).getDate();
  const endDate     = `${month}-${String(lastDay).padStart(2,'0')}`;

  const compResult = await db.query(
    `SELECT name, cnpj, address, phone FROM companies WHERE id = $1`, [companyId]
  );
  const company = compResult.rows[0];

  const empResult = await db.query(
    `SELECT name, cpf, matricula, department, position,
            work_hours_start, work_hours_end, lunch_duration_minutes, created_at
     FROM employees WHERE id = $1 AND company_id = $2`,
    [employeeId, companyId]
  );
  const employee = empResult.rows[0];
  if (!employee) return null;

  const recResult = await db.query(`
    SELECT DATE(recorded_at AT TIME ZONE 'America/Sao_Paulo') AS work_date,
           type, recorded_at_brasilia, is_adjusted, original_record_id
    FROM time_records
    WHERE employee_id = $1
      AND DATE(recorded_at AT TIME ZONE 'America/Sao_Paulo') BETWEEN $2 AND $3
    ORDER BY recorded_at ASC
  `, [employeeId, startDate, endDate]);

  const byDay = {};
  recResult.rows.forEach(r => {
    const day = r.work_date.toISOString().split('T')[0];
    if (!byDay[day]) byDay[day] = [];
    byDay[day].push(r);
  });

  return { company, employee, byDay, startDate, endDate, month, lastDay: parseInt(lastDay) };
}

function jornadaContratualMin(employee) {
  const [sh, sm] = (employee.work_hours_start || '08:00').split(':').map(Number);
  const [eh, em] = (employee.work_hours_end   || '17:00').split(':').map(Number);
  return ((eh * 60 + em) - (sh * 60 + sm)) - (employee.lunch_duration_minutes || 60);
}

/**
 * Calcula os minutos de horário noturno (22h–5h) reduzido em um intervalo.
 * CLT Art.73 §1: cada 52min30s de trabalho noturno = 1h computada.
 * Retorna os minutos EXTRAS gerados pela redução noturna.
 */
function calcNoturnoReducaoMin(inicioMin, fimMin) {
  // Normaliza para minutos do dia (0–1439)
  const NOTURNO_INI = 22 * 60;  // 1320 min
  const NOTURNO_FIM =  5 * 60;  // 300 min (dia seguinte)
  let reducao = 0;
  // Percorre cada minuto do intervalo e verifica se é noturno
  // (simplificado: calcula a interseção com o período noturno)
  let minutos = fimMin > inicioMin ? fimMin - inicioMin : (1440 - inicioMin) + fimMin;
  // Calcula interseção com período noturno
  let noturnos = 0;
  for (let m = 0; m < minutos; m++) {
    const t = (inicioMin + m) % 1440;
    if (t >= NOTURNO_INI || t < NOTURNO_FIM) noturnos++;
  }
  // Cada hora noturna real = 52min30s → redução = noturnos * (60/52.5 - 1)
  reducao = Math.round(noturnos * (60 / 52.5 - 1));
  return reducao;
}

async function buildEspelhoPDF(data) {
  const { company, employee, byDay, month, lastDay } = data;

  return new Promise((resolve, reject) => {
    const chunks = [];
    const doc    = new PDFDocument({ size: 'A4', margin: 28, bufferPages: true });
    doc.on('data',  c => chunks.push(c));
    doc.on('end',   () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const ML = 28;
    const PW = doc.page.width - 56;
    const C  = {
      preto: '#000000', escuro: '#1a1a1a', meio: '#555555',
      claro: '#888888', linha: '#cccccc', fundo: '#f5f5f5',
      cabTh: '#e8e8e8', branco: '#ffffff',
    };

    /* ── CABEÇALHO ── */
    doc.fontSize(7).font('Helvetica').fill(C.meio).text('EMPRESA:', ML, 28);
    doc.fontSize(13).font('Helvetica-Bold').fill(C.escuro).text((company.name || '').toUpperCase(), ML, 36);
    doc.moveTo(ML, 52).lineTo(ML + PW, 52).strokeColor(C.linha).lineWidth(0.5).stroke();

    const BLW = PW * 0.55;
    const BRW = PW * 0.42;
    let y = 56;

    function labelVal(label, val, x, yy, w, labelW) {
      const lw = labelW || 80;
      doc.fontSize(6.5).font('Helvetica').fill(C.claro).text(label + ':', x, yy, { width: lw });
      doc.fontSize(8).font('Helvetica-Bold').fill(C.escuro)
         .text((val || 'NÃO POSSUI').toString().toUpperCase(), x + lw, yy, { width: w - lw - 4 });
    }

    labelVal('CNPJ',     formatCNPJ(company.cnpj), ML,         y, BLW / 2);
    labelVal('INSCRIÇÃO','NÃO POSSUI',              ML + BLW/2, y, BLW / 2);
    y += 14;
    doc.fontSize(6.5).font('Helvetica').fill(C.claro).text('NOME:', ML, y);
    doc.fontSize(8).font('Helvetica-Bold').fill(C.escuro)
       .text(employee.name.toUpperCase(), ML + 6, y, { width: BLW * 0.6 });
    labelVal('Nº FOLHA', employee.matricula || '–', ML + BLW/2, y, BLW / 2);
    y += 14;
    labelVal('C.T.P.S.', '', ML, y, BLW / 2);
    labelVal('ADMISSÃO',
      employee.created_at ? new Date(employee.created_at).toLocaleDateString('pt-BR') : '–',
      ML + BLW/2, y, BLW / 2);
    y += 14;
    doc.fontSize(8).font('Helvetica-Bold').fill(C.escuro)
       .text(formatCPF(employee.cpf), ML + 8, y);
    y += 14;
    labelVal('FUNÇÃO',       employee.position,   ML, y, BLW);
    y += 14;
    labelVal('DEPARTAMENTO', employee.department, ML, y, BLW);
    y += 14;
    doc.fontSize(6.5).font('Helvetica').fill(C.claro).text('OBSERVAÇÃO:', ML, y);
    doc.moveTo(ML + 62, y + 6).lineTo(ML + BLW, y + 6).strokeColor(C.linha).lineWidth(0.3).stroke();
    y += 14;

    doc.moveTo(ML + BLW + 8, 56).lineTo(ML + BLW + 8, y).strokeColor(C.linha).lineWidth(0.3).stroke();

    /* ── TABELA HORÁRIO DE TRABALHO ── */
    const HX = ML + BLW + 16;
    let hy = 56;
    doc.fontSize(8).font('Helvetica-Bold').fill(C.escuro).text('HORÁRIO DE TRABALHO', HX, hy, { width: BRW });
    hy += 12;

    const hCols = ['DIA', 'ENTRADA 1', 'SAÍDA 1', 'ENTRADA 2', 'SAÍDA 2'];
    const hColW = BRW / hCols.length;
    doc.rect(HX, hy, BRW, 10).fill(C.cabTh);
    hCols.forEach((h, i) => {
      doc.fontSize(6).font('Helvetica-Bold').fill(C.escuro)
         .text(h, HX + i * hColW, hy + 2, { width: hColW, align: 'center' });
    });
    hy += 10;

    const hStart = (employee.work_hours_start || '08:00').slice(0, 5);
    const hEnd   = (employee.work_hours_end   || '17:00').slice(0, 5);
    const almMin = employee.lunch_duration_minutes || 60;
    const [sh, sm] = hStart.split(':').map(Number);
    const saH = sh + 4, saM = sm;
    const rtH = saH + Math.floor(almMin / 60), rtM = saM + (almMin % 60);
    const saAl = `${String(saH).padStart(2,'0')}:${String(saM).padStart(2,'0')}`;
    const rtAl = `${String(rtH).padStart(2,'0')}:${String(rtM).padStart(2,'0')}`;

    ['Segunda','Terça','Quarta','Quinta','Sexta','Sábado','Domingo'].forEach((d, i) => {
      const isWE = i >= 5;
      if (i % 2 === 1) doc.rect(HX, hy, BRW, 9).fill('#fafafa');
      doc.fontSize(6.5).font('Helvetica').fill(isWE ? C.claro : C.escuro)
         .text(d.toUpperCase(), HX, hy + 1.5, { width: hColW, align: 'center' });
      if (!isWE) {
        [hStart, saAl, rtAl, hEnd].forEach((v, j) => {
          doc.fontSize(6.5).font('Helvetica').fill(C.escuro)
             .text(v, HX + (j+1) * hColW, hy + 1.5, { width: hColW, align: 'center' });
        });
      }
      doc.moveTo(HX, hy + 9).lineTo(HX + BRW, hy + 9).strokeColor(C.linha).lineWidth(0.2).stroke();
      hy += 9;
    });

    doc.y = Math.max(y, hy) + 10;
    doc.moveTo(ML, doc.y).lineTo(ML + PW, doc.y).strokeColor(C.linha).lineWidth(0.5).stroke();
    doc.y += 6;

    doc.fontSize(9).font('Helvetica-Bold').fill(C.escuro)
       .text(`ESPELHO DE PONTO — ${nomeMes(month).toUpperCase()}`, ML, doc.y, { width: PW, align: 'center' });
    doc.y += 12;

    /* ── COLUNAS DA TABELA ── */
    const COLS = [
      { key: 'data',   label: 'DATA',      w: 68 },
      { key: 'e1',     label: 'ENTRADA 1', w: 40 },
      { key: 's1',     label: 'SAÍDA 1',   w: 40 },
      { key: 'e2',     label: 'ENTRADA 2', w: 40 },
      { key: 's2',     label: 'SAÍDA 2',   w: 40 },
      { key: 'extras', label: 'EXTRAS',    w: 34 },
      { key: 'faltas', label: 'FALTAS',    w: 34 },
      { key: 'btotal', label: 'BTOTAL',    w: 34 },
      { key: 'bsaldo', label: 'BSALDO',    w: PW - 68 - 160 - 102 },
    ];
    let cx = ML;
    COLS.forEach(c => { c.x = cx; cx += c.w; });

    function drawTableHeader(ty) {
      doc.rect(ML, ty, PW, 12).fill(C.cabTh);
      COLS.forEach((c, i) => {
        if (i > 0) doc.moveTo(c.x, ty).lineTo(c.x, ty + 12).strokeColor(C.linha).lineWidth(0.3).stroke();
        doc.fontSize(6.5).font('Helvetica-Bold').fill(C.escuro)
           .text(c.label, c.x + 2, ty + 3, { width: c.w - 4, align: 'center' });
      });
      return ty + 12;
    }

    let tableY   = drawTableHeader(doc.y);
    let rowCount = 0;
    let totalExtras = 0, totalFaltas = 0, bancoCum = 0;
    const jorMin = jornadaContratualMin(employee);

    for (let d = 1; d <= lastDay; d++) {
      const dateStr  = `${month}-${String(d).padStart(2,'0')}`;
      const dIdx     = diaSemanaIdx(dateStr);
      const dLabel   = DIAS_SEMANA_LABELS[dIdx];
      const isWeekend = dIdx === 0 || dIdx === 6;
      const recs     = byDay[dateStr] || [];

      // Verifica se algum tipo tem tanto original quanto ajustado (linha dupla)
      const types = ['entrada','saida_almoco','retorno_almoco','saida'];
      const hasDual = types.some(type => {
        const ofType = recs.filter(r => r.type === type);
        return ofType.some(r => r.is_adjusted) && ofType.some(r => !r.is_adjusted);
      });
      const rowH = hasDual ? 22 : 13;

      if (tableY + rowH > doc.page.height - 60) {
        doc.addPage();
        tableY = drawTableHeader(28);
        rowCount = 0;
      }

      const rowBg = isWeekend ? '#f9f9f9' : (rowCount % 2 === 0 ? C.branco : '#f9f9f9');
      doc.rect(ML, tableY, PW, rowH).fill(rowBg);
      COLS.forEach((c, i) => {
        if (i > 0) doc.moveTo(c.x, tableY).lineTo(c.x, tableY + rowH).strokeColor(C.linha).lineWidth(0.2).stroke();
      });
      doc.moveTo(ML, tableY + rowH).lineTo(ML + PW, tableY + rowH).strokeColor(C.linha).lineWidth(0.2).stroke();

      // DATA
      doc.fontSize(7).font('Helvetica-Bold').fill(C.escuro)
         .text(`${String(d).padStart(2,'0')}/${month.slice(5)} - ${dLabel}`,
               COLS[0].x + 3, tableY + (rowH > 13 ? 6 : 3), { width: COLS[0].w - 6 });

      if (!isWeekend) {
        const colKeys = ['e1','s1','e2','s2'];
        types.forEach((type, ti) => {
          const col    = COLS.find(c => c.key === colKeys[ti]);
          const ofType = recs.filter(r => r.type === type);
          const orig   = ofType.find(r => !r.is_adjusted);
          const adj    = ofType.find(r => r.is_adjusted);
          const origHM = orig ? extractHM(orig.recorded_at_brasilia) : null;
          const adjHM  = adj  ? extractHM(adj.recorded_at_brasilia)  : null;

          if (!origHM && !adjHM) {
            doc.fontSize(7).font('Helvetica').fill(C.claro)
               .text('–', col.x + 2, tableY + (rowH > 13 ? 6 : 3), { width: col.w - 4, align: 'center' });
          } else if (adjHM && origHM) {
            // Original em cinza acima, ajustado* em negrito abaixo
            doc.fontSize(6.5).font('Helvetica').fill(C.claro)
               .text(origHM, col.x + 2, tableY + 2, { width: col.w - 4, align: 'center' });
            doc.fontSize(7).font('Helvetica-Bold').fill(C.escuro)
               .text(adjHM + '*', col.x + 2, tableY + 12, { width: col.w - 4, align: 'center' });
          } else if (adjHM) {
            doc.fontSize(7).font('Helvetica-Bold').fill(C.escuro)
               .text(adjHM + '*', col.x + 2, tableY + (rowH > 13 ? 6 : 3), { width: col.w - 4, align: 'center' });
          } else {
            doc.fontSize(7).font('Helvetica').fill(C.escuro)
               .text(origHM, col.x + 2, tableY + (rowH > 13 ? 6 : 3), { width: col.w - 4, align: 'center' });
          }
        });

        // Calcula horas usando o melhor horário (ajustado se existe)
        function best(type) {
          const ofType = recs.filter(r => r.type === type);
          const rec    = ofType.find(r => r.is_adjusted) || ofType.find(r => !r.is_adjusted);
          return rec ? parseHM(rec.recorded_at_brasilia) : null;
        }
        const e = best('entrada'), sa = best('saida_almoco');
        const ra = best('retorno_almoco'), s = best('saida');

        let trabMin = null;
        if (e !== null && s !== null) {
          if (sa !== null && ra !== null) trabMin = (sa - e) + (s - ra);
          else if (sa !== null)           trabMin = sa - e;
          else                            trabMin = s - e;
          if (trabMin < 0) trabMin = null;
        }

        // Calcula redução de horário noturno se houver marcações no período noturno
        let noturnoReducao = 0;
        if (trabMin !== null && e !== null && s !== null) {
          noturnoReducao = calcNoturnoReducaoMin(e, s);
        }
        const trabMinComNoturno = trabMin !== null ? trabMin + noturnoReducao : null;
        const diffMin  = trabMinComNoturno !== null ? trabMinComNoturno - jorMin : null;
        const extraMin = diffMin !== null && diffMin > 0 ? diffMin : 0;
        const faltaMin = recs.length === 0 ? jorMin : (diffMin !== null && diffMin < 0 ? Math.abs(diffMin) : 0);

        totalExtras += extraMin;
        totalFaltas += faltaMin;
        bancoCum    += diffMin !== null ? diffMin : -jorMin;

        const textY2 = tableY + (rowH > 13 ? 6 : 3);

        const extC = COLS.find(c => c.key === 'extras');
        const fatC = COLS.find(c => c.key === 'faltas');
        const btoC = COLS.find(c => c.key === 'btotal');
        const bsaC = COLS.find(c => c.key === 'bsaldo');

        doc.fontSize(7).font('Helvetica').fill(extraMin > 0 ? C.escuro : C.claro)
           .text(extraMin > 0 ? fmtMin(extraMin) : '–', extC.x + 2, textY2, { width: extC.w - 4, align: 'center' });
        doc.fontSize(7).font('Helvetica').fill(faltaMin > 0 ? C.escuro : C.claro)
           .text(faltaMin > 0 ? fmtMin(faltaMin) : '–', fatC.x + 2, textY2, { width: fatC.w - 4, align: 'center' });
        doc.fontSize(7).font('Helvetica-Bold').fill(C.escuro)
           .text(diffMin !== null ? fmtDiff(diffMin) : (recs.length === 0 ? fmtDiff(-jorMin) : '–'),
                 btoC.x + 2, textY2, { width: btoC.w - 4, align: 'center' });
        doc.fontSize(7).font('Helvetica-Bold').fill(C.escuro)
           .text(fmtDiff(bancoCum), bsaC.x + 2, textY2, { width: bsaC.w - 4, align: 'center' });
      }

      tableY += rowH;
      rowCount++;
    }

    /* ── TOTAIS ── */
    if (tableY + 14 > doc.page.height - 50) { doc.addPage(); tableY = 28; }
    doc.rect(ML, tableY, PW, 14).fill(C.cabTh);
    COLS.forEach((c, i) => {
      if (i > 0) doc.moveTo(c.x, tableY).lineTo(c.x, tableY + 14).strokeColor(C.linha).lineWidth(0.3).stroke();
    });
    doc.fontSize(7).font('Helvetica-Bold').fill(C.escuro)
       .text('TOTAIS', COLS[0].x + 3, tableY + 4, { width: COLS[0].w - 6 });

    const extC = COLS.find(c => c.key === 'extras');
    const fatC = COLS.find(c => c.key === 'faltas');
    const btoC = COLS.find(c => c.key === 'btotal');
    const bsaC = COLS.find(c => c.key === 'bsaldo');

    doc.fontSize(7).font('Helvetica-Bold').fill(C.escuro)
       .text(fmtMin(totalExtras), extC.x + 2, tableY + 4, { width: extC.w - 4, align: 'center' });
    doc.fontSize(7).font('Helvetica-Bold').fill(C.escuro)
       .text(fmtMin(totalFaltas), fatC.x + 2, tableY + 4, { width: fatC.w - 4, align: 'center' });
    doc.fontSize(7).font('Helvetica-Bold').fill(C.escuro)
       .text(fmtDiff(bancoCum), btoC.x + 2, tableY + 4, { width: btoC.w - 4, align: 'center' });
    doc.fontSize(7).font('Helvetica-Bold').fill(C.escuro)
       .text(fmtDiff(bancoCum), bsaC.x + 2, tableY + 4, { width: bsaC.w - 4, align: 'center' });
    tableY += 14;

    /* ── LEGENDA ── */
    tableY += 8;
    doc.fontSize(6.5).font('Helvetica').fill(C.meio)
       .text('(*) Registro ajustado — horário original aparece acima em cinza; horário corrigido em negrito com *',
             ML, tableY, { width: PW });
    tableY += 10;
    doc.fontSize(6.5).font('Helvetica').fill(C.meio)
       .text('Portaria MTP nº 671/2021 — REP-P — Registros originais preservados conforme ARP',
             ML, tableY, { width: PW });
    tableY += 12;

    /* ── ASSINATURAS ── */
    if (tableY + 40 > doc.page.height - 30) { doc.addPage(); tableY = 28; }
    tableY += 6;
    const sigW = (PW - 20) / 2;
    doc.moveTo(ML, tableY + 24).lineTo(ML + sigW, tableY + 24).strokeColor(C.preto).lineWidth(0.5).stroke();
    doc.fontSize(7).font('Helvetica').fill(C.escuro)
       .text('Assinatura do Empregado', ML, tableY + 27, { width: sigW, align: 'center' });
    doc.moveTo(ML + sigW + 20, tableY + 24).lineTo(ML + PW, tableY + 24).strokeColor(C.preto).lineWidth(0.5).stroke();
    doc.fontSize(7).font('Helvetica').fill(C.escuro)
       .text('Assinatura / Carimbo do Empregador', ML + sigW + 20, tableY + 27, { width: sigW, align: 'center' });
    tableY += 42;

    /* ── AVISO ── */
    doc.roundedRect(ML, tableY, PW, 18, 3).fill('#fffde7');
    doc.fontSize(6).font('Helvetica').fill('#7a5c00')
       .text('⚠ Para validade legal plena (Portaria MTP nº 671/2021), este documento deve ser assinado digitalmente no padrão PAdES/ICP-Brasil.',
             ML + 5, tableY + 4, { width: PW - 10 });

    /* ── PAGINAÇÃO ── */
    const pages = doc.bufferedPageRange();
    const geradoEm = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium',
    }).format(new Date());
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(i);
      doc.fontSize(6).font('Helvetica').fill(C.claro)
         .text(`Gerado em: ${geradoEm}  ·  ExPoint  ·  Página ${i+1} de ${pages.count}`,
               ML, doc.page.height - 18, { width: PW, align: 'center' });
    }

    doc.end();
  });
}

const getEspelho = async (req, res) => {
  const companyId  = req.user.id;
  const { employeeId, month } = req.query;
  if (!employeeId) return res.status(400).json({ error: 'employeeId obrigatório.' });
  if (!month || !/^\d{4}-\d{2}$/.test(month))
    return res.status(400).json({ error: 'month obrigatório no formato YYYY-MM.' });
  try {
    const data = await fetchEspelhoData(companyId, employeeId, month);
    if (!data) return res.status(404).json({ error: 'Funcionário não encontrado.' });
    let pdfBuffer = await buildEspelhoPDF(data);
    const empName   = (data.employee.name || 'funcionario').replace(/\s+/g, '_').toLowerCase();
    const filename  = `espelho_${empName}_${month}.pdf`;

    // Assinatura digital opcional
    const pfxPassword = req.query.pfxPassword || req.headers['x-pfx-password'];
    if (pfxPassword) {
      try {
        pdfBuffer = await sig.signPDF(pdfBuffer, companyId, pfxPassword,
          `Espelho de Ponto ${month} — Portaria MTP nº 671/2021`);
        await sig.logSignature(companyId, 'espelho', `${data.employee.name}/${month}`, null, true);
      } catch (signErr) {
        await sig.logSignature(companyId, 'espelho', `${data.employee.name}/${month}`, null, false, signErr.message);
        res.setHeader('X-Signature-Error', signErr.message);
      }
    }

    res.setHeader('Content-Type',        'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.setHeader('Content-Length',      pdfBuffer.length);
    res.end(pdfBuffer);
  } catch (err) {
    console.error('Erro ao gerar espelho:', err);
    res.status(500).json({ error: 'Erro ao gerar espelho de ponto.' });
  }
};

module.exports = { getEspelho };