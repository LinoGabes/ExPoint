-- ============================================================
-- MIGRATION 001 — SCHEMA BASE DO SISTEMA
-- Criação das tabelas principais
-- ============================================================

BEGIN;

-- ============================================================
-- EXTENSÕES
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- TABELA: companies
-- ============================================================

CREATE TABLE IF NOT EXISTS companies (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       VARCHAR(150) NOT NULL,
  cnpj       VARCHAR(18)  NOT NULL UNIQUE,
  created_at TIMESTAMPTZ  DEFAULT now(),
  updated_at TIMESTAMPTZ  DEFAULT now()
);

-- Trigger updated_at
CREATE OR REPLACE FUNCTION trg_companies_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_companies_updated_at ON companies;
CREATE TRIGGER trg_companies_updated_at
BEFORE UPDATE ON companies
FOR EACH ROW EXECUTE FUNCTION trg_companies_updated_at();

-- ============================================================
-- TABELA: employees
-- ============================================================

CREATE TABLE IF NOT EXISTS employees (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name             VARCHAR(150) NOT NULL,
  cpf              VARCHAR(14)  NOT NULL,
  matricula        VARCHAR(50),
  email            VARCHAR(150),
  password_hash    VARCHAR(255),
  department       VARCHAR(100),
  position         VARCHAR(100),
  work_hours_start TIME,
  work_hours_end   TIME,
  is_active        BOOLEAN DEFAULT true,
  created_at       TIMESTAMPTZ DEFAULT now(),
  updated_at       TIMESTAMPTZ DEFAULT now(),

  CONSTRAINT uq_employee_cpf_company UNIQUE (company_id, cpf)
);

-- Trigger updated_at
CREATE OR REPLACE FUNCTION trg_employees_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_employees_updated_at ON employees;
CREATE TRIGGER trg_employees_updated_at
BEFORE UPDATE ON employees
FOR EACH ROW EXECUTE FUNCTION trg_employees_updated_at();

-- ============================================================
-- TABELA: time_records (BASE DA ARP)
-- ============================================================

CREATE TABLE IF NOT EXISTS time_records (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id             UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  company_id              UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,

  type                    VARCHAR(20) NOT NULL CHECK (type IN ('entrada', 'saida_almoco', 'retorno_almoco', 'saida')),
  recorded_at             TIMESTAMPTZ NOT NULL,
  recorded_at_brasilia    TEXT,
  ip_address              INET,

  -- Geolocalização e dispositivo
  latitude                DECIMAL(10,8),
  longitude               DECIMAL(11,8),
  location_name           TEXT,
  device_info             TEXT,

  -- Ajuste de ponto (Portaria 671 — Art. 70 §3)
  is_adjusted             BOOLEAN     NOT NULL DEFAULT false,
  original_record_id      UUID        REFERENCES time_records(id) ON DELETE SET NULL,
  notes                   TEXT,

  -- Campos ARP (Portaria 671)
  fuso_horario             VARCHAR(6)  DEFAULT '-0300',
  coletor_id               VARCHAR(2)  DEFAULT '02',
  record_hash              CHAR(64),
  nsr                      BIGINT,

  created_at               TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_time_records_employee
  ON time_records(employee_id);

CREATE INDEX IF NOT EXISTS idx_time_records_company
  ON time_records(company_id);

CREATE INDEX IF NOT EXISTS idx_time_records_recorded_at
  ON time_records(recorded_at);

-- ============================================================
-- TABELA: adjustment_requests (ajustes legais)
-- ============================================================

CREATE TABLE IF NOT EXISTS adjustment_requests (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  time_record_id UUID NOT NULL REFERENCES time_records(id) ON DELETE CASCADE,
  employee_id   UUID NOT NULL REFERENCES employees(id),
  company_id    UUID NOT NULL REFERENCES companies(id),

  reason        TEXT NOT NULL,
  status        VARCHAR(20) DEFAULT 'PENDING',
  created_at    TIMESTAMPTZ DEFAULT now(),
  decided_at    TIMESTAMPTZ
);

-- ============================================================
-- FINALIZA
-- ============================================================

COMMIT;