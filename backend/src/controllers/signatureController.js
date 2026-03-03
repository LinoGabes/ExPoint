/* ─────────────────────────────────────────────────────────────
   signatureController.js — Gestão do Certificado Digital
   Portaria MTP nº 671/2021 — ICP-Brasil

   Rotas:
     POST   /api/signature/certificate     → upload do .pfx
     GET    /api/signature/certificate     → status do certificado
     DELETE /api/signature/certificate     → remove o certificado
     POST   /api/signature/test            → testa a assinatura
     GET    /api/signature/audit           → log de assinaturas
   ───────────────────────────────────────────────────────────── */

const db   = require('../config/database');
const sig  = require('../services/signatureService');

/* ══════════════════════════════════════════════════════════════
   UPLOAD DO CERTIFICADO .PFX
══════════════════════════════════════════════════════════════ */
const uploadCertificate = async (req, res) => {
  const companyId = req.user.id;

  // O arquivo .pfx chega como base64 no body (sem multer, mais simples)
  const { pfxBase64, password, certType } = req.body;

  if (!pfxBase64) return res.status(400).json({ error: 'pfxBase64 é obrigatório.' });
  if (!password)  return res.status(400).json({ error: 'Senha do certificado é obrigatória.' });

  try {
    const pfxBuffer = Buffer.from(pfxBase64, 'base64');

    // Valida tamanho (máx 1MB)
    if (pfxBuffer.length > 1024 * 1024)
      return res.status(400).json({ error: 'Arquivo muito grande. Máximo 1MB.' });

    // Extrai metadados e valida a senha
    const meta = await sig.extractCertMetadata(pfxBuffer, password);

    // Criptografa o PFX antes de salvar
    const { encrypted, iv } = sig.encryptPFX(pfxBuffer);

    // Upsert — substitui certificado anterior se existir
    await db.query(
      `INSERT INTO company_certificates
        (company_id, pfx_encrypted, pfx_iv, subject_name, issuer_name,
         serial_number, valid_from, valid_until, cert_type, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $1)
       ON CONFLICT (company_id) DO UPDATE SET
         pfx_encrypted = EXCLUDED.pfx_encrypted,
         pfx_iv        = EXCLUDED.pfx_iv,
         subject_name  = EXCLUDED.subject_name,
         issuer_name   = EXCLUDED.issuer_name,
         serial_number = EXCLUDED.serial_number,
         valid_from    = EXCLUDED.valid_from,
         valid_until   = EXCLUDED.valid_until,
         cert_type     = EXCLUDED.cert_type,
         active        = true,
         uploaded_at   = NOW(),
         use_count     = 0`,
      [
        companyId,
        encrypted,
        iv,
        meta.subjectName  || null,
        meta.issuerName   || null,
        meta.serialNumber || null,
        meta.validFrom    || null,
        meta.validUntil   || null,
        certType || 'e-CNPJ',
      ]
    );

    res.json({
      message:     'Certificado configurado com sucesso!',
      subject:     meta.subjectName,
      issuer:      meta.issuerName,
      valid_until: meta.validUntil,
      warning:     !process.env.CERT_ENCRYPTION_KEY
        ? '⚠ CERT_ENCRYPTION_KEY não configurada no .env — o certificado está com proteção reduzida!'
        : null,
    });

  } catch (err) {
    console.error('Erro no upload do certificado:', err);
    res.status(400).json({ error: err.message });
  }
};

