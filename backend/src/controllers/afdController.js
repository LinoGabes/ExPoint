/* ─────────────────────────────────────────────────────────────
   afdController.js v2 — AFD: Arquivo Fonte de Dados
   Layout oficial: gov.br/trabalho-e-emprego/pt-br/.../leiaute-do-arquivo-fonte-de-dados-afd.pdf
   Portaria MTP nº 671/2021

   REP-P: usa registro tipo "7" com SHA-256 encadeado
   Tipos 1-5: CRC-16/KERMIT ao final de cada registro
   NSR cabeçalho: 000000000 fixo
   NSR trailer:   999999999 fixo
   Formato data:  AAAA-MM-ddThh:mm:00ZZZZZ
   Codificação:   ISO 8859-1
   Terminação:    CR+LF (chars 13 e 10)

   Rota: GET /api/afd?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&employeeId=
   ───────────────────────────────────────────────────────────── */

const crypto = require('crypto');
const db     = require('../config/database');
const cades  = require('../services/cadesService');

/* ══════════════════════════════════════════════════════════════
   HELPERS GERAIS
══════════════════════════════════════════════════════════════ */

/** Preenche à esquerda com zeros (N) */
function zpad(val, len) {
  return String(val ?? '').replace(/\D/g, '').padStart(len, '0').slice(-len);
}

/** Preenche à direita com espaços (A) */
function apad(val, len) {
  const s = (val ?? '').toString()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')  // remove acentos
    .replace(/[^\x20-\x7E]/g, ' ');                    // ASCII printável
  return s.slice(0, len).padEnd(len, ' ');
}

/** Limpa CNPJ → 14 dígitos */
function cleanCNPJ(v) { return (v || '').replace(/\D/g, '').padStart(14, '0').slice(-14); }

/** Limpa CPF → 11 dígitos */
function cleanCPF(v)  { return (v || '').replace(/\D/g, '').padStart(11, '0').slice(-11); }
/** CPF com 12 dígitos (campo 4 do tipo 7 exige 12 chars) */
function cleanCPF12(v){ return (v || '').replace(/\D/g, '').padStart(12, '0').slice(-12); }

/**
 * Data/hora no formato oficial: AAAA-MM-ddThh:mm:00ZZZZZ
 * ex: 2024-12-01T08:23:00-0300
 */
