-- ============================================================
-- MIGRATION 006 — Sistema de assinaturas (Mercado Pago)
-- ============================================================

-- 1. Colunas extras na tabela companies
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS email          VARCHAR(150),
  ADD COLUMN IF NOT EXISTS password_hash  TEXT,
  ADD COLUMN IF NOT EXISTS logo_url       TEXT,
  ADD COLUMN IF NOT EXISTS active         BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS employee_limit INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS owner_name     VARCHAR(150);

-- 2. Tabela de assinaturas
CREATE TABLE IF NOT EXISTS subscriptions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,

  -- Plano
  employee_count        INTEGER     NOT NULL,          -- nº de funcionários contratados
  price_per_employee    NUMERIC(8,2) NOT NULL,         -- R$ X por funcionário
  total_monthly         NUMERIC(10,2) GENERATED ALWAYS AS (employee_count * price_per_employee) STORED,

  -- Status
  status                VARCHAR(20) NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending','active','suspended','cancelled')),

  -- Datas
  current_period_start  DATE,
  current_period_end    DATE,
  next_billing_date     DATE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Mercado Pago
  mp_subscription_id    TEXT,   -- ID da assinatura recorrente (cartão)
  mp_preapproval_id     TEXT,   -- alias para cartão recorrente
  mp_payer_email        TEXT,

  -- Cobrança manual (PIX/boleto)
  payment_method        VARCHAR(20) DEFAULT 'manual'
                          CHECK (payment_method IN ('card','manual')),

  UNIQUE(company_id)   -- uma assinatura por empresa
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_company ON subscriptions(company_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status  ON subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_next_billing ON subscriptions(next_billing_date);

-- 3. Histórico de pagamentos
CREATE TABLE IF NOT EXISTS payments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,

  mp_payment_id   TEXT,
  mp_status       VARCHAR(30),   -- approved, pending, rejected, cancelled
  amount          NUMERIC(10,2) NOT NULL,
  payment_method  VARCHAR(20),   -- card, pix, boleto
  reference_month DATE,          -- mês a que se refere (YYYY-MM-01)
  paid_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payments_subscription ON payments(subscription_id);
CREATE INDEX IF NOT EXISTS idx_payments_mp_id        ON payments(mp_payment_id);

-- 4. Trigger updated_at em subscriptions
CREATE OR REPLACE FUNCTION trg_subscriptions_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_subscriptions_updated_at ON subscriptions;
CREATE TRIGGER trg_subscriptions_updated_at
  BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION trg_subscriptions_updated_at();

-- 5. Unique parcial em mp_payment_id (ignora NULLs)
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_mp_unique
  ON payments(mp_payment_id)
  WHERE mp_payment_id IS NOT NULL;