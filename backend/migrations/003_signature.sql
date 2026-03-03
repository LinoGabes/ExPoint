-- ============================================================
-- MIGRATION 003 — Certificados Digitais e Auditoria de Assinaturas
-- Portaria MTP nº 671/2021 — Art. 86, 87, 88
--
-- Cria:
--   company_certificates  — armazena o .pfx criptografado por empresa
--   signature_audit_log   — registra cada operação de assinatura
-- ============================================================

-- ── 1. Certificados digitais das empresas ─────────────────────
CREATE TABLE IF NOT EXISTS company_certificates (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  pfx_encrypted  BYTEA       NOT NULL,           -- .pfx criptografado com AES-256-CBC
  pfx_iv         BYTEA       NOT NULL,           -- IV do AES (16 bytes)
  subject_name   TEXT,                           -- CN do certificado (nome do titular)
  issuer_name    TEXT,                           -- AC emissora (ex: AC VALID, Serasa)
  serial_number  TEXT,                           -- Número serial do certificado
  cert_type      VARCHAR(20) DEFAULT 'e-CNPJ',  -- e-CPF | e-CNPJ | NF-e | etc.
  valid_from     TIMESTAMPTZ,                    -- Início da validade
  valid_until    TIMESTAMPTZ,                    -- Fim da validade
  active         BOOLEAN     DEFAULT true,
  last_used_at   TIMESTAMPTZ,
  use_count      INTEGER     DEFAULT 0,
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  updated_at     TIMESTAMPTZ DEFAULT NOW(),

  -- Apenas um certificado ativo por empresa
  CONSTRAINT uq_company_active_cert UNIQUE (company_id, active)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS idx_company_certs_company ON company_certificates(company_id);
CREATE INDEX IF NOT EXISTS idx_company_certs_active  ON company_certificates(company_id, active) WHERE active = true;

-- ── 2. Audit log de assinaturas ───────────────────────────────
CREATE TABLE IF NOT EXISTS signature_audit_log (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     UUID        REFERENCES companies(id) ON DELETE CASCADE,
  document_type  VARCHAR(10) NOT NULL,   -- AFD | AEJ | COMPROVANTE | ESPELHO | TEST
  document_ref   TEXT,                   -- ex: "AFD_2025-01-01_2025-01-31"
  cert_serial    TEXT,                   -- Serial do certificado usado
  success        BOOLEAN     NOT NULL,
  error_message  TEXT,
  signed_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sig_audit_company ON signature_audit_log(company_id);
CREATE INDEX IF NOT EXISTS idx_sig_audit_date    ON signature_audit_log(signed_at);
CREATE INDEX IF NOT EXISTS idx_sig_audit_success ON signature_audit_log(company_id, success);