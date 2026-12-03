import { NextResponse } from 'next/server';
import { API, setSession } from '@/lib/server-auth';
import { cabecalhosParaApi } from '@/lib/publico/proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// As duas tentativas de cold start podem superar o limite padrão da função.
export const maxDuration = 60;

export async function POST(req: Request) {
  const body = await req.text();
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const r = await fetch(`${API}/v1/auth/login`, {
      method: 'POST', headers: cabecalhosParaApi(req.headers, { 'content-type': 'application/json' }), body,
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    const data = r ? await r.json().catch(() => null) : null;
    if (r?.ok && data?.user && typeof data.access === 'string' && typeof data.refresh === 'string') {
      const res = NextResponse.json({ user: data.user });
      setSession(res, data.access, data.refresh);
      return res;
    }
    if (r && !r.ok && r.status < 500) {
      return NextResponse.json({ title: data?.title ?? 'Falha na autenticação' }, { status: r.status });
    }
    if (tentativa === 0) await new Promise(resolve => setTimeout(resolve, 1200));
  }
  return NextResponse.json({ title: 'Serviço de login temporariamente indisponível' }, { status: 503 });
}
