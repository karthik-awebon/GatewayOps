import { Router } from 'express';
import { MetricsController } from '../controllers/metrics.controller';
import { createAdminRouter } from './adminRouter';

const router = Router();
const adminRouter = createAdminRouter();
const controller = new MetricsController();

router.get('/summary', (req, res, next) => controller.getSummary(req, res, next));
router.get('/requests-over-time', (req, res, next) => controller.getRequestsOverTime(req, res, next));
router.get('/error-trends', (req, res, next) => controller.getErrorTrends(req, res, next));
router.get('/service-distribution', (req, res, next) => controller.getServiceDistribution(req, res, next));

// Problem 8: the role check was registered after the handler, so it never ran.
adminRouter.get('/detailed', (req, res, next) => controller.getDetailedMetrics(req, res, next));
router.use('/admin', adminRouter);

export default router;
