const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth');
const { getEspelho } = require('../controllers/espelhoController');

// Empresa gera o espelho de qualquer funcionário
// Funcionário pode gerar o próprio (implementado via query param)
router.get('/', auth(['company']), getEspelho);

module.exports = router;