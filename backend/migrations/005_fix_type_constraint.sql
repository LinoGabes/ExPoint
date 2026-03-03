-- ============================================================
-- MIGRATION 005 — Colunas ausentes em time_records
-- Corrige o 500 no clock-in e em todos os demais endpoints
-- que dependem de: latitude, longitude, location_name,
-- device_info, is_adjusted, original_record_id, notes
-- ============================================================

-- 1. Colunas de geolocalização e dispositivo
ALTER TABLE time_records
  ADD COLUMN IF NOT EXISTS latitude             DECIMAL(10,8),
  ADD COLUMN IF NOT EXISTS longitude            DECIMAL(11,8),
  ADD COLUMN IF NOT EXISTS location_name        TEXT,
  ADD COLUMN IF NOT EXISTS device_info          TEXT;

-- 2. Colunas de ajuste (usadas pelos ajustes de ponto e pelo AEJ/AFD)
ALTER TABLE time_records
  ADD COLUMN IF NOT EXISTS is_adjusted          BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS original_record_id   UUID REFERENCES time_records(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS notes                TEXT;

-- 3. Corrige o CHECK constraint do campo type
--    (estava com IN ('IN','OUT') mas o sistema usa os valores abaixo)
DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  -- Remove qualquer CHECK antigo sobre type
  SELECT constraint_name INTO v_constraint
  FROM information_schema.table_constraints
  WHERE table_name = 'time_records'
    AND constraint_type = 'CHECK'
    AND constraint_name LIKE '%type%'
  LIMIT 1;

  IF v_constraint IS NOT NULL THEN
    EXECUTE 'ALTER TABLE time_records DROP CONSTRAINT ' || v_constraint;
  END IF;

  -- Alarga a coluna e reaplica o CHECK correto
  ALTER TABLE time_records
    ALTER COLUMN type TYPE VARCHAR(20);

  -- Adiciona apenas se não existir
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_name = 'time_records'
      AND constraint_name = 'time_records_type_check'
  ) THEN
    ALTER TABLE time_records
      ADD CONSTRAINT time_records_type_check
      CHECK (type IN ('entrada', 'saida_almoco', 'retorno_almoco', 'saida'));
  END IF;

  RAISE NOTICE 'Migration 005: colunas e constraints corrigidos com sucesso.';
END;
$$;

-- 4. Índices úteis para consultas por ajuste
CREATE INDEX IF NOT EXISTS idx_time_records_is_adjusted
  ON time_records(is_adjusted)
  WHERE is_adjusted = true;

CREATE INDEX IF NOT EXISTS idx_time_records_original
  ON time_records(original_record_id)
  WHERE original_record_id IS NOT NULL;