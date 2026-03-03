const db = require('../config/database');

const requestAdjustment = async (req, res) => {
  const employeeId = req.user.id;
  const companyId = req.user.companyId;
  const { timeRecordId, requestType, requestedDatetime, originalDatetime, reason } = req.body;

  if (!requestType || !requestedDatetime || !reason)
    return res.status(400).json({ error: 'Campos obrigatórios faltando.' });

  try {
    const result = await db.query(
      `INSERT INTO adjustment_requests
        (employee_id, company_id, time_record_id, request_type, requested_datetime, original_datetime, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [employeeId, companyId, timeRecordId || null, requestType, requestedDatetime, originalDatetime || null, reason]
    );
    res.status(201).json({ message: 'Solicitação de ajuste enviada!', request: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao enviar solicitação.' });
  }
};

const getMyAdjustments = async (req, res) => {
  const employeeId = req.user.id;
  try {
    const result = await db.query(
      `SELECT ar.*, tr.type as original_type, tr.recorded_at_brasilia as original_time
       FROM adjustment_requests ar
       LEFT JOIN time_records tr ON tr.id = ar.time_record_id
       WHERE ar.employee_id = $1
       ORDER BY ar.created_at DESC`,
      [employeeId]
    );
    res.json({ adjustments: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar solicitações.' });
  }
};

const getPendingAdjustments = async (req, res) => {
  const companyId = req.user.id;
  try {
    const result = await db.query(
      `SELECT ar.*, e.name as employee_name, e.matricula, e.department,
              tr.type as original_type, tr.recorded_at_brasilia as original_time
       FROM adjustment_requests ar
       JOIN employees e ON e.id = ar.employee_id
       LEFT JOIN time_records tr ON tr.id = ar.time_record_id
       WHERE ar.company_id = $1
       ORDER BY ar.status = 'pendente' DESC, ar.created_at DESC`,
      [companyId]
    );
    res.json({ adjustments: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar solicitações.' });
  }
};

const reviewAdjustment = async (req, res) => {
  const companyId = req.user.id;
  const { id }    = req.params;
  const { status, reviewNotes } = req.body;

  if (!['aprovado', 'rejeitado'].includes(status))
    return res.status(400).json({ error: 'Status inválido.' });

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    // Busca a solicitação
    const adjResult = await client.query(
      'SELECT * FROM adjustment_requests WHERE id = $1 AND company_id = $2',
      [id, companyId]
    );
    const adj = adjResult.rows[0];
    if (!adj)               return res.status(404).json({ error: 'Solicitação não encontrada.' });
    if (adj.status !== 'pendente') return res.status(400).json({ error: 'Esta solicitação já foi avaliada.' });

    // Atualiza status da solicitação
    await client.query(
      `UPDATE adjustment_requests
       SET status = $1, review_notes = $2, reviewed_at = NOW(), reviewed_by = $3
       WHERE id = $4`,
      [status, reviewNotes || null, companyId, id]
    );

    // ── SE APROVADO: cria evento separado, NUNCA altera o original ──────────
    if (status === 'aprovado') {

      // Busca dados do registro original (se existir)
      let originalRec = null;
      if (adj.time_record_id) {
        const origResult = await client.query(
          'SELECT * FROM time_records WHERE id = $1',
          [adj.time_record_id]
        );
        originalRec = origResult.rows[0] || null;
      }

      if (adj.request_type === 'correcao' || adj.request_type === 'insercao') {
        // Determina o tipo do novo registro
        const newType = originalRec?.type || 'entrada';

        // Formata o horário de Brasília da nova data
        const newDatetime = new Date(adj.requested_datetime);
        const brasiliaStr = new Intl.DateTimeFormat('pt-BR', {
          timeZone: 'America/Sao_Paulo',
          dateStyle: 'short',
          timeStyle: 'medium',
        }).format(newDatetime);

        // Cria NOVO registro como evento separado
        // O original permanece intacto — o ARP garante isso via trigger
        await client.query(
          `INSERT INTO time_records
            (employee_id, company_id, type, recorded_at, recorded_at_brasilia,
             latitude, longitude, location_name, ip_address, device_info,
             is_adjusted, original_record_id, notes)
           VALUES ($1, $2, $3, $4, $5,
                   $6, $7, $8, $9, $10,
                   true, $11, $12)`,
          [
            adj.employee_id,
            companyId,
            newType,
            newDatetime.toISOString(),
            brasiliaStr,
            originalRec?.latitude    || null,
            originalRec?.longitude   || null,
            originalRec?.location_name || null,
            null,
            'Registro criado por ajuste aprovado',
            adj.time_record_id || null,  // referencia o original
            `Ajuste aprovado. Motivo: ${adj.reason}`,
          ]
        );

        // Marca o registro original como tendo um ajuste (campo não crítico — permitido pelo ARP)
        if (adj.time_record_id) {
          await client.query(
            'UPDATE time_records SET is_adjusted = true WHERE id = $1',
            [adj.time_record_id]
          );
        }

      } else if (adj.request_type === 'exclusao') {
        // EXCLUSÃO: não deleta — marca o original como "excluído por ajuste"
        // O registro continua no banco (imutabilidade ARP), mas é ignorado nos cálculos
        if (adj.time_record_id) {
          await client.query(
            `UPDATE time_records
             SET is_adjusted = true,
                 notes = COALESCE(notes || ' | ', '') || $1
             WHERE id = $2`,
            [`Exclusão aprovada via solicitação ${id}. Motivo: ${adj.reason}`, adj.time_record_id]
          );
        }
      }
    }

    await client.query('COMMIT');
    res.json({
      message: `Solicitação ${status} com sucesso.`,
      info: status === 'aprovado'
        ? 'Registro original preservado conforme Portaria MTP nº 671/2021. Evento de ajuste criado como registro separado.'
        : undefined,
    });

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Erro ao avaliar solicitação:', err);
    res.status(500).json({ error: 'Erro ao avaliar solicitação.' });
  } finally {
    client.release();
  }
};

module.exports = { requestAdjustment, getMyAdjustments, getPendingAdjustments, reviewAdjustment };