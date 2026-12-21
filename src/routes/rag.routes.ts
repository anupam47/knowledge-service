import { Router } from 'express';
import { z } from 'zod';

import type { RagService } from '../modules/knowledge/rag/rag.service.js';

import { requireAuthContext } from '../shared/authorization/auth-context.js';

import { AppError } from '../shared/errors/app-error.js';

import {
  createAuthenticateMiddleware,
  type AuthValidator,
} from '../shared/middlewares/authenticate.middleware.js';

const requestOptionsSchema = z
  .object({
    includeCommerce: z.boolean().default(false),
  })
  .passthrough();

export function createRagRouter(
  authValidator: AuthValidator,
  ragService?: Pick<RagService, 'answer'>,
): Router {
  const router = Router();

  router.post(
    '/search',
    createAuthenticateMiddleware(authValidator),
    (request, response, next): void => {
      const authContext = requireAuthContext(request);

      if (!ragService) {
        next(new AppError('RAG_DISABLED', 503, 'Catalogue question answering is not enabled'));

        return;
      }

      const body: unknown = request.body;

      const parsed = requestOptionsSchema.safeParse(body);

      if (!parsed.success) {
        next(new AppError('INVALID_RETRIEVAL_QUERY', 400, 'Invalid catalogue search request'));

        return;
      }

      const { includeCommerce, ...input } = parsed.data;

      void ragService
        .answer({ authContext }, input, includeCommerce)
        .then((result) => {
          response.setHeader('Cache-Control', 'no-store');

          response.status(200).json({
            success: true,
            data: result,
          });
        })
        .catch((error: unknown) => {
          next(error);
        });
    },
  );

  return router;
}
