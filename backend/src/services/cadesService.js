/* ─────────────────────────────────────────────────────────────
   cadesService.js — Assinatura CAdES Detached para AFD e AEJ
   Portaria MTP nº 671/2021, Art. 86, Art. 88 §2
   Padrão: CAdES-BES (CMS Advanced Electronic Signature — Basic)
   Formato: PKCS#7 / CMS SignedData — arquivo .p7s destacado (detached)

   O arquivo .p7s é gerado SEPARADO do conteúdo original (detached),
   conforme exigido pela Portaria: "armazenadas em um arquivo no
   formato p7s destacado (detached)" — Art. 88 §2.

   Fluxo:
     1. Recebe o conteúdo do arquivo (AFD ou AEJ) como Buffer
     2. Calcula SHA-256 do conteúdo
     3. Monta estrutura CMS SignedData com atributos assinados:
        - id-contentType (dados)
        - id-signingTime (carimbo de tempo)
        - id-messageDigest (hash SHA-256 do conteúdo)
     4. Assina com a chave privada do certificado ICP-Brasil (.pfx)
     5. Serializa em DER → retorna Buffer (.p7s)

   Uso:
     const { signCAdES } = require('./cadesService');
     const p7sBuffer = await signCAdES(contentBuffer, companyId, pfxPassword);
   ───────────────────────────────────────────────────────────── */

'use strict';

const crypto = require('crypto');
const db     = require('../config/database');
const forge  = require('node-forge');

/* ── OIDs padrão CMS/CAdES ───────────────────────────────────── */
const OID = {
  data:                  '1.2.840.113549.1.7.1',   // pkcs7-data (contentType para dados brutos)
  signedData:            '1.2.840.113549.1.7.2',   // pkcs7-signedData
  contentType:           '1.2.840.113549.1.9.3',   // id-contentType (atributo assinado)
  signingTime:           '1.2.840.113549.1.9.5',   // id-signingTime
  messageDigest:         '1.2.840.113549.1.9.4',   // id-messageDigest
  sha256:                '2.16.840.1.101.3.4.2.1', // sha-256
  sha256WithRSA:         '1.2.840.113549.1.1.11',  // sha256WithRSAEncryption
  rsaEncryption:         '1.2.840.113549.1.1.1',   // rsaEncryption
};

const asn1 = forge.asn1;

/* ── Helpers ASN.1 ───────────────────────────────────────────── */

function oidToAsn1(oid) {
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false,
    asn1.oidToDer(oid).getBytes()
  );
}

function intToAsn1(n) {
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false,
    asn1.integerToDer(n).getBytes()
  );
}

function nullToAsn1() {
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, '');
}

function octetStringToAsn1(buf) {
  const bytes = typeof buf === 'string' ? buf : buf.toString('binary');
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, bytes);
}

function utcTimeToAsn1(date) {
  // Formato: YYMMDDHHMMSSZ
  const pad = n => String(n).padStart(2, '0');
  const y   = String(date.getUTCFullYear()).slice(-2);
  const str = y
    + pad(date.getUTCMonth() + 1)
    + pad(date.getUTCDate())
    + pad(date.getUTCHours())
    + pad(date.getUTCMinutes())
    + pad(date.getUTCSeconds())
    + 'Z';
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.UTCTIME, false, str);
}

function setOf(...items) {
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, items);
}

function seq(...items) {
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, items);
}

function contextTag(n, constructed, value) {
  return asn1.create(asn1.Class.CONTEXT_SPECIFIC, n, constructed,
    Array.isArray(value) ? value : [value]
  );
}

/* ── Descriptografa PFX do banco ─────────────────────────────── */

function decryptPFX(encryptedBuf, ivBuf) {
  const key = process.env.CERT_ENCRYPTION_KEY
    ? Buffer.from(process.env.CERT_ENCRYPTION_KEY, 'hex')
    : null;
  if (!key) throw new Error('CERT_ENCRYPTION_KEY não configurada no .env');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, ivBuf);
  return Buffer.concat([decipher.update(encryptedBuf), decipher.final()]);
}

