/* ─────────────────────────────────────────────────────────────
   migrate.js — Executa todas as migrations em ordem
   Uso: node src/config/migrate.js
   ───────────────────────────────────────────────────────────── */
require('dotenv').config();
const fs   = require('fs');
const path = require('path');
const db   = require('./database');

async function migrate() {
  const migrationsDir = path.join(__dirname, '../../migrations');

  // Lê todos os .sql em ordem alfabética (001_, 002_, ...)
  const files = fs.readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();

  console.log(`\n📦 Encontradas ${files.length} migration(s):\n`);
  files.forEach(f => console.log(`  · ${f}`));
  console.log('');

  for (const file of files) {
    const filePath = path.join(migrationsDir, file);
    const sql      = fs.readFileSync(filePath, 'utf8');

    // Pula arquivos vazios
    if (!sql.trim()) {
      console.log(`⏭  ${file} — vazio, pulando`);
      continue;
    }

    try {
      await db.query(sql);
      console.log(`✅ ${file}`);
    } catch (e) {
      console.error(`❌ ${file} — ERRO:`);
      console.error(`   ${e.message}`);
      console.error('\n⚠️  Migration interrompida. Corrija o erro e execute novamente.');
      process.exit(1);
    }
  }

  console.log('\n🎉 Todas as migrations executadas com sucesso!\n');
  process.exit(0);
}

migrate();