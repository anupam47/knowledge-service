import { Router } from 'express';

export function createHealthRouter(service: string): Router {
  const router = Router();

  router.get('/health', (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.status(200).json({
      success: true,
      service,
      status: 'healthy',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
