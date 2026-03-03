/**
 * subscriptionController.js
 * Gerencia cadastro de empresas, assinaturas e webhooks do Mercado Pago
 *
 * Variáveis de ambiente necessárias:
 *   MP_ACCESS_TOKEN  — Access Token de produção do Mercado Pago
 *   MP_WEBHOOK_SECRET — (opcional) chave para validar assinatura do webhook
 *   PRICE_PER_EMPLOYEE — preço por funcionário em reais (ex: "9.90")
 *   FRONTEND_URL     — URL do frontend para redirect após pagamento
 */

const db     = require('../config/database');
const bcrypt = require('bcryptjs');
const jwt    = require('jsonwebtoken');
const crypto = require('crypto');

const MP_BASE    = 'https://api.mercadopago.com';
const MP_TOKEN   = () => process.env.MP_ACCESS_TOKEN || '';
const PRICE_PER  = () => parseFloat(process.env.PRICE_PER_EMPLOYEE || '9.90');

/* ─── Helper: chama a API do Mercado Pago ─────────────────── */
async function mpFetch(path, method = 'GET', body = null) {
  const opts = {
    method,
    headers: {
      'Authorization': `Bearer ${MP_TOKEN()}`,
      'Content-Type':  'application/json',
      'X-Idempotency-Key': crypto.randomUUID(),
    },
  };
  if (body) opts.body = JSON.stringify(body);
  const res  = await fetch(`${MP_BASE}${path}`, opts);
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.message || 'MP API error'), { mpData: data, status: res.status });
  return data;
}