/* ══════════════════════════════════════════════════════════════
   STATUS DO CERTIFICADO
══════════════════════════════════════════════════════════════ */
const getCertificateStatus = async (req, res) => {
  const companyId = req.user.id;
  try {
    const result = await db.query(
      `SELECT subject_name, issuer_name, serial_number,
              valid_from, valid_until, cert_type,
              uploaded_at, last_used_at, use_count, active
       FROM company_certificates
       WHERE company_id = $1`,
      [companyId]
    );

    if (!result.rows[0])
      return res.json({ configured: false, message: 'Nenhum certificado configurado.' });

    const cert    = result.rows[0];
    const expired = cert.valid_until && new Date(cert.valid_until) < new Date();
    const daysLeft = cert.valid_until
      ? Math.ceil((new Date(cert.valid_until) - new Date()) / (1000 * 60 * 60 * 24))
      : null;

    res.json({
      configured:   true,
      active:       cert.active,
      expired,
      days_left:    daysLeft,
      subject_name: cert.subject_name,
      issuer_name:  cert.issuer_name,
      serial_number:cert.serial_number,
      cert_type:    cert.cert_type,
      valid_from:   cert.valid_from,
      valid_until:  cert.valid_until,
      uploaded_at:  cert.uploaded_at,
      last_used_at: cert.last_used_at,
      use_count:    cert.use_count,
      env_key_ok:   !!process.env.CERT_ENCRYPTION_KEY,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar status do certificado.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   REMOVE CERTIFICADO
══════════════════════════════════════════════════════════════ */
const deleteCertificate = async (req, res) => {
  const companyId = req.user.id;
  try {
    await db.query(
      'DELETE FROM company_certificates WHERE company_id = $1',
      [companyId]
    );
    res.json({ message: 'Certificado removido com sucesso.' });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao remover certificado.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   TESTE DE ASSINATURA
   Gera um PDF mínimo e assina para verificar se tudo funciona
══════════════════════════════════════════════════════════════ */
const testSignature = async (req, res) => {
  const companyId = req.user.id;
  const { password } = req.body;

  if (!password) return res.status(400).json({ error: 'Senha do certificado é obrigatória.' });

  try {
    // Gera um PDF de teste mínimo com pdfkit
    const PDFDocument = require('pdfkit');
    const pdfBuffer   = await new Promise((resolve, reject) => {
      const chunks = [];
      const doc    = new PDFDocument({ size: 'A4', margin: 40 });
      doc.on('data',  c => chunks.push(c));
      doc.on('end',   () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.fontSize(16).font('Helvetica-Bold')
         .text('TESTE DE ASSINATURA DIGITAL', { align: 'center' });
      doc.fontSize(10).font('Helvetica')
         .text(`\nExPoint — ICP-Brasil — Portaria MTP nº 671/2021`)
         .text(`Gerado em: ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`);
      doc.end();
    });

    // Tenta assinar
    const signedPdf = await sig.signPDF(
      pdfBuffer, companyId, password,
      'Teste de assinatura digital — ExPoint'
    );

    await sig.logSignature(companyId, 'teste', 'test', null, true);

    res.setHeader('Content-Type',        'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="teste_assinatura.pdf"');
    res.setHeader('Content-Length',      signedPdf.length);
    res.end(signedPdf);

  } catch (err) {
    await sig.logSignature(companyId, 'teste', 'test', null, false, err.message);
    res.status(400).json({ error: err.message });
  }
};

/* ══════════════════════════════════════════════════════════════
   LOG DE ASSINATURAS
══════════════════════════════════════════════════════════════ */
const getAuditLog = async (req, res) => {
  const companyId = req.user.id;
  const { page = 1, limit = 50 } = req.query;
  const offset = (page - 1) * limit;

  try {
    const result = await db.query(
      `SELECT * FROM signature_audit_log
       WHERE company_id = $1
       ORDER BY signed_at DESC
       LIMIT $2 OFFSET $3`,
      [companyId, limit, offset]
    );
    const count = await db.query(
      'SELECT COUNT(*) FROM signature_audit_log WHERE company_id = $1',
      [companyId]
    );
    res.json({
      logs:  result.rows,
      total: parseInt(count.rows[0].count),
      page:  parseInt(page),
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar log.' });
  }
};

module.exports = {
  uploadCertificate,
  getCertificateStatus,
  deleteCertificate,
  testSignature,
  getAuditLog,
};