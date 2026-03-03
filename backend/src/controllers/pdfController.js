/* ─────────────────────────────────────────────────────────────
   pdfController.js
   Gera comprovantes de registro de ponto em PDF conforme
   Portaria MTP nº 671/2021 (REP-P).

   Rotas que utilizam este controller:
     GET /api/records/:id/comprovante   → PDF de um registro
     GET /api/records/comprovantes/48h  → ZIP com todos nas últimas 48h
   ───────────────────────────────────────────────────────────── */

const PDFDocument = require('pdfkit');
const db          = require('../config/database');

/* ── NÚMERO INPI DO REP-P (Art.79 VII) ─────────────────────── */
const INPI_NUMBER = process.env.REP_P_INPI_NUMBER || '00000000000000000';
const sig         = require('../services/signatureService');

/* ── LABELS ─────────────────────────────────────────────────── */
const TYPE_LABELS = {
  entrada:        'Entrada',
  saida_almoco:   'Saída para Almoço',
  retorno_almoco: 'Retorno do Almoço',
  saida:          'Saída',
};

/* ── HELPER: busca registro completo com dados da empresa ───── */
async function fetchRecord(recordId, employeeId = null) {
  const params = [recordId];
  let where = 'tr.id = $1';
  if (employeeId) { where += ' AND tr.employee_id = $2'; params.push(employeeId); }

  const result = await db.query(`
    SELECT
      tr.id,
      tr.type,
      tr.recorded_at,
      tr.recorded_at_brasilia,
      tr.latitude,
      tr.longitude,
      tr.location_name,
      tr.ip_address,
      tr.is_adjusted,
      tr.nsr,
      tr.record_hash,
      tr.coletor_id,
      e.id          AS employee_id,
      e.name        AS employee_name,
      e.cpf         AS employee_cpf,
      e.matricula   AS employee_matricula,
      e.department  AS employee_department,
      e.position    AS employee_position,
      c.id          AS company_id,
      c.name        AS company_name,
      c.cnpj        AS company_cnpj,
      c.address     AS company_address
    FROM time_records tr
    JOIN employees    e ON e.id = tr.employee_id
    JOIN companies    c ON c.id = tr.company_id
    WHERE ${where}
  `, params);

  return result.rows[0] || null;
}

