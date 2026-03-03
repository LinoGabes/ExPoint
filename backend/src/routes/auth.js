const express = require('express');
const router = express.Router();
const { employeeLogin, companyLogin } = require('../controllers/authController');

router.post('/employee/login', employeeLogin);
router.post('/company/login', companyLogin);

module.exports = router;