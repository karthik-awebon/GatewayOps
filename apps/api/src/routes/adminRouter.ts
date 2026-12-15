import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { roleGuard } from '../middleware/roleGuard';

// Problem 8: guards run before any route added here, so admin routes are protected by default.
export function createAdminRouter(): Router {
  const router = Router();
  router.use(authMiddleware, roleGuard('admin'));
  return router;
}
