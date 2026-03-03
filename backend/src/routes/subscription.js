const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth');
const {
  register, webhook, getStatus, renewPix, getPrice
} = require('../controllers/subscriptionController');

// Público
router.get('/price',    getPrice);
router.post('/register', register);
router.post('/webhook',  webhook);   // chamado pelo Mercado Pago

// Autenticado (empresa logada)
router.get('/status',    auth(['company']), getStatus);
router.post('/renew-pix', auth(['company']), renewPix);

module.exports = router;