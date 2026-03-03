require('dotenv').config();
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const db = new Pool({
  host:     process.env.DB_HOST,
  port:     process.env.DB_PORT,
  user:     process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

async function fix() {
  console.log('🔧 Iniciando correção...\n');

  // Lista empresas existentes
  const companies = await db.query('SELECT id, name, email FROM companies');
  console.log('Empresas no banco:', companies.rows);

  // 1. Garante que a coluna active existe na tabela companies
  await db.query(`
    ALTER TABLE companies
      ADD COLUMN IF NOT EXISTS email         VARCHAR(150),
      ADD COLUMN IF NOT EXISTS password_hash TEXT,
      ADD COLUMN IF NOT EXISTS logo_url      TEXT,
      ADD COLUMN IF NOT EXISTS active        BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS employee_limit INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS owner_name    VARCHAR(150)
  `);
  console.log('✅ Colunas da tabela companies garantidas');

  // 2. Ativa a empresa (active = true)
  await db.query(`UPDATE companies SET active = true`);
  console.log('✅ Todas as empresas marcadas como active = true');

  // 3. Insere assinatura ativa para todas as empresas que não têm
  await db.query(`
    INSERT INTO subscriptions (company_id, employee_count, price_per_employee, status, payment_method)
    SELECT c.id, 10, 0.00, 'active', 'manual'
    FROM companies c
    LEFT JOIN subscriptions s ON s.company_id = c.id
    WHERE s.id IS NULL
    ON CONFLICT (company_id) DO UPDATE SET status = 'active'
  `);
  console.log('✅ Assinatura ativa inserida para todas as empresas');

  // 4. (Opcional) Reseta a senha — descomenta e coloca o email/senha
  // const email    = 'empresa@teste.com';
  // const novaSenha = 'minhasenha123';
  // const hash = await bcrypt.hash(novaSenha, 12);
  // await db.query('UPDATE companies SET password_hash = $1 WHERE email = $2', [hash, email]);
  // console.log('✅ Senha redefinida');

  console.log('\n🎉 Pronto! Tente fazer login agora.');
  await db.end();
}

fix().catch(err => {
  console.error('❌ Erro:', err.message);
  process.exit(1);
});