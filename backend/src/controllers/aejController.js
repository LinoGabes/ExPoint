/* ─────────────────────────────────────────────────────────────
   aejController.js v2 — AEJ: Arquivo Eletrônico de Jornada
   Layout oficial: gov.br/trabalho-e-emprego/pt-br/.../leiaute-do-arquivo-eletronico-de-jornada-aej.pdf
   Portaria MTP nº 671/2021

   Formato: delimitado por "|" (pipe)
   Codificação: ISO 8859-1
   Terminação: CR+LF

   Registros:
     01  Cabeçalho
     02  REPs utilizados
     03  Vínculos (empregados)
     04  Horário contratual
     05  Marcações (E/S/D)
     08  Identificação do PTRP
     99  Trailer

   Rota: GET /api/aej?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&employeeId=
   ───────────────────────────────────────────────────────────── */

const db = require('../config/database');

/* ── CONSTANTES ─────────────────────────────────────────────── */
const PTRP_NOME    = process.env.PTRP_NOME    || 'ExPoint';
const PTRP_VERSAO  = process.env.PTRP_VERSAO  || '1.0.0';
const PTRP_CNPJ    = process.env.PTRP_CNPJ    || '00000000000000'; // CNPJ do desenvolvedor
const PTRP_RAZAO   = process.env.PTRP_RAZAO   || 'Desenvolvedor ExPoint';
const PTRP_EMAIL   = process.env.PTRP_EMAIL   || 'contato@expoint.com.br';
const INPI_NUMBER  = process.env.REP_P_INPI_NUMBER || '00000000000000000';

/* ── HELPERS ────────────────────────────────────────────────── */
function cleanCNPJ(v) { return (v || '').replace(/\D/g, '').padStart(14, '0').slice(-14); }
function cleanCPF(v)  { return (v || '').replace(/\D/g, '').padStart(11, '0').slice(-11); }