/* ── Carrega certificado e chave privada do PFX ──────────────── */

function loadPFX(pfxBuffer, password) {
  const p12Der = forge.util.createBuffer(pfxBuffer.toString('binary'));
  const p12Asn = asn1.fromDer(p12Der);
  const p12    = forge.pkcs12.pkcs12FromAsn1(p12Asn, password);

  // Extrai certificado
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });
  const certBag  = (certBags[forge.pki.oids.certBag] || [])[0];
  if (!certBag?.cert) throw new Error('Certificado não encontrado no arquivo PFX.');

  // Extrai chave privada
  const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag });
  const keyBag  = (keyBags[forge.pki.oids.pkcs8ShroudedKeyBag] || [])[0];
  if (!keyBag?.key) throw new Error('Chave privada não encontrada no arquivo PFX.');

  return { cert: certBag.cert, privateKey: keyBag.key };
}

/* ── Monta CMS SignedData (CAdES-BES detached) ───────────────── */

function buildCAdES(contentBuffer, cert, privateKey, signingTime) {
  // 1. Calcula digest SHA-256 do conteúdo original
  const digest = crypto.createHash('sha256').update(contentBuffer).digest();

  // 2. Serializa o certificado em DER
  const certDer  = asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const certAsn1 = asn1.fromDer(certDer);

  // 3. Monta atributos assinados (signed attributes)
  // Estes atributos SÃO assinados — fazem parte da assinatura
  const signedAttrs = seq(
    // id-contentType: pkcs7-data (indica que o conteúdo é dados brutos)
    seq(
      oidToAsn1(OID.contentType),
      setOf(oidToAsn1(OID.data))
    ),
    // id-signingTime: data/hora da assinatura
    seq(
      oidToAsn1(OID.signingTime),
      setOf(utcTimeToAsn1(signingTime))
    ),
    // id-messageDigest: hash SHA-256 do conteúdo original
    seq(
      oidToAsn1(OID.messageDigest),
      setOf(octetStringToAsn1(digest))
    )
  );

  // 4. Serializa os atributos assinados para assinar
  // Conforme CMS: o SET OF dos signedAttrs é assinado com tag implícita [0]
  // mas serializamos como SET para o digest
  const signedAttrsBytes = asn1.toDer(signedAttrs).getBytes();

  // 5. Assina os atributos com SHA-256 + RSA
  const md = forge.md.sha256.create();
  md.update(signedAttrsBytes);
  const signatureBytes = privateKey.sign(md);

  // 6. Monta IssuerAndSerialNumber
  const issuerAndSerial = seq(
    forge.pki.distinguishedNameToAsn1(cert.issuer),
    intToAsn1(parseInt(cert.serialNumber, 16))
  );

  // 7. Monta SignerInfo
  const signerInfo = seq(
    intToAsn1(1),                                   // version = 1
    issuerAndSerial,                                 // issuerAndSerialNumber
    seq(oidToAsn1(OID.sha256), nullToAsn1()),        // digestAlgorithm: sha256
    // signedAttrs com tag [0] IMPLÍCITA (CONSTRUCTED)
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true,
      signedAttrs.value                              // os itens dentro do seq
    ),
    seq(oidToAsn1(OID.sha256WithRSA), nullToAsn1()), // signatureAlgorithm
    octetStringToAsn1(signatureBytes)                // signature
  );

  // 8. Monta ContentInfo (detached: eContentType sem eContent)
  // CAdES detached: EncapsulatedContentInfo com AUSÊNCIA do eContent
  const encapContentInfo = seq(
    oidToAsn1(OID.data)
    // eContent AUSENTE → detached signature
  );

  // 9. Monta DigestAlgorithmIdentifiers
  const digestAlgorithms = setOf(
    seq(oidToAsn1(OID.sha256), nullToAsn1())
  );

  // 10. Certificates (tag [0] IMPLICIT)
  const certificates = asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [certAsn1]);

  // 11. SignerInfos
  const signerInfos = setOf(signerInfo);

  // 12. SignedData
  const signedData = seq(
    intToAsn1(1),           // version
    digestAlgorithms,        // digestAlgorithms
    encapContentInfo,        // encapContentInfo
    certificates,            // [0] certificates
    signerInfos              // signerInfos
  );

  // 13. ContentInfo wrapper (pkcs7-signedData)
  const contentInfo = seq(
    oidToAsn1(OID.signedData),
    contextTag(0, true, [signedData])  // [0] EXPLICIT
  );

  // 14. Serializa para DER → Buffer
  const der = asn1.toDer(contentInfo);
  return Buffer.from(der.getBytes(), 'binary');
}

