-- ============================================================
-- MIGRATION 002 — ARP (Registro Eletrônico de Ponto)
-- Portaria MTP nº 671/2021 — Anexo IX
-- VERSÃO À PROVA DE BALA (idempotente + segura)
-- ============================================================

BEGIN;

-- ============================================================
-- 0. EXTENSÕES NECESSÁRIAS
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================
-- 1. GARANTE company_id EM time_records
-- ============================================================

ALTER TABLE time_records
ADD COLUMN IF NOT EXISTS company_id UUID;

-- FK segura (cria só se não existir)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE constraint_name = 'fk_time_records_company'
  ) THEN
    ALTER TABLE time_records
    ADD CONSTRAINT fk_time_records_company
    FOREIGN KEY (company_id)
    REFERENCES companies(id)
    ON DELETE CASCADE;
  END IF;
END;
$$;

-- ============================================================
-- 2. COLUNAS ARP
-- ============================================================

ALTER TABLE time_records
ADD COLUMN IF NOT EXISTS fuso_horario  VARCHAR(6) DEFAULT '-0300',
ADD COLUMN IF NOT EXISTS coletor_id    VARCHAR(2) DEFAULT '02',
ADD COLUMN IF NOT EXISTS record_hash   CHAR(64),
ADD COLUMN IF NOT EXISTS nsr           BIGINT;

-- ============================================================
-- 3. FUNÇÃO NSR (SEQUENCIAL POR EMPRESA)
-- ============================================================

DROP FUNCTION IF EXISTS next_nsr(UUID);

CREATE FUNCTION next_nsr(p_company_id UUID)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
  v_nsr BIGINT;
BEGIN
  SELECT COALESCE(MAX(nsr), 0) + 1
    INTO v_nsr
    FROM time_records
   WHERE company_id = p_company_id;

  RETURN v_nsr;
END;
$$;

-- ============================================================
-- 4. FUNÇÃO DE HASH SHA-256 (ARP)
-- ============================================================

DROP FUNCTION IF EXISTS arp_compute_hash(
  UUID, UUID, UUID, TEXT, TIMESTAMPTZ, TEXT, INET
);

CREATE FUNCTION arp_compute_hash(
  p_id UUID,
  p_employee_id UUID,
  p_company_id UUID,
  p_type TEXT,
  p_recorded_at TIMESTAMPTZ,
  p_recorded_at_brasilia TEXT,
  p_ip_address INET
)
RETURNS CHAR(64)
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  RETURN encode(
    digest(
      (
        p_id::TEXT || '|' ||
        p_employee_id::TEXT || '|' ||
        p_company_id::TEXT || '|' ||
        p_type || '|' ||
        p_recorded_at::TEXT || '|' ||
        COALESCE(p_recorded_at_brasilia, '') || '|' ||
        COALESCE(p_ip_address::TEXT, '')
      ),
      'sha256'
    ),
    'hex'
  );
END;
$$;

-- ============================================================
-- 5. TABELA DE AUDITORIA ARP
-- ============================================================

