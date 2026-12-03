import { NextResponse, type NextRequest } from 'next/server';
import { API, REFRESH, clearSession, setSession } from '@/lib/server-auth';
import { cabecalhosParaApi } from '@/lib/publico/proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// A API (Render gratuito) hiberna e leva ~40 s para acordar. Sem isto a rota
// morria no limite padrão da Vercel e a secretária era deslogada ("erro de
// sessão") toda vez que o app ficava parado alguns minutos.
export const maxDuration = 60;

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Chama a API insistindo em falha de rede/5xx (cold start). 401 é definitivo: sessão acabou. */
async function tentarRefresh(rt: string, origem: Headers): Promise<Response | null> {
  for (const espera of [0, 3_000, 8_000]) {
    if (espera) await dormir(espera);
    const r = await fetch(`${API}/v1/auth/refresh`, { method: 'POST', headers: cabecalhosParaApi(origem, { 'content-type': 'application/json' }), body: JSON.stringify({ refresh: rt }), cache: 'no-store' }).catch(() => null);
    if (r && r.status < 500) return r;
  }
  return null;
}

export async function POST(req: NextRequest) {
  const rt = req.cookies.get(REFRESH)?.value;
  if (!rt) return NextResponse.json({ title: 'sem sessão' }, { status: 401 });
  const r = await tentarRefresh(rt, req.headers);
  if (!r) return NextResponse.json({ title: 'API indisponível, tente de novo' }, { status: 502 });
  const data = await r.json();
  if (!r.ok) {
    // Limite temporário não prova sessão inválida: preservar o refresh evita
    // logout em massa quando o IP compartilhado do proxy atingia o limiter.
    if (r.status === 429) {
      const res = NextResponse.json({ title: 'Muitas requisições. Tente novamente em instantes.' }, { status: 429 });
      const retryAfter = r.headers.get('retry-after');
      if (retryAfter) res.headers.set('retry-after', retryAfter);
      return res;
    }
    const res = NextResponse.json({ title: 'sessão expirada' }, { status: 401 });
    clearSession(res);
    return res;
  }
  const res = NextResponse.json({ ok: true });
  setSession(res, data.access, data.refresh);
  return res;
}
