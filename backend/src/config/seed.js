require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('./database');

async function seed() {
  console.log('🌱 Criando dados de teste...\n');
  try {
    const hash = await bcrypt.hash('123456', 12);

    const co = await db.query(
      `INSERT INTO companies (name, cnpj, email, password_hash)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (email) DO UPDATE SET password_hash=$4
       RETURNING id, name`,
      ['Empresa Teste Ltda','12.345.678/0001-99','empresa@teste.com', hash]
    );
    console.log('✅ Empresa:      empresa@teste.com  / senha: 123456');

    const emp = await db.query(
      `INSERT INTO employees (company_id,name,cpf,matricula,email,department,position,password_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (cpf) DO UPDATE SET password_hash=$8
       RETURNING id`,
      [co.rows[0].id,'João da Silva','12345678900','001','joao@teste.com','Operações','Analista',hash]
    );
    console.log('✅ Funcionário:  CPF 12345678900   / senha: 123456  (ou matrícula 001)');
    console.log('\n🚀 Pronto! Abra index.html no navegador.');
    process.exit(0);
  } catch(e) {
    console.error('❌', e.message);
    process.exit(1);
  }
}
seed();

