/* ─────────────────────────────────────────────────────────────
   signatureService.js — Serviço de Assinatura Digital PAdES
   Portaria MTP nº 671/2021 — ICP-Brasil

   Dependências necessárias:
     npm install node-signpdf pdf-lib @noble/hashes

   O certificado .pfx é armazenado CRIPTOGRAFADO no banco com
   AES-256-CBC usando a chave CERT_ENCRYPTION_KEY do .env.
   A senha do certificado NUNCA é armazenada — é exigida
   em cada operação de assinatura.

   Fluxo:
     1. Empresa faz upload do .pfx + senha via rota POST /api/signature/certificate
     2. Backend extrai metadados, criptografa o .pfx, salva no banco
     3. Ao gerar PDF, chama signPDF(pdfBuffer, companyId, pfxPassword)
     4. Retorna PDF assinado no padrão PAdES-B (baseline)
   ───────────────────────────────────────────────────────────── */

const crypto  = require('crypto');
const db      = require('../config/database');

/* ── CONFIG ─────────────────────────────────────────────────── */
// Chave de 32 bytes para AES-256 — deve estar no .env
// Gere com: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
const ENCRYPTION_KEY = process.env.CERT_ENCRYPTION_KEY
  ? Buffer.from(process.env.CERT_ENCRYPTION_KEY, 'hex')
  : null;

const ALGORITHM = 'aes-256-cbc';

/* ── CRIPTOGRAFIA DO CERTIFICADO ────────────────────────────── */

function encryptPFX(pfxBuffer) {
  if (!ENCRYPTION_KEY) throw new Error('CERT_ENCRYPTION_KEY não configurada no .env');
  const iv         = crypto.randomBytes(16);
  const cipher     = crypto.createCipheriv(ALGORITHM, ENCRYPTION_KEY, iv);
  const encrypted  = Buffer.concat([cipher.update(pfxBuffer), cipher.final()]);
  return { encrypted, iv };
}

function decryptPFX(encryptedBuffer, ivBuffer) {
  if (!ENCRYPTION_KEY) throw new Error('CERT_ENCRYPTION_KEY não configurada no .env');
  const decipher   = crypto.createDecipheriv(ALGORITHM, ENCRYPTION_KEY, ivBuffer);
  return Buffer.concat([decipher.update(encryptedBuffer), decipher.final()]);
}

/* ── EXTRAÇÃO DE METADADOS DO CERTIFICADO ───────────────────── */

async function extractCertMetadata(pfxBuffer, password) {
  // Usa node-forge para ler o PFX sem precisar assinar
  let forge;
  try {
    forge = require('node-forge');
  } catch {
    // Se node-forge não estiver instalado, retorna metadados vazios
    return { subjectName: null, issuerName: null, serialNumber: null, validFrom: null, validUntil: null };
  }

  try {
    const p12Der = forge.util.createBuffer(pfxBuffer.toString('binary'));
    const p12Asn = forge.asn1.fromDer(p12Der);
    const p12    = forge.pkcs12.pkcs12FromAsn1(p12Asn, password);

    const bags    = p12.getBags({ bagType: forge.pki.oids.certBag });
    const certBag = bags[forge.pki.oids.certBag]?.[0];
    if (!certBag?.cert) return {};

    const cert = certBag.cert;
    const getAttr = (attrs, name) => attrs.find(a => a.name === name || a.shortName === name)?.value || null;

    return {
      subjectName:  getAttr(cert.subject.attributes, 'commonName'),
      issuerName:   getAttr(cert.issuer.attributes,  'commonName'),
      serialNumber: cert.serialNumber,
      validFrom:    cert.validity.notBefore,
      validUntil:   cert.validity.notAfter,
    };
  } catch (e) {
    throw new Error('Certificado inválido ou senha incorreta: ' + e.message);
  }
}

/* ── ASSINATURA PAdES ───────────────────────────────────────── */

/**
 * Assina um PDF no padrão PAdES-B usando node-signpdf.
 * Retorna o PDF assinado como Buffer.
 *
 * @param {Buffer} pdfBuffer   - PDF gerado pelo pdfkit
 * @param {string} companyId   - ID da empresa (busca certificado no banco)
 * @param {string} pfxPassword - Senha do certificado (não armazenada)
 * @param {string} reason      - Motivo da assinatura (aparece no PDF)
 */