function sanitize(str) {
  return (str || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ');
}

/** Formato data: AAAA-MM-dd */
function fmtD(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

/** Formato DH: AAAA-MM-ddThh:mm:00-0300 */
function fmtDH(dt) {
  const d   = new Date(dt);
  const brl = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(d);
  const g = (t) => brl.find(p => p.type === t)?.value || '00';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}:00-0300`;
}

/** Formato hora: hhmm */
function fmtH(timeStr) {
  if (!timeStr) return '';
  const [h, m] = timeStr.split(':');
  return `${String(h).padStart(2,'0')}${String(m).padStart(2,'0')}`;
}

/** Monta linha com campos separados por | */
function pipe(...fields) {
  return fields.join('|');
}

/* ══════════════════════════════════════════════════════════════
   REGISTRO 01 — Cabeçalho
   tipoReg|tpIdtEmpregador|idtEmpregador|caepf|cno|razaoOuNome|dataInicialAej|dataFinalAej|dataHoraGerAej|versaoAej
══════════════════════════════════════════════════════════════ */
function buildReg01(company, startDate, endDate) {
  return pipe(
    '01',
    '1',                              // CNPJ
    cleanCNPJ(company.cnpj),
    '',                               // CAEPF (vazio)
    '',                               // CNO (vazio)
    sanitize(company.name),
    fmtD(startDate),
    fmtD(endDate),
    fmtDH(new Date()),
    '001'                             // versão
  );
}

/* ══════════════════════════════════════════════════════════════
   REGISTRO 02 — REPs utilizados
   tipoReg|idRepAej|tpRep|nrRep
══════════════════════════════════════════════════════════════ */
function buildReg02() {
  return pipe(
    '02',
    '1',    // idRepAej = 1
    '3',    // tpRep = 3 (REP-P)
    INPI_NUMBER
  );
}

/* ══════════════════════════════════════════════════════════════
   REGISTRO 03 — Vínculos (por empregado)
   tipoReg|idtVinculoAej|cpf|nomeEmp
══════════════════════════════════════════════════════════════ */
function buildReg03(employee, idVinculo) {
  return pipe(
    '03',
    String(idVinculo),
    cleanCPF(employee.cpf),
    sanitize(employee.name)
  );
}

/* ══════════════════════════════════════════════════════════════
   REGISTRO 04 — Horário contratual
   tipoReg|codHorContratual|durJornada|hrEntrada01|hrSaida01|hrEntrada02|hrSaida02
══════════════════════════════════════════════════════════════ */
function buildReg04(employee, codHor) {
  const [sh, sm] = (employee.work_hours_start || '08:00').split(':').map(Number);
  const [eh, em] = (employee.work_hours_end   || '17:00').split(':').map(Number);
  const almMin   = employee.lunch_duration_minutes || 60;
  const durMin   = ((eh * 60 + em) - (sh * 60 + sm)) - almMin;

  // Calcula saída almoço e retorno
  const saH = sh + 4; const saM = sm;
  const rtM = saM + almMin % 60;
  const rtH = saH + Math.floor(almMin / 60) + Math.floor(rtM / 60);

  const hrEnt1  = fmtH(employee.work_hours_start);
  const hrSai1  = `${String(saH).padStart(2,'0')}${String(saM).padStart(2,'0')}`;
  const hrEnt2  = `${String(rtH).padStart(2,'0')}${String(rtM % 60).padStart(2,'0')}`;
  const hrSai2  = fmtH(employee.work_hours_end);

  return pipe(
    '04',
    codHor,
    String(durMin),
    hrEnt1,
    hrSai1,
    hrEnt2,
    hrSai2
  );
}

/* ══════════════════════════════════════════════════════════════
   REGISTRO 05 — Marcações
   tipoReg|idtVinculoAej|dataHoraMarc|idRepAej|tpMarc|seqEntSaida|fonteMarc|codHorContratual|motivo
══════════════════════════════════════════════════════════════ */
function buildReg05(record, idVinculo, codHor) {
  // Mapeamento: tipo → (tpMarc, seqEntSaida)
  // tpMarc: E=entrada, S=saída, D=desconsiderada
  // seqEntSaida: número do par entrada/saída
  const typeMap = {
    entrada:        { tpMarc: 'E', seq: 1 },
    saida_almoco:   { tpMarc: 'S', seq: 1 },
    retorno_almoco: { tpMarc: 'E', seq: 2 },
    saida:          { tpMarc: 'S', seq: 2 },
  };
  const mapped = typeMap[record.type] || { tpMarc: 'E', seq: 1 };

  // fonteMarc: O=original do REP, I=incluída manualmente (ajuste)
  const fonteMarc = record.is_adjusted ? 'I' : 'O';
  const motivo    = record.is_adjusted
    ? sanitize('Registro ajustado conforme solicitacao aprovada')
    : '';

  // codHorContratual: obrigatório apenas na primeira entrada (tpMarc=E, seq=1)
  const codHorField = (mapped.tpMarc === 'E' && mapped.seq === 1) ? codHor : '';

  return pipe(
    '05',
    String(idVinculo),
    fmtDH(record.recorded_at),
    '1',                        // idRepAej (referencia o REP-P do registro 02)
    mapped.tpMarc,
    String(mapped.seq).padStart(3, '0'),
    fonteMarc,
    codHorField,
    motivo
  );
}

/* ══════════════════════════════════════════════════════════════
   REGISTRO 08 — Identificação do PTRP
   tipoReg|nomeProg|versaoProg|tpIdtDesenv|idtDesenv|razaoNomeDesenv|emailDesenv
══════════════════════════════════════════════════════════════ */
function buildReg08() {
  return pipe(
    '08',
    PTRP_NOME,
    PTRP_VERSAO,
    '1',                         // tipo ident = CNPJ
    cleanCNPJ(PTRP_CNPJ),
    sanitize(PTRP_RAZAO),
    PTRP_EMAIL
  );
}

/* ══════════════════════════════════════════════════════════════
   REGISTRO 99 — Trailer
   tipoReg|qt01|qt02|qt03|qt04|qt05|qt06|qt07|qt08
══════════════════════════════════════════════════════════════ */
function buildReg99(qt01, qt02, qt03, qt04, qt05, qt06, qt07, qt08) {
  return pipe(
    '99',
    String(qt01), String(qt02), String(qt03), String(qt04),
    String(qt05), String(qt06), String(qt07), String(qt08)
  );
}

/* ══════════════════════════════════════════════════════════════
   ASSINATURA DIGITAL
══════════════════════════════════════════════════════════════ */
function buildAssinatura() {
  return 'ASSINATURA_DIGITAL_EM_ARQUIVO_P7S'.padEnd(100, ' ');
}

/* ══════════════════════════════════════════════════════════════
   CONTROLLER — GET /api/aej
══════════════════════════════════════════════════════════════ */
const getAEJ = async (req, res) => {
  const companyId = req.user.id;
  const { startDate, endDate, employeeId } = req.query;

  if (!startDate || !endDate)
    return res.status(400).json({ error: 'startDate e endDate são obrigatórios (YYYY-MM-DD).' });

  try {
    // Empresa
    const compResult = await db.query(
      'SELECT name, cnpj, address FROM companies WHERE id = $1',
      [companyId]
    );
    const company = compResult.rows[0];
    if (!company) return res.status(404).json({ error: 'Empresa não encontrada.' });

    // Funcionários do período
    let empQ = `
      SELECT DISTINCT e.id, e.name, e.cpf, e.matricula, e.position,
             e.work_hours_start, e.work_hours_end, e.lunch_duration_minutes
      FROM employees e
      JOIN time_records tr ON tr.employee_id = e.id
      WHERE e.company_id = $1
        AND DATE(tr.recorded_at AT TIME ZONE 'America/Sao_Paulo') BETWEEN $2 AND $3
    `;
    const empParams = [companyId, startDate, endDate];
    if (employeeId) { empQ += ' AND e.id = $4'; empParams.push(employeeId); }
    empQ += ' ORDER BY e.name';

    const empResult = await db.query(empQ, empParams);
    const employees = empResult.rows;

    // Registros do período
    let recQ = `
      SELECT
        tr.employee_id, tr.type, tr.recorded_at,
        tr.is_adjusted
      FROM time_records tr
      WHERE tr.company_id = $1
        AND DATE(tr.recorded_at AT TIME ZONE 'America/Sao_Paulo') BETWEEN $2 AND $3
    `;
    const recParams = [companyId, startDate, endDate];
    if (employeeId) { recQ += ' AND tr.employee_id = $4'; recParams.push(employeeId); }
    recQ += ' ORDER BY tr.employee_id, tr.recorded_at ASC';

    const recResult = await db.query(recQ, recParams);

    // Agrupa por funcionário
    const byEmp = {};
    recResult.rows.forEach(r => {
      if (!byEmp[r.employee_id]) byEmp[r.employee_id] = [];
      byEmp[r.employee_id].push(r);
    });

    // Monta o AEJ
    const lines   = [];
    let qt02 = 0, qt03 = 0, qt04 = 0, qt05 = 0, qt06 = 0, qt07 = 0, qt08 = 0;

    // 01 — Cabeçalho
    lines.push(buildReg01(company, startDate, endDate));

    // 02 — REP-P
    lines.push(buildReg02());
    qt02++;

    // 08 — PTRP (antes dos vínculos)
    lines.push(buildReg08());
    qt08++;

    // Por funcionário: 03 + 04 + 05*
    employees.forEach((emp, idx) => {
      const idVinculo = idx + 1;
      const codHor    = `HC${String(idVinculo).padStart(3,'0')}`;

      // 03 — Vínculo
      lines.push(buildReg03(emp, idVinculo));
      qt03++;

      // 04 — Horário contratual
      lines.push(buildReg04(emp, codHor));
      qt04++;

      // 05 — Marcações do funcionário
      const recs = byEmp[emp.id] || [];
      recs.forEach(r => {
        lines.push(buildReg05(r, idVinculo, codHor));
        qt05++;
      });
    });

    // 99 — Trailer
    lines.push(buildReg99(1, qt02, qt03, qt04, qt05, qt06, qt07, qt08));

    // Assinatura
    lines.push(buildAssinatura());

    const content       = lines.join('\r\n') + '\r\n';
    const contentBuffer = Buffer.from(content, 'latin1');

    // Nome do arquivo conforme portaria
    const cnpj = cleanCNPJ(company.cnpj);
    const [sy, sm, sd] = startDate.split('-');
    const [ey, em, ed] = endDate.split('-');
    const filename = `AEJ_${cnpj}_${sd}${sm}${sy}_${ed}${em}${ey}.txt`;

    // ── Art. 88 §2: Assinatura CAdES (.p7s destacado) ───────────
    const pfxPassword = req.query.pfxPassword || req.headers['x-pfx-password'];
    const wantP7s     = req.query.p7s === 'true';
    const wantSigned  = pfxPassword && (req.query.assinado === 'true' || wantP7s);

    if (wantSigned) {
      try {
        const p7sBuffer = await cades.signCAdES(contentBuffer, companyId, pfxPassword);

        if (wantP7s) {
          // Retorna apenas o .p7s para download separado
          const p7sName = filename.replace('.txt', '.p7s');
          res.setHeader('Content-Type',        'application/pkcs7-signature');
          res.setHeader('Content-Disposition', `attachment; filename="${p7sName}"`);
          res.setHeader('Content-Length',      p7sBuffer.length);
          res.setHeader('X-AEJ-Filename',      filename);
          return res.end(p7sBuffer);
        }

        // Retorna o .txt com o .p7s em base64 no header
        res.setHeader('X-Signature-P7S-Base64', p7sBuffer.toString('base64'));
        res.setHeader('X-Signature-Filename',   filename.replace('.txt', '.p7s'));
        res.setHeader('X-Signature-Algorithm',  'CAdES-BES-Detached-SHA256');

      } catch (signErr) {
        console.warn('CAdES não aplicado ao AEJ:', signErr.message);
        res.setHeader('X-Signature-Error', signErr.message);
      }
    }

    res.setHeader('Content-Type',        'text/plain; charset=iso-8859-1');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length',      contentBuffer.length);
    res.end(contentBuffer);

  } catch (err) {
    console.error('Erro ao gerar AEJ:', err);
    res.status(500).json({ error: 'Erro ao gerar AEJ.' });
  }
};

module.exports = { getAEJ };