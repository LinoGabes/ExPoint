/* ─────────────────────────────────────────────────────────────
   arpController.js — ARP: Armazenamento de Registro de Ponto
   Portaria MTP nº 671/2021

   Rotas (todas requerem auth company):
     GET  /api/arp/integridade        → verifica hashes de todos os registros
     GET  /api/arp/audit-log          → histórico do audit log
     GET  /api/arp/status             → resumo do status ARP
   ───────────────────────────────────────────────────────────── */

const db = require('../config/database');

/* ══════════════════════════════════════════════════════════════
   1. VERIFICAÇÃO DE INTEGRIDADE
   Recomputa o SHA-256 de cada registro e compara com o salvo.
   Qualquer divergência indica adulteração.
══════════════════════════════════════════════════════════════ */
const checkIntegridade = async (req, res) => {
  const companyId = req.user.id;

  try {
    // Busca todos os registros da empresa e recomputa o hash
    const result = await db.query(`
      SELECT
        id,
        type,
        recorded_at_brasilia,
        record_hash,
        arp_compute_hash(
          id, employee_id, company_id, type,
          recorded_at, recorded_at_brasilia, ip_address
        ) AS computed_hash,
        record_hash = arp_compute_hash(
          id, employee_id, company_id, type,
          recorded_at, recorded_at_brasilia, ip_address
        ) AS valid
      FROM time_records
      WHERE company_id = $1
      ORDER BY recorded_at DESC
    `, [companyId]);

    const records      = result.rows;
    const total        = records.length;
    const invalid      = records.filter(r => !r.valid || !r.record_hash);
    const invalidCount = invalid.length;
    const status       = invalidCount === 0 ? 'ok' : invalidCount <= 3 ? 'warning' : 'breach';

    // Salva resultado na tabela de verificações
    await db.query(`
      INSERT INTO arp_integrity_checks
        (total_records, valid_records, invalid_count, invalid_ids, status, notes)
      VALUES ($1, $2, $3, $4, $5, $6)
    `, [
      total,
      total - invalidCount,
      invalidCount,
      invalid.map(r => r.id),
      status,
      invalidCount > 0
        ? `${invalidCount} registro(s) com hash inválido detectado(s).`
        : 'Todos os registros íntegros.',
    ]);

    res.json({
      status,
      total,
      valid:   total - invalidCount,
      invalid: invalidCount,
      checked_at: new Date().toISOString(),
      invalid_records: invalid.map(r => ({
        id:                  r.id,
        type:                r.type,
        recorded_at_brasilia: r.recorded_at_brasilia,
        hash_stored:         r.record_hash,
        hash_computed:       r.computed_hash,
      })),
      message: invalidCount === 0
        ? '✅ Todos os registros estão íntegros.'
        : `⚠️ ${invalidCount} registro(s) com divergência de hash detectado(s). Possível adulteração.`,
    });

  } catch (err) {
    console.error('Erro na verificação de integridade:', err);
    res.status(500).json({ error: 'Erro ao verificar integridade dos registros.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   2. AUDIT LOG
   Retorna o histórico de eventos ARP da empresa.
══════════════════════════════════════════════════════════════ */
const getAuditLog = async (req, res) => {
  const companyId = req.user.id;
  const { page = 1, limit = 50, event_type } = req.query;
  const offset = (page - 1) * limit;

  try {
    let where  = 'WHERE company_id = $1';
    const params = [companyId];
    let idx = 2;

    if (event_type) {
      where += ` AND event_type = $${idx++}`;
      params.push(event_type);
    }

    const result = await db.query(`
      SELECT
        al.id,
        al.event_type,
        al.record_id,
        al.employee_id,
        al.blocked,
        al.block_reason,
        al.occurred_at,
        al.db_user,
        e.name AS employee_name
      FROM arp_audit_log al
      LEFT JOIN employees e ON e.id = al.employee_id
      ${where}
      ORDER BY al.occurred_at DESC
      LIMIT $${idx++} OFFSET $${idx}
    `, [...params, limit, offset]);

    const countResult = await db.query(
      `SELECT COUNT(*) FROM arp_audit_log ${where}`,
      params
    );

    const blockedCount = await db.query(
      `SELECT COUNT(*) FROM arp_audit_log WHERE company_id = $1 AND blocked = true`,
      [companyId]
    );

    res.json({
      logs:          result.rows,
      total:         parseInt(countResult.rows[0].count),
      blocked_total: parseInt(blockedCount.rows[0].count),
      page:          parseInt(page),
    });

  } catch (err) {
    console.error('Erro ao buscar audit log:', err);
    res.status(500).json({ error: 'Erro ao buscar audit log.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   3. STATUS GERAL DO ARP
   Resumo rápido para exibir no dashboard da empresa.
══════════════════════════════════════════════════════════════ */
const getArpStatus = async (req, res) => {
  const companyId = req.user.id;

  try {
    // Total de registros
    const totalRec = await db.query(
      'SELECT COUNT(*) FROM time_records WHERE company_id = $1',
      [companyId]
    );

    // Registros sem hash (anteriores à migration)
    const noHash = await db.query(
      'SELECT COUNT(*) FROM time_records WHERE company_id = $1 AND record_hash IS NULL',
      [companyId]
    );

    // Tentativas bloqueadas de adulteração
    const blocked = await db.query(
      `SELECT COUNT(*) FROM arp_audit_log WHERE company_id = $1 AND blocked = true`,
      [companyId]
    );

    // Última verificação de integridade
    const lastCheck = await db.query(
      `SELECT * FROM arp_integrity_checks ORDER BY checked_at DESC LIMIT 1`
    );

    // Registro mais antigo (para informar prazo de retenção)
    const oldest = await db.query(
      `SELECT recorded_at FROM time_records WHERE company_id = $1 ORDER BY recorded_at ASC LIMIT 1`,
      [companyId]
    );

    res.json({
      total_records:       parseInt(totalRec.rows[0].count),
      records_without_hash: parseInt(noHash.rows[0].count),
      blocked_attempts:    parseInt(blocked.rows[0].count),
      last_integrity_check: lastCheck.rows[0] || null,
      oldest_record:       oldest.rows[0]?.recorded_at || null,
      arp_active:          true,
      portaria:            'Portaria MTP nº 671/2021',
    });

  } catch (err) {
    console.error('Erro ao buscar status ARP:', err);
    res.status(500).json({ error: 'Erro ao buscar status ARP.' });
  }
};

module.exports = { checkIntegridade, getAuditLog, getArpStatus };