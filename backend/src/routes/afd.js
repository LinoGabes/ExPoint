const express        = require('express');
const router         = express.Router();
const auth           = require('../middleware/auth');
const { getAFD }     = require('../controllers/afdController');

// GET /api/afd?startDate=&endDate=
//   → retorna o arquivo AFD (.txt)
//   → com ?assinado=true&pfxPassword=SENHA  → retorna txt + header X-Signature-P7S-Base64
//   → com ?p7s=true&pfxPassword=SENHA       → retorna apenas o .p7s (CAdES detached)
router.get('/',    auth(['company']), getAFD);
router.get('/p7s', auth(['company']), (req, res, next) => {
  req.query.p7s = 'true';
  next();
}, getAFD);

module.exports = router;