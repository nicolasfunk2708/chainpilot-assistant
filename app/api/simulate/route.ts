export const runtime = 'nodejs';

export async function GET() {
  return new Response('Legacy agent disabled. Use /api/kenny/simulate.', { status: 410 });
}

export async function POST() {
  return new Response('Legacy agent disabled. Use /api/kenny/simulate.', { status: 410 });
}
