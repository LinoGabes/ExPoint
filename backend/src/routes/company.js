const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const { getEmployees, createEmployee, getDashboard, getReport, updateEmployee } = require('../controllers/companyController');

router.get('/dashboard', auth(['company']), getDashboard);
router.get('/employees', auth(['company']), getEmployees);
router.post('/employees', auth(['company']), createEmployee);
router.patch('/employees/:id', auth(['company']), updateEmployee);
router.get('/report', auth(['company']), getReport);

module.exports = router;