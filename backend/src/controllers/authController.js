const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../config/database');

const employeeLogin = async (req, res) => {
  const { identifier, password } = req.body;

  if (!identifier || !password)
    return res.status(400).json({ error: 'Identificador e senha são obrigatórios.' });

  try {
    const result = await db.query(
      `SELECT e.*, c.name as company_name 
       FROM employees e
       JOIN companies c ON c.id = e.company_id
       WHERE (e.cpf = $1 OR e.matricula = $1) AND e.active = true`,
      [identifier.replace(/\D/g, '').padEnd(11, '') || identifier]
    );

    let employee = result.rows[0];
    if (!employee) {
      const res2 = await db.query(
        `SELECT e.*, c.name as company_name 
         FROM employees e
         JOIN companies c ON c.id = e.company_id
         WHERE e.matricula = $1 AND e.active = true`,
        [identifier]
      );
      employee = res2.rows[0];
    }

    if (!employee) return res.status(401).json({ error: 'Credenciais inválidas.' });

    const passwordMatch = await bcrypt.compare(password, employee.password_hash);
    if (!passwordMatch) return res.status(401).json({ error: 'Credenciais inválidas.' });

    const token = jwt.sign(
      { id: employee.id, companyId: employee.company_id, name: employee.name, role: 'employee' },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
    );

    res.json({
      token,
      user: {
        id: employee.id, name: employee.name, cpf: employee.cpf,
        matricula: employee.matricula, department: employee.department,
        position: employee.position, companyId: employee.company_id,
        companyName: employee.company_name, role: 'employee',
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro interno do servidor.' });
  }
};

const companyLogin = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password)
    return res.status(400).json({ error: 'E-mail e senha são obrigatórios.' });

  try {
    const result = await db.query(
      'SELECT * FROM companies WHERE email = $1 AND active = true',
      [email.toLowerCase()]
    );

    const company = result.rows[0];
    if (!company) return res.status(401).json({ error: 'Credenciais inválidas.' });

    const passwordMatch = await bcrypt.compare(password, company.password_hash);
    if (!passwordMatch) return res.status(401).json({ error: 'Credenciais inválidas.' });

    const token = jwt.sign(
      { id: company.id, name: company.name, role: 'company' },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
    );

    res.json({
      token,
      user: {
        id: company.id, name: company.name, email: company.email,
        cnpj: company.cnpj, logoUrl: company.logo_url, role: 'company',
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro interno do servidor.' });
  }
};

module.exports = { employeeLogin, companyLogin };