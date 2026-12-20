import type { AuthContext } from '../../integrations/auth/auth.contract.js';

declare module 'express-serve-static-core' {
  interface Request {
    authContext?: AuthContext;
  }
}