CREATE TABLE IF NOT EXISTS arp_audit_log (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID REFERENCES companies(id) ON DELETE CASCADE,
  employee_id  UUID REFERENCES employees(id) ON DELETE SET NULL,
  record_id    UUID,
  event_type   VARCHAR(30) NOT NULL,
  blocked      BOOLEAN DEFAULT false,
  block_reason TEXT,
  db_user      TEXT DEFAULT current_user,
  occurred_at  TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_arp_audit_company
  ON arp_audit_log(company_id);

CREATE INDEX IF NOT EXISTS idx_arp_audit_occurred
  ON arp_audit_log(occurred_at);

CREATE INDEX IF NOT EXISTS idx_arp_audit_blocked
  ON arp_audit_log(blocked)
  WHERE blocked = true;

-- ============================================================
-- 6. LIMPA TRIGGERS ANTIGOS
-- ============================================================

DROP TRIGGER IF EXISTS trg_arp_insert ON time_records;
DROP TRIGGER IF EXISTS trg_arp_update ON time_records;
DROP TRIGGER IF EXISTS trg_arp_delete ON time_records;

DROP FUNCTION IF EXISTS trg_arp_before_insert();
DROP FUNCTION IF EXISTS trg_arp_before_update();
DROP FUNCTION IF EXISTS trg_arp_before_delete();

-- ============================================================
-- 7. TRIGGER — BEFORE INSERT
-- ============================================================

CREATE FUNCTION trg_arp_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.nsr := next_nsr(NEW.company_id);

  NEW.fuso_horario := COALESCE(NEW.fuso_horario, '-0300');
  NEW.coletor_id   := COALESCE(NEW.coletor_id, '02');

  NEW.record_hash := arp_compute_hash(
    NEW.id,
    NEW.employee_id,
    NEW.company_id,
    NEW.type,
    NEW.recorded_at,
    NEW.recorded_at_brasilia,
    NEW.ip_address
  );

  INSERT INTO arp_audit_log(company_id, employee_id, record_id, event_type)
  VALUES (NEW.company_id, NEW.employee_id, NEW.id, 'INSERT');

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_arp_insert
BEFORE INSERT ON time_records
FOR EACH ROW
EXECUTE FUNCTION trg_arp_before_insert();

-- ============================================================
-- 8. TRIGGER — BEFORE UPDATE (BLOQUEIO LEGAL)
-- ============================================================

CREATE FUNCTION trg_arp_before_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.employee_id          IS DISTINCT FROM NEW.employee_id OR
     OLD.company_id           IS DISTINCT FROM NEW.company_id OR
     OLD.type                 IS DISTINCT FROM NEW.type OR
     OLD.recorded_at          IS DISTINCT FROM NEW.recorded_at OR
     OLD.recorded_at_brasilia IS DISTINCT FROM NEW.recorded_at_brasilia OR
     OLD.record_hash          IS DISTINCT FROM NEW.record_hash OR
     OLD.nsr                  IS DISTINCT FROM NEW.nsr
  THEN
    INSERT INTO arp_audit_log(
      company_id, employee_id, record_id,
      event_type, blocked, block_reason
    ) VALUES (
      OLD.company_id, OLD.employee_id, OLD.id,
      'UPDATE_ATTEMPT', true,
      'Alteração de campo imutável da ARP bloqueada (Portaria 671/2021)'
    );

    RAISE EXCEPTION
      'ARP: registros de ponto são imutáveis conforme Portaria MTP nº 671/2021';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_arp_update
BEFORE UPDATE ON time_records
FOR EACH ROW
EXECUTE FUNCTION trg_arp_before_update();

-- ============================================================
-- 9. TRIGGER — BEFORE DELETE (BLOQUEIO TOTAL)
-- ============================================================

CREATE FUNCTION trg_arp_before_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO arp_audit_log(
    company_id, employee_id, record_id,
    event_type, blocked, block_reason
  ) VALUES (
    OLD.company_id, OLD.employee_id, OLD.id,
    'DELETE_ATTEMPT', true,
    'Exclusão de ARP proibida (Portaria 671/2021)'
  );

  RAISE EXCEPTION
    'ARP: exclusão de registro de ponto é proibida por lei';
END;
$$;

CREATE TRIGGER trg_arp_delete
BEFORE DELETE ON time_records
FOR EACH ROW
EXECUTE FUNCTION trg_arp_before_delete();

-- ============================================================
-- 10. ÍNDICES
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_time_records_hash
  ON time_records(record_hash);

CREATE INDEX IF NOT EXISTS idx_time_records_company_nsr
  ON time_records(company_id, nsr);

CREATE INDEX IF NOT EXISTS idx_time_records_coletor
  ON time_records(coletor_id);

COMMIT;