#!/usr/bin/env node
/* ─────────────────────────────────────────────────────────────
   backup.js — Backup automático do banco de dados
   Portaria MTP nº 671/2021 — ARP com redundância

   Uso:
     node backup.js                → executa backup agora
     node backup.js --schedule     → agenda backup diário às 02:00

   O backup é salvo em /backups/ com nome:
     expoint_YYYY-MM-DD_HH-MM.sql.gz

   Para agendar via cron (recomendado em produção):
     0 2 * * * node /caminho/para/backup.js >> /var/log/ponto-backup.log 2>&1
   ───────────────────────────────────────────────────────────── */

require('dotenv').config();

const { exec } = require('child_process');
const fs       = require('fs');
const path     = require('path');
const zlib     = require('zlib');

/* ── DETECTA CAMINHO DO pg_dump NO WINDOWS ──────────────────── */
function findPgDump() {
  // Se já estiver no PATH, usa direto
  if (process.env.PG_DUMP_PATH) return process.env.PG_DUMP_PATH;

  // Caminhos comuns de instalação do PostgreSQL no Windows
  const candidates = [
    'C:\\Program Files\\PostgreSQL\\18\\bin\\pg_dump.exe',
    'C:\\Program Files (x86)\\PostgreSQL\\18\\bin\\pg_dump.exe',
    'pg_dump', // fallback PATH
  ];

  for (const c of candidates) {
    if (c === 'pg_dump') return c; // tenta PATH primeiro
    try { if (fs.existsSync(c)) return `"${c}"`; } catch {}
  }

  return 'pg_dump'; // fallback
}

/* ── CONFIG ─────────────────────────────────────────────────── */
const DB_HOST     = process.env.DB_HOST     || 'localhost';
const DB_PORT     = process.env.DB_PORT     || '5432';
const DB_NAME     = process.env.DB_NAME     || 'bateponto';
const DB_USER     = process.env.DB_USER     || 'postgres';
const DB_PASSWORD = process.env.DB_PASSWORD || '';

const BACKUP_DIR      = path.join(__dirname, '..', '..', 'backups');
const RETENTION_DAYS  = 90; // Portaria exige mínimo legal — mantenha ao menos 5 anos em produção

/* ── HELPERS ────────────────────────────────────────────────── */
function log(msg) {
  const ts = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  console.log(`[${ts}] ${msg}`);
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function getTimestamp() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}` +
         `_${pad(now.getHours())}-${pad(now.getMinutes())}`;
}

/* ── BACKUP ─────────────────────────────────────────────────── */
async function runBackup() {
  log('🗄️  Iniciando backup ARP...');

  // Garante que o diretório existe
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    log(`📁 Diretório criado: ${BACKUP_DIR}`);
  }

  const timestamp  = getTimestamp();
  const sqlFile    = path.join(BACKUP_DIR, `expoint_${timestamp}.sql`);
  const gzFile     = sqlFile + '.gz';

  // Monta comando pg_dump
  const pgDump = findPgDump();
  const env = { ...process.env, PGPASSWORD: DB_PASSWORD };
  const cmd = [
    pgDump,
    `-h ${DB_HOST}`,
    `-p ${DB_PORT}`,
    `-U ${DB_USER}`,
    `--no-password`,
    `--format=plain`,
    `--no-owner`,
    `--no-privileges`,
    `--verbose`,
    DB_NAME,
  ].join(' ');

  return new Promise((resolve, reject) => {
    const proc = exec(cmd, { env }, (err, stdout, stderr) => {
      if (err) {
        log(`❌ Erro no pg_dump: ${err.message}`);
        reject(err);
        return;
      }

      // Comprime o arquivo SQL
      const input  = fs.createReadStream(sqlFile);
      const output = fs.createWriteStream(gzFile);
      const gzip   = zlib.createGzip({ level: 9 });

      input.pipe(gzip).pipe(output);

      output.on('finish', () => {
        const stats    = fs.statSync(gzFile);
        const sizeMB   = (stats.size / 1024 / 1024).toFixed(2);

        // Remove o .sql não comprimido
        fs.unlinkSync(sqlFile);

        log(`✅ Backup concluído: ${path.basename(gzFile)} (${sizeMB} MB)`);
        cleanOldBackups();
        resolve(gzFile);
      });

      output.on('error', reject);
    });

    // Redireciona stdout do pg_dump para o arquivo SQL
    proc.stdout.pipe(fs.createWriteStream(sqlFile));
  });
}

/* ── LIMPEZA DE BACKUPS ANTIGOS ─────────────────────────────── */
function cleanOldBackups() {
  const now      = Date.now();
  const maxAge   = RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const files    = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.sql.gz'));
  let   removed  = 0;

  files.forEach(file => {
    const filePath = path.join(BACKUP_DIR, file);
    const stat     = fs.statSync(filePath);
    if (now - stat.mtimeMs > maxAge) {
      fs.unlinkSync(filePath);
      removed++;
      log(`🗑️  Backup expirado removido: ${file}`);
    }
  });

  if (removed === 0) log(`♻️  Nenhum backup expirado (retenção: ${RETENTION_DAYS} dias)`);

  // Lista backups disponíveis
  const remaining = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.sql.gz'));
  log(`📦 Backups disponíveis: ${remaining.length}`);
}

/* ── AGENDAMENTO INTERNO (opcional) ────────────────────────── */
function schedule() {
  log('⏰ Agendamento ativo — backup diário às 02:00 (Brasília)');

  function scheduleNext() {
    const now    = new Date();
    const next   = new Date();
    next.setHours(2, 0, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    const delay  = next - now;
    const horas  = Math.floor(delay / 3600000);
    const minutos = Math.floor((delay % 3600000) / 60000);
    log(`⏳ Próximo backup em ${horas}h ${minutos}min`);
    setTimeout(async () => {
      await runBackup().catch(e => log(`❌ Falha no backup agendado: ${e.message}`));
      scheduleNext();
    }, delay);
  }

  scheduleNext();
}

/* ── ENTRADA ────────────────────────────────────────────────── */
const args = process.argv.slice(2);

if (args.includes('--schedule')) {
  schedule();
} else {
  runBackup()
    .then(() => process.exit(0))
    .catch(err => {
      log(`❌ Backup falhou: ${err.message}`);
      process.exit(1);
    });
}