const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const db = require('../config/database');

router.get('/profile', auth(['employee']), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT e.id, e.name, e.cpf, e.matricula, e.email, e.department,
              e.position, e.work_hours_start, e.work_hours_end, e.lunch_duration_minutes,
              c.name as company_name
       FROM employees e JOIN companies c ON c.id = e.company_id WHERE e.id = $1`,
      [req.user.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Funcionário não encontrado.' });
    res.json({ employee: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar perfil.' });
  }
});

module.exports = router;