/* ══════════════════════════════════════════════════════════════
   1. CADASTRO DE EMPRESA + INÍCIO DE ASSINATURA
   POST /api/subscription/register
   Body: { companyName, cnpj, ownerName, email, password, employeeCount, paymentMethod }
══════════════════════════════════════════════════════════════ */
const register = async (req, res) => {
  const { companyName, cnpj, ownerName, email, password, employeeCount, paymentMethod } = req.body;

  // Validações básicas
  if (!companyName || !cnpj || !ownerName || !email || !password || !employeeCount || !paymentMethod)
    return res.status(400).json({ error: 'Preencha todos os campos obrigatórios.' });

  const count = parseInt(employeeCount);
  if (isNaN(count) || count < 1)
    return res.status(400).json({ error: 'Quantidade de funcionários inválida.' });

  if (!['card', 'manual'].includes(paymentMethod))
    return res.status(400).json({ error: 'Método de pagamento inválido.' });

  const cnpjClean = cnpj.replace(/\D/g, '');
  if (cnpjClean.length !== 14)
    return res.status(400).json({ error: 'CNPJ inválido.' });

  if (password.length < 6)
    return res.status(400).json({ error: 'Senha deve ter no mínimo 6 caracteres.' });

  try {
    // Verifica duplicidade
    const dupCheck = await db.query(
      'SELECT id FROM companies WHERE email = $1 OR cnpj = $2',
      [email, cnpjClean]
    );
    if (dupCheck.rows.length > 0)
      return res.status(409).json({ error: 'E-mail ou CNPJ já cadastrado.' });

    const passwordHash = await bcrypt.hash(password, parseInt(process.env.BCRYPT_ROUNDS) || 12);
    const pricePerEmp  = PRICE_PER();
    const totalMonthly = (count * pricePerEmp).toFixed(2);

    // Cria empresa com status inactive — ativa após pagamento confirmado
    const companyResult = await db.query(
      `INSERT INTO companies (name, cnpj, email, password_hash, owner_name, employee_limit, active)
       VALUES ($1, $2, $3, $4, $5, $6, false)
       RETURNING id, name, email`,
      [companyName, cnpjClean, email, passwordHash, ownerName, count]
    );
    const company = companyResult.rows[0];

    // Cria assinatura pendente
    await db.query(
      `INSERT INTO subscriptions
         (company_id, employee_count, price_per_employee, status, payment_method)
       VALUES ($1, $2, $3, 'pending', $4)`,
      [company.id, count, pricePerEmp, paymentMethod]
    );

    // ── CARTÃO: cria preferência de pagamento recorrente ──────
    if (paymentMethod === 'card') {
      const preference = await mpFetch('/checkout/preferences', 'POST', {
        items: [{
          id:          'expoint-subscription',
          title:       `ExPoint — ${count} funcionário${count > 1 ? 's' : ''}/mês`,
          description: `Assinatura mensal ExPoint · R$ ${pricePerEmp.toFixed(2)}/funcionário`,
          quantity:    1,
          currency_id: 'BRL',
          unit_price:  parseFloat(totalMonthly),
        }],
        payer: { email },
        back_urls: {
          success: `${process.env.FRONTEND_URL}/cadastro-sucesso.html?method=card`,
          failure: `${process.env.FRONTEND_URL}/cadastro.html?erro=pagamento`,
          pending: `${process.env.FRONTEND_URL}/cadastro-sucesso.html?method=card&status=pending`,
        },
        auto_return:          'approved',
        external_reference:   company.id,
        notification_url:     `${process.env.BACKEND_URL || 'http://localhost:55000'}/api/subscription/webhook`,
        statement_descriptor: 'EXPOINT',
        expires:              false,
      });

      return res.status(201).json({
        message:     'Empresa criada. Redirecione para o pagamento.',
        companyId:   company.id,
        checkoutUrl: preference.init_point,   // URL do checkout MP
        sandbox_url: preference.sandbox_init_point,
        totalMonthly,
        pricePerEmployee: pricePerEmp,
      });
    }

    // ── PIX / BOLETO: cria cobrança manual ────────────────────
    const payment = await mpFetch('/v1/payments', 'POST', {
      transaction_amount: parseFloat(totalMonthly),
      description:        `ExPoint — ${count} funcionário${count > 1 ? 's' : ''} (1º mês)`,
      payment_method_id:  'pix',
      payer:              { email },
      external_reference: company.id,
      notification_url:   `${process.env.BACKEND_URL || 'http://localhost:55000'}/api/subscription/webhook`,
      date_of_expiration: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(), // 3 dias
    });

    // Salva o pagamento pendente
    await db.query(
      `INSERT INTO payments (subscription_id, company_id, mp_payment_id, mp_status, amount, payment_method, reference_month)
       SELECT s.id, $1, $2, $3, $4, 'pix', date_trunc('month', now())::date
       FROM subscriptions s WHERE s.company_id = $1`,
      [company.id, String(payment.id), payment.status, totalMonthly]
    );

    return res.status(201).json({
      message:        'Empresa criada. Aguardando pagamento PIX.',
      companyId:      company.id,
      totalMonthly,
      pricePerEmployee: pricePerEmp,
      pix: {
        qr_code:      payment.point_of_interaction?.transaction_data?.qr_code,
        qr_code_base64: payment.point_of_interaction?.transaction_data?.qr_code_base64,
        copy_paste:   payment.point_of_interaction?.transaction_data?.qr_code,
      },
      mp_payment_id: payment.id,
    });

  } catch (err) {
    console.error('register error:', err.message, err.mpData || '');
    if (err.status === 401)
      return res.status(500).json({ error: 'Credenciais do Mercado Pago inválidas. Contate o suporte.' });
    res.status(500).json({ error: 'Erro ao criar empresa. Tente novamente.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   2. WEBHOOK — Mercado Pago notifica pagamentos
   POST /api/subscription/webhook
   (sem autenticação JWT — validado pela assinatura MP)
══════════════════════════════════════════════════════════════ */
const webhook = async (req, res) => {
  // Responde 200 imediatamente para o MP não reenviar
  res.sendStatus(200);

  try {
    const { type, data } = req.body;

    // Só processa pagamentos aprovados
    if (type !== 'payment') return;

    const mpPaymentId = data?.id;
    if (!mpPaymentId) return;

    // Busca detalhes do pagamento no MP
    const payment = await mpFetch(`/v1/payments/${mpPaymentId}`);
    if (payment.status !== 'approved') {
      // Se rejeitado, marca como rejeitado
      if (payment.status === 'rejected' || payment.status === 'cancelled') {
        await db.query(
          `UPDATE payments SET mp_status = $1 WHERE mp_payment_id = $2`,
          [payment.status, String(mpPaymentId)]
        );
      }
      return;
    }

    const companyId = payment.external_reference;
    if (!companyId) return;

    // Calcula período da assinatura (1 mês a partir de hoje)
    const now   = new Date();
    const start = now.toISOString().split('T')[0];
    const end   = new Date(now.setMonth(now.getMonth() + 1)).toISOString().split('T')[0];

    // Ativa a empresa e atualiza a assinatura
    await db.query('UPDATE companies SET active = true WHERE id = $1', [companyId]);

    await db.query(
      `UPDATE subscriptions
       SET status = 'active',
           current_period_start = $2,
           current_period_end   = $3,
           next_billing_date    = $3,
           mp_payment_id        = $4,
           mp_payer_email       = $5
       WHERE company_id = $1`,
      [companyId, start, end, String(payment.id), payment.payer?.email]
    );

    // Registra pagamento no histórico
    await db.query(
      `INSERT INTO payments
         (subscription_id, company_id, mp_payment_id, mp_status, amount, payment_method, reference_month, paid_at)
       SELECT s.id, $1, $2, 'approved', $3, $4, date_trunc('month', now())::date, now()
       FROM subscriptions s WHERE s.company_id = $1
       ON CONFLICT (mp_payment_id) DO UPDATE SET mp_status = 'approved', paid_at = now()`,
      [companyId, String(payment.id), payment.transaction_amount, payment.payment_type_id || 'pix']
    );

    console.log(`✅ Pagamento aprovado — empresa ${companyId} ativada`);
  } catch (err) {
    console.error('webhook error:', err.message);
  }
};

/* ══════════════════════════════════════════════════════════════
   3. STATUS DA ASSINATURA (para o painel da empresa)
   GET /api/subscription/status  [auth: company]
══════════════════════════════════════════════════════════════ */
const getStatus = async (req, res) => {
  const companyId = req.user.id;
  try {
    const result = await db.query(
      `SELECT s.*,
              c.name as company_name, c.email, c.employee_limit,
              (SELECT json_agg(p ORDER BY p.created_at DESC)
               FROM payments p WHERE p.company_id = c.id LIMIT 6) as recent_payments
       FROM subscriptions s
       JOIN companies c ON c.id = s.company_id
       WHERE s.company_id = $1`,
      [companyId]
    );
    if (!result.rows.length)
      return res.status(404).json({ error: 'Assinatura não encontrada.' });

    res.json({ subscription: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar assinatura.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   4. GERA NOVO PIX para renovação manual
   POST /api/subscription/renew-pix  [auth: company]
══════════════════════════════════════════════════════════════ */
const renewPix = async (req, res) => {
  const companyId = req.user.id;
  try {
    const subResult = await db.query(
      `SELECT s.*, c.email FROM subscriptions s
       JOIN companies c ON c.id = s.company_id
       WHERE s.company_id = $1`,
      [companyId]
    );
    if (!subResult.rows.length)
      return res.status(404).json({ error: 'Assinatura não encontrada.' });

    const sub   = subResult.rows[0];
    const total = parseFloat(sub.total_monthly);

    const payment = await mpFetch('/v1/payments', 'POST', {
      transaction_amount: total,
      description:        `ExPoint — ${sub.employee_count} funcionário(s) — renovação mensal`,
      payment_method_id:  'pix',
      payer:              { email: sub.email },
      external_reference: companyId,
      notification_url:   `${process.env.BACKEND_URL || 'http://localhost:55000'}/api/subscription/webhook`,
      date_of_expiration: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    });

    // Registra cobrança pendente
    await db.query(
      `INSERT INTO payments
         (subscription_id, company_id, mp_payment_id, mp_status, amount, payment_method, reference_month)
       VALUES ($1, $2, $3, 'pending', $4, 'pix', date_trunc('month', now())::date)`,
      [sub.id, companyId, String(payment.id), total]
    );

    res.json({
      pix: {
        qr_code:        payment.point_of_interaction?.transaction_data?.qr_code,
        qr_code_base64: payment.point_of_interaction?.transaction_data?.qr_code_base64,
      },
      total,
      mp_payment_id: payment.id,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao gerar PIX.' });
  }
};

/* ══════════════════════════════════════════════════════════════
   5. RETORNA PREÇO POR FUNCIONÁRIO (público — para a página de cadastro)
   GET /api/subscription/price
══════════════════════════════════════════════════════════════ */
const getPrice = (_req, res) => {
  res.json({ pricePerEmployee: PRICE_PER() });
};

module.exports = { register, webhook, getStatus, renewPix, getPrice };