import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS, API } from '@/lib/server-auth';

/**
 * Áudio/foto/documento de uma mensagem do Inbox, com a sessão do cookie.
 * O proxy genérico (/api/v1) lê a resposta como texto e quebraria o binário.
 * Repassa `Range` e devolve 206: o <audio> do Safari (iPhone) depende disso.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REPASSAR = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition'];

export async function GET(req: NextRequest, { params }: { params: { conversa: string; mensagem: string } }) {
  if (!UUID.test(params.conversa) || !UUID.test(params.mensagem)) return NextResponse.json({ title: 'não encontrado' }, { status: 404 });
  const at = req.cookies.get(ACCESS)?.value;
  if (!at) return NextResponse.json({ title: 'não autenticado' }, { status: 401 });
  const range = req.headers.get('range');
  try {
    const r = await fetch(`${API}/v1/crm/conversations/${params.conversa}/mensagens/${params.mensagem}/arquivo`, {
      headers: { authorization: `Bearer ${at}`, ...(range ? { range } : {}) },
      cache: 'no-store',
      signal: AbortSignal.timeout(25_000),
    });
    if (!r.ok && r.status !== 206) return new NextResponse(await r.text(), { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? 'application/json' } });
    const headers: Record<string, string> = { 'content-security-policy': "sandbox; default-src 'none'", 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };
    for (const h of REPASSAR) {
      const v = r.headers.get(h);
      if (v) headers[h] = v;
    }
    return new NextResponse(r.body, { status: r.status, headers });
  } catch {
    return NextResponse.json({ title: 'API indisponível' }, { status: 502 });
  }
}
