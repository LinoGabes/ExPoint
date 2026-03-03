const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth');
const { clockIn, getEmployeeHistory, getAllRecords, getTodayStatus } = require('../controllers/recordsController');
const { getComprovante, getComprovantes48h } = require('../controllers/pdfController');

/* ── Rotas existentes ── */
router.post('/clock-in',  auth(['employee']), clockIn);
router.get('/today',      auth(['employee']), getTodayStatus);
router.get('/history',    auth(['employee']), getEmployeeHistory);
router.get('/all',        auth(['company']),  getAllRecords);

/* ── Comprovantes PDF (Portaria MTP 671/2021) ──
   ATENÇÃO: /comprovantes/48h deve vir ANTES de /:id/comprovante
   para o Express não interpretar "comprovantes" como um :id */
router.get('/comprovantes/48h',    auth(['employee']),            getComprovantes48h);
router.get('/:id/comprovante',     auth(['employee', 'company']), getComprovante);

module.exports = router;