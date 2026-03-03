-- ============================================================
-- MIGRATION 004 — Solicitações de Redefinição de Senha
-- Fluxo: Funcionário solicita → Empresa aprova/rejeita
-- ============================================================

CREATE TABLE IF NOT EXISTS password_reset_requests (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id  UUID        NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  company_id   UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  -- Hash bcrypt da nova senha escolhida pelo funcionário
  -- (só aplicada após aprovação da empresa)
  new_password_hash TEXT   NOT NULL,
  status       VARCHAR(10) NOT NULL DEFAULT 'pendente'
                CHECK (status IN ('pendente','aprovado','rejeitado')),
  reviewed_by  UUID        REFERENCES companies(id),
  reviewed_at  TIMESTAMPTZ,
  review_notes TEXT,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  expires_at   TIMESTAMPTZ DEFAULT NOW() + INTERVAL '48 hours'
);

CREATE INDEX IF NOT EXISTS idx_pwreset_employee ON password_reset_requests(employee_id);
CREATE INDEX IF NOT EXISTS idx_pwreset_company  ON password_reset_requests(company_id, status);
CREATE INDEX IF NOT EXISTS idx_pwreset_status   ON password_reset_requests(status) WHERE status = 'pendente';