async function signPDF(pdfBuffer, companyId, pfxPassword, reason = 'Registro de Ponto Eletrônico — Portaria MTP nº 671/2021') {
  // Verifica dependências
  let signpdf, PDFDocument;
  try {
    signpdf    = require('@signpdf/signpdf').default || require('@signpdf/signpdf');
    PDFDocument = require('pdf-lib').PDFDocument;
  } catch (e) {
    throw new Error(
      'Bibliotecas de assinatura não instaladas. Execute: npm install @signpdf/signpdf @signpdf/placeholder-pdf-lib pdf-lib node-forge'
    );
  }

  // Busca certificado do banco
  const certResult = await db.query(
    `SELECT pfx_encrypted, pfx_iv, valid_until, subject_name, serial_number
     FROM company_certificates
     WHERE company_id = $1 AND active = true`,
    [companyId]
  );

  if (!certResult.rows[0])
    throw new Error('Nenhum certificado digital configurado para esta empresa.');

  const certRow = certResult.rows[0];

  // Verifica validade
  if (certRow.valid_until && new Date(certRow.valid_until) < new Date())
    throw new Error(`Certificado digital expirado em ${new Date(certRow.valid_until).toLocaleDateString('pt-BR')}.`);

  // Descriptografa o PFX
  const pfxBuffer = decryptPFX(
    Buffer.from(certRow.pfx_encrypted),
    Buffer.from(certRow.pfx_iv)
  );

  try {
    const { plainAddPlaceholder } = require('@signpdf/placeholder-pdf-lib');

    // Carrega o PDF com pdf-lib
    const pdfDoc = await PDFDocument.load(pdfBuffer);

    // Adiciona placeholder de assinatura PAdES
    const pdfWithPlaceholder = await plainAddPlaceholder({
      pdfDoc,
      reason,
      contactInfo: certRow.subject_name || 'ExPoint',
      name:        certRow.subject_name || 'Assinatura Digital',
      location:    'Brasil',
    });

    // Obtém o PDF com placeholder como Buffer
    const pdfBytes = await pdfWithPlaceholder.save({ useObjectStreams: false });

    // Assina com o certificado
    const p12Signer = new (require('@signpdf/signer-p12').P12Signer)(pfxBuffer, { passphrase: pfxPassword });
    const signedPdf = await signpdf.sign(Buffer.from(pdfBytes), p12Signer);

    // Registra uso no audit log
    await db.query(
      `UPDATE company_certificates
       SET last_used_at = NOW(), use_count = use_count + 1
       WHERE company_id = $1`,
      [companyId]
    ).catch(() => {}); // não falha se não conseguir atualizar

    return signedPdf;

  } catch (e) {
    if (e.message.includes('passphrase') || e.message.includes('password') || e.message.includes('MAC'))
      throw new Error('Senha do certificado incorreta.');
    throw new Error('Erro ao assinar PDF: ' + e.message);
  }
}

/* ── VERIFICA SE EMPRESA TEM CERTIFICADO ────────────────────── */
async function hasCertificate(companyId) {
  const result = await db.query(
    `SELECT id, valid_until, subject_name FROM company_certificates
     WHERE company_id = $1 AND active = true`,
    [companyId]
  );
  if (!result.rows[0]) return { hasCert: false };
  const cert = result.rows[0];
  const expired = cert.valid_until && new Date(cert.valid_until) < new Date();
  return {
    hasCert:     true,
    expired,
    subjectName: cert.subject_name,
    validUntil:  cert.valid_until,
  };
}

/* ── LOG DE ASSINATURA ──────────────────────────────────────── */
async function logSignature(companyId, documentType, documentRef, certSerial, success, errorMessage = null) {
  await db.query(
    `INSERT INTO signature_audit_log
      (company_id, document_type, document_ref, cert_serial, success, error_message)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [companyId, documentType, documentRef, certSerial, success, errorMessage]
  ).catch(() => {});
}

module.exports = {
  encryptPFX,
  decryptPFX,
  extractCertMetadata,
  signPDF,
  hasCertificate,
  logSignature,
};