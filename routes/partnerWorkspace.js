const express = require('express');
const router = express.Router();
const partnerWorkspaceController = require('../controllers/partnerWorkspaceController');
const { adUpload, sokoImageUpload, chunkUpload } = require('../utils/adUpload');
const { rateLimit } = require('../middleware/security');

const authRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 30 });

router.post('/login', authRateLimit, partnerWorkspaceController.login);
router.post('/register-or-apply', authRateLimit, partnerWorkspaceController.registerOrApply);
router.get('/state', partnerWorkspaceController.getState);
router.get('/analytics', partnerWorkspaceController.getAnalytics);

router.get('/uploads/status', partnerWorkspaceController.getChunkUploadStatus);
router.post('/uploads/chunk', chunkUpload.single('chunk'), partnerWorkspaceController.uploadMediaChunk);
router.post('/uploads/complete', partnerWorkspaceController.completeMediaUpload);

router.post('/ads', adUpload.single('media'), partnerWorkspaceController.createAd);
router.post('/ads/:id', adUpload.single('media'), partnerWorkspaceController.updateAd);
router.put('/ads/:id', adUpload.single('media'), partnerWorkspaceController.updateAd);
router.delete('/ads/:id', partnerWorkspaceController.deleteAd);
router.post('/ads/:id/pay', partnerWorkspaceController.payForAd);
router.get('/payments/:orderReference/status', partnerWorkspaceController.checkPaymentStatus);

router.post('/products', sokoImageUpload.single('image'), partnerWorkspaceController.createProduct);
router.post('/products/:id', sokoImageUpload.single('image'), partnerWorkspaceController.updateProduct);
router.put('/products/:id', sokoImageUpload.single('image'), partnerWorkspaceController.updateProduct);
router.delete('/products/:id', partnerWorkspaceController.deleteProduct);

router.use((err, _req, res, next) => {
  if (!err) return next();
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ success: false, message: 'Uploaded file is too large.' });
  }
  const status = err.statusCode || 400;
  return res.status(status).json({ success: false, message: err.message || 'Upload failed.' });
});

module.exports = router;
