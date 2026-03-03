const db     = require('../config/database');
const crypto = require('crypto');
const net = require('net');

/* ── Calcula hash SHA-256 para a ARP (Anexo IX §6.5 item 8) ── */
function computeRecordHash(id, employeeId, companyId, type, recordedAt, recordedAtBrasilia, ipAddress) {
  const input = [id, employeeId, companyId, type, recordedAt, recordedAtBrasilia || '', ipAddress || ''].join('|');
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

const getBrasiliaTime = () => {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(new Date());
};

const getBrasiliaDate = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
   const year = parts.find(p => p.type === 'year')?.value;
  const month = parts.find(p => p.type === 'month')?.value;
  const day = parts.find(p => p.type === 'day')?.value;

  return `${year}-${month}-${day}`;
};

const clockIn = async (req, res) => {
  const employeeId = req.user.id;
  const companyId = req.user.companyId;
  const { type, latitude, longitude, locationName } = req.body;

  const validTypes = ['entrada', 'saida_almoco', 'retorno_almoco', 'saida'];
  if (!validTypes.includes(type)) {
    return res.status(400).json({ error: 'Tipo de ponto inválido.' });
  }

  try {
    const today = getBrasiliaDate();

    const existing = await db.query(
      `SELECT id FROM time_records
       WHERE employee_id = $1
         AND type = $2
         AND DATE(recorded_at AT TIME ZONE 'America/Sao_Paulo') = $3
         AND is_adjusted = false`,
      [employeeId, type, today]
    );

    if (existing.rows.length > 0) {
      return res.status(409).json({
        error: `Você já registrou "${type.replace('_', ' ')}" hoje.`
      });
    }

    const forwarded = req.headers['x-forwarded-for'];
    let ipAddress = null;

    if (forwarded) {
      ipAddress = String(forwarded).split(',')[0].trim();
    } else if (req.socket?.remoteAddress) {
      ipAddress = String(req.socket.remoteAddress).trim();
    }

    if (ipAddress === '::1') {
      ipAddress = '127.0.0.1';
    }

    if (ipAddress && net.isIP(ipAddress) === 0) {
      ipAddress = null;
    }

    const deviceInfo = req.headers['user-agent']?.substring(0, 200) || null;
    const brasiliaTime = getBrasiliaTime();

    const insertResult = await db.query(
      `INSERT INTO time_records
        (employee_id, company_id, type, recorded_at, recorded_at_brasilia,
         latitude, longitude, location_name, ip_address, device_info,
         fuso_horario, coletor_id)
       VALUES ($1, $2, $3, NOW(), $4, $5, $6, $7, $8, $9, '-0300', '02')
       RETURNING *`,
      [
        employeeId,
        companyId,
        type,
        brasiliaTime,
        latitude ?? null,
        longitude ?? null,
        locationName ?? null,
        ipAddress,
        deviceInfo
      ]
    );

    const inserted = insertResult.rows[0];

    const recordHash = computeRecordHash(
      inserted.id,
      employeeId,
      companyId,
      type,
      inserted.recorded_at?.toISOString() || '',
      brasiliaTime,
      ipAddress
    );

    res.status(201).json({
      message: 'Ponto registrado com sucesso!',
      record: { ...inserted, record_hash: recordHash }
    });
  } catch (err) {
  console.error('ERRO CLOCK-IN:', err);
  console.error('DETALHE:', err.message);
  res.status(500).json({
    error: 'Erro ao registrar ponto.',
    detail: err.message
  });
}
};

const getEmployeeHistory = async (req, res) => {
  const employeeId = req.user.id;
  const { startDate, endDate, page = 1, limit = 30 } = req.query;
  const offset = (page - 1) * limit;

  try {
    let query = `SELECT * FROM time_records WHERE employee_id = $1`;
    const params = [employeeId];
    let paramIdx = 2;

    if (startDate) { query += ` AND DATE(recorded_at AT TIME ZONE 'America/Sao_Paulo') >= $${paramIdx++}`; params.push(startDate); }
    if (endDate) { query += ` AND DATE(recorded_at AT TIME ZONE 'America/Sao_Paulo') <= $${paramIdx++}`; params.push(endDate); }

    query += ` ORDER BY recorded_at DESC LIMIT $${paramIdx++} OFFSET $${paramIdx}`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    const countResult = await db.query('SELECT COUNT(*) FROM time_records WHERE employee_id = $1', [employeeId]);

    res.json({
      records: result.rows,
      total: parseInt(countResult.rows[0].count),
      page: parseInt(page),
      totalPages: Math.ceil(countResult.rows[0].count / limit),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar histórico.' });
  }
};

const getAllRecords = async (req, res) => {
  const companyId = req.user.id;
  const { employeeId, startDate, endDate, page = 1, limit = 50 } = req.query;
  const offset = (page - 1) * limit;

  try {
    let query = `
      SELECT tr.*, e.name as employee_name, e.matricula, e.department, e.cpf
      FROM time_records tr
      JOIN employees e ON e.id = tr.employee_id
      WHERE tr.company_id = $1
    `;
    const params = [companyId];
    let paramIdx = 2;

    if (employeeId) { query += ` AND tr.employee_id = $${paramIdx++}`; params.push(employeeId); }
    if (startDate) { query += ` AND DATE(tr.recorded_at AT TIME ZONE 'America/Sao_Paulo') >= $${paramIdx++}`; params.push(startDate); }
    if (endDate) { query += ` AND DATE(tr.recorded_at AT TIME ZONE 'America/Sao_Paulo') <= $${paramIdx++}`; params.push(endDate); }

    query += ` ORDER BY tr.recorded_at DESC LIMIT $${paramIdx++} OFFSET $${paramIdx}`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    res.json({ records: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar registros.' });
  }
};

const getTodayStatus = async (req, res) => {
  const employeeId = req.user.id;
  const today = new Date().toISOString().split('T')[0];

  try {
    const result = await db.query(
      `SELECT type, recorded_at, recorded_at_brasilia, latitude, longitude, location_name
       FROM time_records
       WHERE employee_id = $1
         AND DATE(recorded_at AT TIME ZONE 'America/Sao_Paulo') = $2
         AND is_adjusted = false
       ORDER BY recorded_at ASC`,
      [employeeId, today]
    );
    res.json({ todayRecords: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar status do dia.' });
  }
};

module.exports = { clockIn, getEmployeeHistory, getAllRecords, getTodayStatus };