function fmtDH(dt) {
  const d  = new Date(dt);
  const brl = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(d);
  const g = (t) => brl.find(p => p.type === t)?.value || '00';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}:00-0300`;
}
// Tamanho fixo = 24 chars
const DH_LEN = 24;

/**
 * Data no formato AAAA-MM-dd (10 chars)
 */
function fmtD(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,'0');
  const day = String(d.getDate()).padStart(2,'0');
  return `${y}-${m}-${day}`;
}

/* ══════════════════════════════════════════════════════════════
   CRC-16/KERMIT (CRC-16/CCITT-TRUE)
   Polinômio: 0x1021, Init: 0x0000, RefIn: true, RefOut: true
══════════════════════════════════════════════════════════════ */
function crc16kermit(str) {
  // Converte para ISO 8859-1 (Latin-1) — cada char é 1 byte
  let crc = 0x0000;
  for (let i = 0; i < str.length; i++) {
    let byte = str.charCodeAt(i) & 0xFF;
    for (let j = 0; j < 8; j++) {
      const mix = (crc ^ byte) & 0x01;
      crc = (crc >> 1) & 0x7FFF;
      if (mix) crc ^= 0x8408; // poly refletido de 0x1021
      byte >>= 1;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/* ══════════════════════════════════════════════════════════════
   SHA-256 ENCADEADO (Tipo 7 — REP-P)
   Campos: NSR|tipo|dataHoraMarc|CPF|dataHoraGrav|idColetor|onOff[|hashAnterior]
══════════════════════════════════════════════════════════════ */
function calcHash7(nsr, tipo, dtMarc, cpf, dtGrav, idColetor, onOff, prevHash) {
  const parts = [nsr, tipo, dtMarc, cpf, dtGrav, idColetor, onOff];
  if (prevHash) parts.push(prevHash);
  const input = parts.join('');
  return crypto.createHash('sha256').update(input, 'latin1').digest('hex');
}

/* ══════════════════════════════════════════════════════════════
   NÚMERO INPI (obrigatório no campo 7 do cabeçalho para REP-P)
   Usar variável de ambiente; se não definido, usa zeros
══════════════════════════════════════════════════════════════ */
const INPI_NUMBER = process.env.REP_P_INPI_NUMBER || '00000000000000000'; // 17 dígitos

/* ══════════════════════════════════════════════════════════════
   REGISTRO TIPO 1 — Cabeçalho
   Tamanho: 302 chars (298 + 4 do CRC) + CRLF
   Campo 1 (pos 001-009): "000000000" FIXO
══════════════════════════════════════════════════════════════ */
function buildTipo1(company, startDate, endDate) {
  const agora = fmtDH(new Date()); // 24 chars

  // Monta os 298 chars antes do CRC
  const linha298 =
    '000000000'                         +  // 001-009  NSR fixo cabeçalho
    '1'                                 +  // 010-010  tipo
    '1'                                 +  // 011-011  tipo ident (1=CNPJ)
    cleanCNPJ(company.cnpj)             +  // 012-025  CNPJ (14)
    zpad('', 14)                        +  // 026-039  CNO/CAEPF (14 zeros)
    apad(company.name, 150)             +  // 040-189  razão social (150)
    zpad(INPI_NUMBER, 17)               +  // 190-206  nº INPI REP-P (17)
    fmtD(startDate)                     +  // 207-216  data inicial (10)
    fmtD(endDate)                       +  // 217-226  data final (10)
    agora                               +  // 227-250  data/hora geração (24)
    '003'                               +  // 251-253  versão layout
    '1'                                 +  // 254-254  tipo ident fabricante (CNPJ)
    cleanCNPJ(company.cnpj)             +  // 255-268  CNPJ fabricante (14)
    apad('', 30);                          // 269-298  modelo (brancos para REP-P)

  return linha298 + crc16kermit(linha298); // + CRC 4 chars = 302 total
}

/* ══════════════════════════════════════════════════════════════
   REGISTRO TIPO 2 — Identificação da empresa
   Tamanho: 327 chars + 4 CRC + CRLF
══════════════════════════════════════════════════════════════ */
function buildTipo2(company, nsr, agora) {
  // CPF responsável — campo 4, pos 035-048 (14 chars)
  // Usa cpf_responsavel da empresa se cadastrado; senão zeros (Portaria 671/2021 Anexo V Tipo 2)
  const cpfResp = zpad(company.cpf_responsavel || '', 11);
  const agentDH = agora; // 24 chars

  const linha327 =
    zpad(nsr, 9)                        +  // 001-009  NSR
    '2'                                 +  // 010-010  tipo
    agentDH                             +  // 011-034  data/hora gravação (24)
    cpfResp                             +  // 035-045  CPF responsável (11) → mas spec diz 14 chars para campo 4 = CPF
    zpad('', 3)                         +  // padding para campo 4 ter 14 chars (035-048)
    '1'                                 +  // 049-049  tipo ident empregador
    cleanCNPJ(company.cnpj)             +  // 050-063  CNPJ (14)
    zpad('', 14)                        +  // 064-077  CNO/CAEPF (14 zeros)
    apad(company.name, 150)             +  // 078-227  razão social (150)
    apad(company.address || '', 100);      // 228-327  local prestação serv (100)

  return linha327 + crc16kermit(linha327);
}

/* ══════════════════════════════════════════════════════════════
   REGISTRO TIPO 7 — Marcação de ponto REP-P
   Tamanho: 137 chars (sem CRC — usa hash SHA-256 no lugar)
   campo 8 (pos 074-137): código hash SHA-256 (64 chars hex)
══════════════════════════════════════════════════════════════ */
function buildTipo7(record, nsr, prevHash) {
  const nsrStr    = zpad(nsr, 9);
  const tipo      = '7';
  const dtMarc    = fmtDH(record.recorded_at);          // 24 chars
  const cpf       = cleanCPF12(record.employee_cpf);    // 12 chars
  const dtGrav    = fmtDH(record.recorded_at);          // igual dtMarc para REP-P
  const idColetor = '02';                               // browser/web
  const onOff     = '0';                                // online

  const hash = calcHash7(nsrStr, tipo, dtMarc, cpf, dtGrav, idColetor, onOff, prevHash);

  const linha =
    nsrStr      +  // 001-009  NSR (9)
    tipo        +  // 010-010  tipo (1)
    dtMarc      +  // 011-034  data/hora marcação (24)
    cpf         +  // 035-046  CPF (12)
    dtGrav      +  // 047-070  data/hora gravação (24)
    idColetor   +  // 071-072  identificador coletor (2)
    onOff       +  // 073-073  on/off (1)
    hash;          // 074-137  código hash SHA-256 (64)

  return { line: linha, hash };
}

/* ══════════════════════════════════════════════════════════════
   REGISTRO TIPO 9 — Trailer
   NSR FIXO: 999999999
   Tipo do registro fica na posição 64 (campo 8)
══════════════════════════════════════════════════════════════ */
function buildTipo9(qtTipo2, qtTipo3, qtTipo4, qtTipo5, qtTipo6, qtTipo7) {
  const linha =
    '999999999'    +  // 001-009  NSR fixo trailer
    zpad(qtTipo2, 9) + // 010-018
    zpad(qtTipo3, 9) + // 019-027
    zpad(qtTipo4, 9) + // 028-036
    zpad(qtTipo5, 9) + // 037-045
    zpad(qtTipo6, 9) + // 046-054
    zpad(qtTipo7, 9) + // 055-063
    '9';               // 064-064  tipo do registro

  return linha;
}

/* ══════════════════════════════════════════════════════════════
   ASSINATURA DIGITAL (linha após trailer)
   REP-P: texto literal + espaços até 100 chars
══════════════════════════════════════════════════════════════ */
function buildAssinatura() {
  return apad('ASSINATURA_DIGITAL_EM_ARQUIVO_P7S', 100);
}

/* ══════════════════════════════════════════════════════════════
   CONTROLLER — GET /api/afd
══════════════════════════════════════════════════════════════ */
const getAFD = async (req, res) => {
  const companyId = req.user.id;
  const { startDate, endDate, employeeId } = req.query;

  if (!startDate || !endDate)
    return res.status(400).json({ error: 'startDate e endDate são obrigatórios (YYYY-MM-DD).' });

  try {
    // Empresa
    const compResult = await db.query(
      'SELECT name, cnpj, address, cpf_responsavel FROM companies WHERE id = $1',
      [companyId]
    );
    const company = compResult.rows[0];
    if (!company) return res.status(404).json({ error: 'Empresa não encontrada.' });

    // Registros do período (tipo 7 para REP-P)
    let q = `
      SELECT
        tr.id, tr.recorded_at, tr.is_adjusted,
        e.cpf  AS employee_cpf,
        e.name AS employee_name
      FROM time_records tr
      JOIN employees e ON e.id = tr.employee_id
      WHERE tr.company_id = $1
        AND DATE(tr.recorded_at AT TIME ZONE 'America/Sao_Paulo') BETWEEN $2 AND $3
    `;
    const params = [companyId, startDate, endDate];
    if (employeeId) { q += ' AND tr.employee_id = $4'; params.push(employeeId); }
    q += ' ORDER BY tr.recorded_at ASC';

    const recResult = await db.query(q, params);
    const records   = recResult.rows;

    // Monta linhas
    const lines   = [];
    const agora   = fmtDH(new Date());
    let   nsr     = 1;
    let   prevHash = '';

    // Tipo 1 — cabeçalho (NSR = 000000000 fixo)
    lines.push(buildTipo1(company, startDate, endDate));

    // Tipo 2 — identificação empresa (NSR sequencial a partir de 1)
    lines.push(buildTipo2(company, nsr++, agora));

    // Tipo 7 — marcações REP-P
    let qtTipo7 = 0;
    records.forEach(r => {
      const { line, hash } = buildTipo7(r, nsr++, prevHash);
      lines.push(line);
      prevHash = hash;
      qtTipo7++;
    });

    // Tipo 9 — trailer (NSR = 999999999 fixo)
    // qtTipo3/4/5/6 = 0 pois é REP-P (usa tipo 7)
    lines.push(buildTipo9(1, 0, 0, 0, 0, qtTipo7));

    // Assinatura digital
    lines.push(buildAssinatura());

    // Junta com CRLF (chars 13 e 10 da ISO 8859-1)
    const content = lines.join('\r\n') + '\r\n';
    const contentBuffer = Buffer.from(content, 'latin1');

    // Nome do arquivo: AFD_INPI_CNPJ_REP_P.txt
    const cnpj     = cleanCNPJ(company.cnpj);
    const filename = `AFD_${INPI_NUMBER}_${cnpj}_REP_P.txt`;

    // ── Art. 88 §2: Assinatura CAdES (.p7s destacado) ───────────
    // Suporte para dois modos:
    //   1. ?assinado=true  → retorna o .txt + gera o .p7s no header
    //   2. ?p7s=true       → retorna apenas o .p7s (para download separado)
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
          res.setHeader('X-AFD-Filename',      filename);
          return res.end(p7sBuffer);
        }

        // Retorna o .txt e anexa o .p7s em base64 num header extra
        // (permite que o frontend baixe ambos em uma única requisição)
        res.setHeader('X-Signature-P7S-Base64', p7sBuffer.toString('base64'));
        res.setHeader('X-Signature-Filename',   filename.replace('.txt', '.p7s'));
        res.setHeader('X-Signature-Algorithm',  'CAdES-BES-Detached-SHA256');

      } catch (signErr) {
        // Retorna o AFD mesmo sem assinatura, mas avisa no header
        console.warn('CAdES não aplicado ao AFD:', signErr.message);
        res.setHeader('X-Signature-Error', signErr.message);
      }
    }

    res.setHeader('Content-Type',        'text/plain; charset=iso-8859-1');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length',      contentBuffer.length);
    res.end(contentBuffer);

  } catch (err) {
    console.error('Erro ao gerar AFD:', err);
    res.status(500).json({ error: 'Erro ao gerar AFD.' });
  }
};

module.exports = { getAFD };