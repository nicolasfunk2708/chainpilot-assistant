import { NextRequest } from 'next/server';

/**
 * Basic auth guard for Kenny API routes.
 * Returns a 401 JSON response if the request is not authorized, otherwise null.
 */
export async function assertAuth(req: NextRequest): Promise<Response | null> {
  if (process.env.NODE_ENV !== 'production') return null;
  if (process.env.KENNY_AUTH_DISABLED === '1') return null;

  const token = process.env.KENNY_API_TOKEN?.trim();
  const header = req.headers.get('x-chainpilot-auth')?.trim();
  const hasCookieSession = (req.headers.get('cookie') || '').includes('cp_session=');

  if ((token && token.length > 0 && header && header === token) || hasCookieSession) {
    return null;
  }
  return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
}
