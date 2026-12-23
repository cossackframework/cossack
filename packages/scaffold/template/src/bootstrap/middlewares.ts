// Middlewares for every request. Add your own from src/middlewares.

import type { MiddlewareHandler } from 'hono';
import { dbMiddleware } from '../middlewares/db';
import { auth } from '../auth';
import { authGuard } from '../middlewares/auth';

const middlewares: MiddlewareHandler[] = [
  // Keep this order: database, session, sign-in, then guards.
  dbMiddleware,
  auth.middleware,
  authGuard,
];

export default middlewares;
