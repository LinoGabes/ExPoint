const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth');
const {
  uploadCertificate,
  getCertificateStatus,
  deleteCertificate,
  testSignature,
  getAuditLog,
} = require('../controllers/signatureController');

router.post  ('/certificate', auth(['company']), uploadCertificate);
router.get   ('/certificate', auth(['company']), getCertificateStatus);
router.delete('/certificate', auth(['company']), deleteCertificate);
router.post  ('/test',        auth(['company']), testSignature);
router.get   ('/audit',       auth(['company']), getAuditLog);

module.exports = router;