/* ── HELPER: monta o PDF e retorna o Buffer ─────────────────── */
function buildComprovantePDF(record) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const doc    = new PDFDocument({ size: 'A5', margin: 40 });

    doc.on('data',  chunk => chunks.push(chunk));
    doc.on('end',   ()    => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W       = doc.page.width  - 80; // largura útil
    const azul    = '#1d4ed8';
    const cinza   = '#64748b';
    const preto   = '#0f172a';
    const verde   = '#059669';
    const vermelho= '#dc2626';

    /* ── CABEÇALHO ── */
    doc.rect(0, 0, doc.page.width, 70).fill(azul);

    doc.fill('#fff')
       .font('Helvetica-Bold').fontSize(14)
       .text('COMPROVANTE DE REGISTRO DE PONTO', 40, 18, { width: W, align: 'center' });

    doc.font('Helvetica').fontSize(9)
       .text('Portaria MTP nº 671/2021 — REP-P', 40, 38, { width: W, align: 'center' });

    doc.moveDown(0.5);

    /* ── LINHA TIPO DE PONTO ── */
    doc.y = 85;
    const typeLabel = TYPE_LABELS[record.type] || record.type;
    const typeColor = {
      entrada:        '#059669',
      saida_almoco:   '#d97706',
      retorno_almoco: '#2563eb',
      saida:          '#dc2626',
    }[record.type] || preto;

    doc.roundedRect(40, doc.y, W, 32, 6)
       .fill(typeColor + '18');
    doc.fill(typeColor).font('Helvetica-Bold').fontSize(13)
       .text(typeLabel.toUpperCase(), 40, doc.y + 9, { width: W, align: 'center' });

    doc.y += 46;

    /* ── HORÁRIO ── */
    const [datePart, timePart] = (record.recorded_at_brasilia || '').split(', ');
    doc.fill(preto).font('Helvetica-Bold').fontSize(28)
       .text(timePart || '–', 40, doc.y, { width: W, align: 'center' });
    doc.fill(cinza).font('Helvetica').fontSize(10)
       .text(datePart || '–', 40, doc.y + 2, { width: W, align: 'center' });

    doc.y += 46;

    /* ── SEPARADOR ── */
    doc.moveTo(40, doc.y).lineTo(40 + W, doc.y).strokeColor('#e2e8f0').lineWidth(1).stroke();
    doc.y += 12;

    /* ── FUNÇÃO: linha de dado ── */
    function row(label, value, color = preto) {
      doc.fill(cinza).font('Helvetica').fontSize(8)
         .text(label.toUpperCase(), 40, doc.y, { width: 130 });
      doc.fill(color).font('Helvetica-Bold').fontSize(9)
         .text(value || '–', 180, doc.y, { width: W - 140 });
      doc.y += 16;
    }

    /* ── DADOS DO TRABALHADOR ── */
    doc.fill(azul).font('Helvetica-Bold').fontSize(9)
       .text('TRABALHADOR', 40, doc.y);
    doc.y += 14;

    row('Nome',        record.employee_name);
    row('CPF',         formatCPF(record.employee_cpf));
    row('Matrícula',   record.employee_matricula);
    row('Cargo',       record.employee_position);
    row('Departamento',record.employee_department);

    doc.y += 4;
    doc.moveTo(40, doc.y).lineTo(40 + W, doc.y).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
    doc.y += 10;

    /* ── DADOS DO EMPREGADOR ── */
    doc.fill(azul).font('Helvetica-Bold').fontSize(9)
       .text('EMPREGADOR', 40, doc.y);
    doc.y += 14;

    row('Empresa', record.company_name);
    row('CNPJ',    formatCNPJ(record.company_cnpj));
    row('Endereço',record.company_address);

    doc.y += 4;
    doc.moveTo(40, doc.y).lineTo(40 + W, doc.y).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
    doc.y += 10;

    /* ── DADOS TÉCNICOS ── */
    doc.fill(azul).font('Helvetica-Bold').fontSize(9)
       .text('DADOS TÉCNICOS', 40, doc.y);
    doc.y += 14;

    row('ID do Registro',  record.id);
    // Art.79 II — NSR (Número Sequencial de Registro)
    row('NSR',             record.nsr != null ? String(record.nsr).padStart(9,'0') : '–');
    // Art.79 VII — Número de registro no INPI (REP-P)
    row('Nº INPI (REP-P)', INPI_NUMBER);
    row('Localização',     record.location_name);
    if (record.latitude && record.longitude) {
      row('Coordenadas', `${Number(record.latitude).toFixed(6)}, ${Number(record.longitude).toFixed(6)}`);
    }
    row('Endereço IP',     record.ip_address);
    row('Registro Original', record.is_adjusted ? 'NÃO (ajustado)' : 'SIM', record.is_adjusted ? vermelho : verde);

    // Art.79 VIII — Código hash SHA-256 da marcação (exclusivo REP-P)
    if (record.record_hash) {
      doc.y += 4;
      doc.moveTo(40, doc.y).lineTo(40 + W, doc.y).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
      doc.y += 10;
      doc.fill(azul).font('Helvetica-Bold').fontSize(9)
         .text('INTEGRIDADE (SHA-256)', 40, doc.y);
      doc.y += 14;
      // Hash em fonte mono, quebrado em 2 linhas de 32 chars cada
      doc.fill('#374151').font('Helvetica').fontSize(7.5)
         .text('Hash SHA-256:', 40, doc.y);
      doc.y += 11;
      doc.fill('#111827').font('Helvetica').fontSize(7)
         .text(record.record_hash.slice(0, 32), 44, doc.y, { width: W - 4 });
      doc.y += 9;
      doc.fill('#111827').font('Helvetica').fontSize(7)
         .text(record.record_hash.slice(32), 44, doc.y, { width: W - 4 });
      doc.y += 12;
    }

    doc.y += 4;
    doc.moveTo(40, doc.y).lineTo(40 + W, doc.y).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
    doc.y += 10;

    /* ── NOTA ASSINATURA ── */
    doc.roundedRect(40, doc.y, W, 36, 4)
       .fill('#fef9c3');
    doc.fill('#92400e').font('Helvetica').fontSize(7.5)
       .text(
         '⚠ Este documento requer assinatura digital válida no padrão PAdES/ICP-Brasil para ' +
         'ter validade legal plena conforme Portaria MTP nº 671/2021. ' +
         'A assinatura deve ser realizada por certificado emitido por AC credenciada pelo ITI.',
         44, doc.y + 6, { width: W - 8 }
       );

    doc.y += 48;

    /* ── RODAPÉ ── */
    const geradoEm = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      dateStyle: 'short', timeStyle: 'medium',
    }).format(new Date());

    doc.fill(cinza).font('Helvetica').fontSize(7.5)
       .text(
         `Gerado em: ${geradoEm} (Horário de Brasília)  ·  Sistema ExPoint  ·  REP-P`,
         40, doc.y, { width: W, align: 'center' }
       );

    doc.end();
  });
}

