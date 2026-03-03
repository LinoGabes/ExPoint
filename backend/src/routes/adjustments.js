const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const { requestAdjustment, getMyAdjustments, getPendingAdjustments, reviewAdjustment } = require('../controllers/adjustmentsController');

router.post('/', auth(['employee']), requestAdjustment);
router.get('/mine', auth(['employee']), getMyAdjustments);
router.get('/pending', auth(['company']), getPendingAdjustments);
router.patch('/:id/review', auth(['company']), reviewAdjustment);

module.exports = router;