/* ══════════════════════════════════════════════════════════════
   FUNÇÃO PÚBLICA: signCAdES
   Retorna o arquivo .p7s como Buffer (assinatura destacada)
══════════════════════════════════════════════════════════════ */

/**
 * Gera assinatura CAdES-BES detached (arquivo .p7s) para o conteúdo fornecido.
 * Conforme Art. 88 §2 da Portaria MTP nº 671/2021.
 *
 * @param {Buffer} contentBuffer  - Conteúdo do AFD ou AEJ (bytes ISO-8859-1)
 * @param {string} companyId      - UUID da empresa (busca certificado no banco)
 * @param {string} pfxPassword    - Senha do certificado .pfx
 * @returns {Promise<Buffer>}     - Buffer contendo o arquivo .p7s (DER)
 */
async function signCAdES(contentBuffer, companyId, pfxPassword) {
  // 1. Busca certificado da empresa no banco
  const result = await db.query(
    `SELECT pfx_encrypted, pfx_iv, valid_until, subject_name
     FROM company_certificates
     WHERE company_id = $1 AND active = true
     ORDER BY created_at DESC LIMIT 1`,
    [companyId]
  );

  if (!result.rows[0])
    throw new Error('Nenhum certificado digital configurado para esta empresa. ' +
      'Faça upload do certificado .pfx em Configurações → Certificado Digital.');

  const row = result.rows[0];

  // 2. Verifica validade
  if (row.valid_until && new Date(row.valid_until) < new Date())
    throw new Error(
      `Certificado digital expirado em ${new Date(row.valid_until).toLocaleDateString('pt-BR')}. ` +
      'Renove o certificado ICP-Brasil para continuar assinando documentos.'
    );

  // 3. Descriptografa PFX
  let pfxBuffer;
  try {
    pfxBuffer = decryptPFX(
      Buffer.from(row.pfx_encrypted),
      Buffer.from(row.pfx_iv)
    );
  } catch (e) {
    throw new Error('Erro ao descriptografar certificado: ' + e.message);
  }

  // 4. Carrega cert + chave privada
  let cert, privateKey;
  try {
    ({ cert, privateKey } = loadPFX(pfxBuffer, pfxPassword));
  } catch (e) {
    if (e.message.toLowerCase().includes('mac') ||
        e.message.toLowerCase().includes('password') ||
        e.message.toLowerCase().includes('passphrase')) {
      throw new Error('Senha do certificado incorreta.');
    }
    throw new Error('Erro ao carregar certificado: ' + e.message);
  }

  // 5. Gera assinatura CAdES
  const signingTime = new Date();
  try {
    return buildCAdES(contentBuffer, cert, privateKey, signingTime);
  } catch (e) {
    throw new Error('Erro ao gerar assinatura CAdES: ' + e.message);
  }
}

/* ── Verifica se empresa tem certificado para CAdES ──────────── */

async function hasCertificateForCAdES(companyId) {
  const result = await db.query(
    `SELECT id, valid_until, subject_name FROM company_certificates
     WHERE company_id = $1 AND active = true`,
    [companyId]
  );
  if (!result.rows[0]) return { hasCert: false };
  const cert    = result.rows[0];
  const expired = cert.valid_until && new Date(cert.valid_until) < new Date();
  return { hasCert: true, expired, subjectName: cert.subject_name, validUntil: cert.valid_until };
}

module.exports = { signCAdES, hasCertificateForCAdES };