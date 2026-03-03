require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./routes/auth');
const employeeRoutes = require('./routes/employee');
const companyRoutes = require('./routes/company');
const recordRoutes = require('./routes/records');
const adjustmentRoutes = require('./routes/adjustments');
const arpRoutes         = require('./routes/arp');
const espelhoRoutes     = require('./routes/espelho');
const afdRoutes         = require('./routes/afd');
const aejRoutes         = require('./routes/aej');
const signatureRoutes   = require('./routes/signature');
const subscriptionRoutes = require('./routes/subscription');

const app = express();
const PORT = Number(process.env.PORT) || 55000;

/* ===== Middlewares ===== */
app.use(helmet());

const allowedOrigins = [
  'http://127.0.0.1:5500',
  'http://localhost:5173',
  process.env.FRONTEND_URL,
].filter(Boolean);

app.use(cors({
  origin: function(origin, callback){
    if(!origin) return callback(null, true); // requests sem origin (Postman, etc.)
    if(allowedOrigins.indexOf(origin) === -1){
      return callback(new Error('CORS origin not allowed'), false);
    }
    return callback(null, true);
  },
  credentials: true
}));

app.use(express.json());
app.use(morgan('dev'));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
});
app.use(limiter);

/* ===== Rotas ===== */
app.use('/api/auth', authRoutes);
app.use('/api/employee', employeeRoutes);
app.use('/api/company', companyRoutes);
app.use('/api/records', recordRoutes);
app.use('/api/adjustments', adjustmentRoutes);
app.use('/api/arp',         arpRoutes);
app.use('/api/espelho',     espelhoRoutes);
app.use('/api/afd',         afdRoutes);
app.use('/api/aej',         aejRoutes);
app.use('/api/signature',   signatureRoutes);
app.use('/api/subscription', subscriptionRoutes);

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

/* ===== Error handler ===== */
app.use((err, req, res, next) => {
  console.error('🔥 ERRO REAL:', err);
  res.status(500).json({ error: 'Erro interno do servidor' });
});

/* ===== START SERVER ===== */
const server = app.listen(PORT, () => {
  console.log(`🚀 API rodando na porta ${PORT}`);
});

server.on('error', (err) => {
  console.error('🔥 ERRO AO SUBIR SERVIDOR:', err.message);
  process.exit(1);
});