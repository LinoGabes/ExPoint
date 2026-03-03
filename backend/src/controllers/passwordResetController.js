/* ─────────────────────────────────────────────────────────────
   passwordResetController.js
   Fluxo de redefinição de senha para funcionários

   POST  /api/auth/employee/password-reset/request
     → Funcionário envia CPF/matrícula + nova senha (2x)
     → Cria solicitação pendente para a empresa aprovar

   GET   /api/auth/employee/password-reset/pending   (empresa)
     → Lista solicitações pendentes da empresa

   PATCH /api/auth/employee/password-reset/:id/approve  (empresa)
     → Aprova → aplica a nova senha hash ao funcionário

   PATCH /api/auth/employee/password-reset/:id/reject   (empresa)
     → Rejeita → marca como rejeitado
   ───────────────────────────────────────────────────────────── */

'use strict';

const bcrypt = require('bcryptjs');
const db     = require('../config/database');

/* ══════════════════════════════════════════════════════════════
   FUNCIONÁRIO: solicitar redefinição de senha
══════════════════════════════════════════════════════════════ */
const requestPasswordReset = async (req, res) => {
  const { identifier, newPassword, confirmPassword } = req.body;

  if (!identifier || !newPassword || !confirmPassword)
    return res.status(400).json({ error: 'Preencha todos os campos.' });

  if (newPassword !== confirmPassword)
    return res.status(400).json({ error: 'As senhas não coincidem.' });

  if (newPassword.length < 6)
    return res.status(400).json({ error: 'A nova senha deve ter no mínimo 6 caracteres.' });

  try {
    // Localiza o funcionário pelo CPF ou matrícula
    const clean = identifier.replace(/\D/g, '');
    const result = await db.query(
      `SELECT id, company_id, name FROM employees
       WHERE (cpf = $1 OR matricula = $2) AND active = true
       LIMIT 1`,
      [clean, identifier.trim()]
    );

    // Sempre retorna sucesso mesmo se não encontrou (segurança: não revela existência)
    if (!result.rows[0]) {
      return res.json({
        message: 'Se o funcionário existir, a solicitação foi enviada para a empresa.'
      });
    }

    const emp = result.rows[0];

    // Verifica se já há solicitação pendente para este funcionário
    const existing = await db.query(
      `SELECT id FROM password_reset_requests
       WHERE employee_id = $1 AND status = 'pendente' AND expires_at > NOW()`,
      [emp.id]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({
        error: 'Já existe uma solicitação de redefinição de senha pendente para este funcionário. Aguarde a aprovação da empresa.'
      });
    }

    // Hash da nova senha (só aplicada após aprovação)
    const rounds = parseInt(process.env.BCRYPT_ROUNDS) || 12;
    const newPasswordHash = await bcrypt.hash(newPassword, rounds);

    // Cria a solicitação
    await db.query(
      `INSERT INTO password_reset_requests
        (employee_id, company_id, new_password_hash)
       VALUES ($1, $2, $3)`,
      [emp.id, emp.company_id, newPasswordHash]
    );

    res.json({
      message: 'Solicitação enviada com sucesso! A empresa receberá a notificação e aprovará ou rejeitará sua solicitação em até 48 horas.'
    });

  } catch (err) {
    console.error('Erro ao solicitar redefinição de senha:', err.message);
    // Erro comum: tabela não existe — migration 004 não foi executada
    if (err.message?.includes('password_reset_requests') || err.code === '42P01') {
      return res.status(500).json({
        error: 'Tabela de redefinição de senha não encontrada. Execute a migration 004_password_reset.sql no banco de dados.'
      });
    }
    res.status(500).json({ error: 'Erro interno. Tente novamente.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   EMPRESA: listar solicitações pendentes
══════════════════════════════════════════════════════════════ */
const getPendingResets = async (req, res) => {
  const companyId = req.user.id;
  try {
    const result = await db.query(
      `SELECT
         r.id,
         r.status,
         r.created_at,
         r.expires_at,
         r.reviewed_at,
         r.review_notes,
         e.id   AS employee_id,
         e.name AS employee_name,
         e.cpf  AS employee_cpf,
         e.matricula,
         e.department,
         e.position
       FROM password_reset_requests r
       JOIN employees e ON e.id = r.employee_id
       WHERE r.company_id = $1
       ORDER BY
         CASE r.status WHEN 'pendente' THEN 0 ELSE 1 END,
         r.created_at DESC
       LIMIT 100`,
      [companyId]
    );
    res.json({ requests: result.rows });
  } catch (err) {
    console.error('getPendingResets:', err.message);
    if (err.code === '42P01') {
      return res.status(500).json({
        error: 'Tabela não encontrada. Execute: node src/config/migrate.js'
      });
    }
    res.status(500).json({ error: 'Erro ao buscar solicitações.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   EMPRESA: aprovar solicitação
══════════════════════════════════════════════════════════════ */
const approveReset = async (req, res) => {
  const companyId = req.user.id;
  const { id }    = req.params;
  const { notes } = req.body;

  try {
    // Busca a solicitação pendente
    const reqResult = await db.query(
      `SELECT r.*, e.id AS employee_id
       FROM password_reset_requests r
       JOIN employees e ON e.id = r.employee_id
       WHERE r.id = $1 AND r.company_id = $2 AND r.status = 'pendente'`,
      [id, companyId]
    );

    if (!reqResult.rows[0])
      return res.status(404).json({ error: 'Solicitação não encontrada ou já processada.' });

    const request = reqResult.rows[0];

    // Verifica expiração
    if (new Date(request.expires_at) < new Date())
      return res.status(410).json({ error: 'Esta solicitação expirou. O funcionário deve solicitar novamente.' });

    // Aplica a nova senha no funcionário
    await db.query(
      `UPDATE employees SET password_hash = $1 WHERE id = $2 AND company_id = $3`,
      [request.new_password_hash, request.employee_id, companyId]
    );

    // Marca como aprovado
    await db.query(
      `UPDATE password_reset_requests
       SET status = 'aprovado', reviewed_at = NOW(), review_notes = $1
       WHERE id = $2`,
      [notes || null, id]
    );

    res.json({ message: 'Senha redefinida com sucesso. O funcionário já pode fazer login com a nova senha.' });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao aprovar solicitação.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   EMPRESA: rejeitar solicitação
══════════════════════════════════════════════════════════════ */
const rejectReset = async (req, res) => {
  const companyId = req.user.id;
  const { id }    = req.params;
  const { notes } = req.body;

  try {
    const result = await db.query(
      `UPDATE password_reset_requests
       SET status = 'rejeitado', reviewed_at = NOW(), review_notes = $1
       WHERE id = $2 AND company_id = $3 AND status = 'pendente'
       RETURNING id`,
      [notes || null, id, companyId]
    );

    if (!result.rows.length)
      return res.status(404).json({ error: 'Solicitação não encontrada ou já processada.' });

    res.json({ message: 'Solicitação rejeitada.' });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao rejeitar solicitação.' });
  }
};

module.exports = { requestPasswordReset, getPendingResets, approveReset, rejectReset };