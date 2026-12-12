/**
 * app/api/auth/[...nextauth]
 *
 * Auth.js catch-all handlers (sign-in, callback, session). Configuration lives in lib/auth.config.ts and lib/auth.ts.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { handlers } from "@/lib/auth";

export const { GET, POST } = handlers;