/* ── HELPERS FORMATAÇÃO ─────────────────────────────────────── */
function formatCPF(cpf = '') {
  const c = cpf.replace(/\D/g, '');
  if (c.length !== 11) return cpf;
  return `${c.slice(0,3)}.${c.slice(3,6)}.${c.slice(6,9)}-${c.slice(9)}`;
}

function formatCNPJ(cnpj = '') {
  if (!cnpj) return '–';
  const c = cnpj.replace(/\D/g, '');
  if (c.length !== 14) return cnpj;
  return `${c.slice(0,2)}.${c.slice(2,5)}.${c.slice(5,8)}/${c.slice(8,12)}-${c.slice(12)}`;
}

function sanitizeFilename(str = '') {
  return str.replace(/[^a-z0-9_\-]/gi, '_').toLowerCase();
}

/* ══════════════════════════════════════════════════════════════
   ROTA 1 — GET /api/records/:id/comprovante
   Gera PDF de um registro específico.
   Funcionário só acessa o próprio; empresa acessa qualquer um.
══════════════════════════════════════════════════════════════ */
const getComprovante = async (req, res) => {
  try {
    const { id } = req.params;

    // Funcionário só pode acessar seus próprios registros
    const employeeFilter = req.user.role === 'employee' ? req.user.id : null;

    const record = await fetchRecord(id, employeeFilter);
    if (!record) return res.status(404).json({ error: 'Registro não encontrado.' });

    let pdfBuffer = await buildComprovantePDF(record);

    const [datePart] = (record.recorded_at_brasilia || '').split(', ');
    const dateStr    = (datePart || '').replace(/\//g, '-');
    const filename   = `comprovante_${sanitizeFilename(record.employee_name)}_${record.type}_${dateStr}.pdf`;

    // Assinatura digital opcional — exige pfxPassword no query param ou header
    const companyId   = req.user.role === 'company' ? req.user.id : record.company_id;
    const pfxPassword = req.query.pfxPassword || req.headers['x-pfx-password'];
    if (pfxPassword) {
      try {
        pdfBuffer = await sig.signPDF(pdfBuffer, companyId, pfxPassword, 'Comprovante de Ponto — Portaria MTP nº 671/2021');
        await sig.logSignature(companyId, 'comprovante', record.id, null, true);
      } catch (signErr) {
        await sig.logSignature(companyId, 'comprovante', record.id, null, false, signErr.message);
        // Retorna PDF sem assinatura mas com aviso no header
        res.setHeader('X-Signature-Error', signErr.message);
      }
    }

    res.setHeader('Content-Type',        'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.setHeader('Content-Length',      pdfBuffer.length);
    res.end(pdfBuffer);

  } catch (err) {
    console.error('Erro ao gerar comprovante:', err);
    res.status(500).json({ error: 'Erro ao gerar comprovante PDF.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   ROTA 2 — GET /api/records/comprovantes/48h
   Retorna lista dos registros das últimas 48h do funcionário
   para que o frontend possa baixar cada comprovante.
   (Portaria 671/2021 art. exige acesso nas últimas 48h)
══════════════════════════════════════════════════════════════ */
const getComprovantes48h = async (req, res) => {
  try {
    const employeeId = req.user.id;

    const result = await db.query(`
      SELECT
        tr.id,
        tr.type,
        tr.recorded_at_brasilia,
        tr.location_name,
        tr.is_adjusted
      FROM time_records tr
      WHERE tr.employee_id = $1
        AND tr.recorded_at >= NOW() - INTERVAL '48 hours'
      ORDER BY tr.recorded_at DESC
    `, [employeeId]);

    const records = result.rows.map(r => ({
      ...r,
      type_label:      TYPE_LABELS[r.type] || r.type,
      comprovante_url: `/api/records/${r.id}/comprovante`,
    }));

    res.json({ records, total: records.length });

  } catch (err) {
    console.error('Erro ao buscar comprovantes 48h:', err);
    res.status(500).json({ error: 'Erro ao buscar registros.' });
  }
};

module.exports = { getComprovante, getComprovantes48h };