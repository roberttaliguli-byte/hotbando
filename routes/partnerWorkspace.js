const express = require('express');
const router = express.Router();
const partnerWorkspaceController = require('../controllers/partnerWorkspaceController');
const { adUpload, sokoImageUpload } = require('../utils/adUpload');
const { rateLimit } = require('../middleware/security');

const authRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 30 });

router.post('/login', authRateLimit, partnerWorkspaceController.login);
router.post('/register-or-apply', authRateLimit, partnerWorkspaceController.registerOrApply);
router.get('/state', partnerWorkspaceController.getState);
router.get('/analytics', partnerWorkspaceController.getAnalytics);

router.post('/ads', adUpload.single('media'), partnerWorkspaceController.createAd);
router.put('/ads/:id', adUpload.single('media'), partnerWorkspaceController.updateAd);
router.delete('/ads/:id', partnerWorkspaceController.deleteAd);
router.post('/ads/:id/pay', partnerWorkspaceController.payForAd);
router.get('/payments/:orderReference/status', partnerWorkspaceController.checkPaymentStatus);

router.post('/products', sokoImageUpload.single('image'), partnerWorkspaceController.createProduct);
router.put('/products/:id', sokoImageUpload.single('image'), partnerWorkspaceController.updateProduct);
router.delete('/products/:id', partnerWorkspaceController.deleteProduct);

module.exports = router;
