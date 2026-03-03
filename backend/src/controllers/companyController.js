const bcrypt = require('bcryptjs');
const db = require('../config/database');

const getEmployees = async (req, res) => {
  const companyId = req.user.id;
  try {
    const result = await db.query(
      `SELECT id, name, cpf, matricula, email, department, position,
              work_hours_start, work_hours_end, lunch_duration_minutes, active, created_at
       FROM employees WHERE company_id = $1 ORDER BY name ASC`,
      [companyId]
    );
    res.json({ employees: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar funcionários.' });
  }
};

const createEmployee = async (req, res) => {
  const companyId = req.user.id;
  const { name, cpf, matricula, email, department, position, password,
          workHoursStart, workHoursEnd, lunchDurationMinutes } = req.body;

  if (!name || !cpf || !password)
    return res.status(400).json({ error: 'Nome, CPF e senha são obrigatórios.' });

  try {
    const passwordHash = await bcrypt.hash(password, parseInt(process.env.BCRYPT_ROUNDS) || 12);
    const cpfClean = cpf.replace(/\D/g, '');

    const result = await db.query(
      `INSERT INTO employees
        (company_id, name, cpf, matricula, email, department, position, password_hash,
         work_hours_start, work_hours_end, lunch_duration_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id, name, cpf, matricula, email, department, position, active, created_at`,
      [companyId, name, cpfClean, matricula, email, department, position, passwordHash,
       workHoursStart || '08:00', workHoursEnd || '17:00', lunchDurationMinutes || 60]
    );
    res.status(201).json({ employee: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'CPF já cadastrado.' });
    console.error(err);
    res.status(500).json({ error: 'Erro ao cadastrar funcionário.' });
  }
};

const getDashboard = async (req, res) => {
  const companyId = req.user.id;
  const today = new Date().toISOString().split('T')[0];

  try {
    const totalEmp = await db.query(
      'SELECT COUNT(*) FROM employees WHERE company_id = $1 AND active = true', [companyId]
    );
    const presentToday = await db.query(
      `SELECT COUNT(DISTINCT employee_id) as count FROM time_records
       WHERE company_id = $1 AND DATE(recorded_at AT TIME ZONE 'America/Sao_Paulo') = $2`,
      [companyId, today]
    );
    const pendingAdj = await db.query(
      `SELECT COUNT(*) FROM adjustment_requests WHERE company_id = $1 AND status = 'pendente'`, [companyId]
    );
    const todayRecords = await db.query(
      `SELECT tr.type, tr.recorded_at_brasilia, tr.location_name, e.name as employee_name, e.department
       FROM time_records tr JOIN employees e ON e.id = tr.employee_id
       WHERE tr.company_id = $1 AND DATE(tr.recorded_at AT TIME ZONE 'America/Sao_Paulo') = $2
       ORDER BY tr.recorded_at DESC LIMIT 20`,
      [companyId, today]
    );

    res.json({
      stats: {
        totalEmployees: parseInt(totalEmp.rows[0].count),
        presentToday: parseInt(presentToday.rows[0].count),
        pendingAdjustments: parseInt(pendingAdj.rows[0].count),
        absentToday: parseInt(totalEmp.rows[0].count) - parseInt(presentToday.rows[0].count),
      },
      recentRecords: todayRecords.rows,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao carregar dashboard.' });
  }
};

const getReport = async (req, res) => {
  const companyId = req.user.id;
  const { startDate, endDate, employeeId } = req.query;

  if (!startDate || !endDate)
    return res.status(400).json({ error: 'Período obrigatório.' });

  try {
    let query = `
      SELECT e.id as employee_id, e.name as employee_name, e.matricula, e.department, e.cpf,
        DATE(tr.recorded_at AT TIME ZONE 'America/Sao_Paulo') as work_date,
        json_agg(json_build_object('id', tr.id, 'type', tr.type, 'time', tr.recorded_at_brasilia,
          'location', tr.location_name, 'is_adjusted', tr.is_adjusted) ORDER BY tr.recorded_at) as records
      FROM employees e
      LEFT JOIN time_records tr ON tr.employee_id = e.id
        AND DATE(tr.recorded_at AT TIME ZONE 'America/Sao_Paulo') BETWEEN $2 AND $3
      WHERE e.company_id = $1
    `;
    const params = [companyId, startDate, endDate];
    let idx = 4;

    if (employeeId) { query += ` AND e.id = $${idx++}`; params.push(employeeId); }
    query += ' GROUP BY e.id, work_date ORDER BY e.name, work_date';

    const result = await db.query(query, params);
    res.json({ report: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao gerar relatório.' });
  }
};

const updateEmployee = async (req, res) => {
  const companyId = req.user.id;
  const { id } = req.params;
  const { name, cpf, matricula, email, department, position, active, password } = req.body;
  if (!name) return res.status(400).json({ error: 'Nome é obrigatório.' });
  try {
    // Valida CPF se fornecido
    let cpfClean = null;
    if (cpf !== undefined && cpf !== null && String(cpf).trim() !== '') {
      cpfClean = String(cpf).replace(/\D/g, '');
      if (cpfClean.length !== 11)
        return res.status(400).json({ error: 'CPF inválido. Informe os 11 dígitos.' });
    }

    // Monta UPDATE dinamicamente para incluir CPF apenas quando enviado
    // Parâmetros fixos: $1...$6 = campos, $7 = id, $8 = companyId
    // Parâmetro opcional: $9 = cpfClean (quando fornecido)
    const setCpf = cpfClean ? ', cpf=$9' : '';
    const params = [
      name,
      matricula  !== undefined ? (matricula  || null) : null,
      email      !== undefined ? (email      || null) : null,
      department !== undefined ? (department || null) : null,
      position   !== undefined ? (position   || null) : null,
      active     !== undefined ? active : true,
      id,
      companyId
    ];
    if (cpfClean) params.push(cpfClean);

    const result = await db.query(
      `UPDATE employees
       SET name=$1, matricula=$2, email=$3, department=$4, position=$5, active=$6${setCpf}
       WHERE id=$7 AND company_id=$8
       RETURNING id, name, cpf, matricula, email, department, position, active`,
      params
    );

    if (!result.rows.length)
      return res.status(404).json({ error: 'Funcionário não encontrado.' });

    // Verifica conflito de CPF (retorno tardio do UNIQUE)
    // (normalmente o catch já captura o código 23505)

    // Atualiza senha apenas se fornecida
    if (password && String(password).trim().length >= 6) {
      const passwordHash = await bcrypt.hash(password, parseInt(process.env.BCRYPT_ROUNDS) || 12);
      await db.query(
        'UPDATE employees SET password_hash=$1 WHERE id=$2 AND company_id=$3',
        [passwordHash, id, companyId]
      );
    }

    res.json({ employee: result.rows[0] });
  } catch (err) {
    console.error('updateEmployee error:', err.message);
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Este CPF já está cadastrado para outro funcionário.' });
    }
    res.status(500).json({ error: 'Erro ao atualizar funcionário.' });
  }
};

module.exports = { getEmployees, createEmployee, getDashboard, getReport, updateEmployee };