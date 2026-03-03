const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth');
const { checkIntegridade, getAuditLog, getArpStatus } = require('../controllers/arpController');

// Todas as rotas ARP exigem autenticação de empresa
router.get('/status',      auth(['company']), getArpStatus);
router.get('/integridade', auth(['company']), checkIntegridade);
router.get('/audit-log',   auth(['company']), getAuditLog);

module.exports = router;