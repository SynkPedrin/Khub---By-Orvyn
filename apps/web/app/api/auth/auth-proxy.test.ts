// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as login } from './login/route';
import { POST as refresh } from './refresh/route';

const segredo = 's'.repeat(32);
const anterior = process.env.KHUB_PROXY_SECRET;
afterEach(() => {
  vi.unstubAllGlobals();
  if (anterior === undefined) delete process.env.KHUB_PROXY_SECRET;
  else process.env.KHUB_PROXY_SECRET = anterior;
});

describe('proxy de autenticação — IP real e limite temporário', () => {
  it('login envia IP assinado e User-Agent à API', async () => {
    process.env.KHUB_PROXY_SECRET = segredo;
    const chamada = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({ user: {}, access: 'a', refresh: 'r' }));
    vi.stubGlobal('fetch', chamada);
    const req = new NextRequest('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '200.1.2.3', 'user-agent': 'teste-safari' },
      body: JSON.stringify({ email: 'teste@example.invalid', password: 'senha' }),
    });
    const r = await login(req);
    expect(r.status).toBe(200);
    expect((chamada.mock.calls[0][1] as RequestInit).headers).toMatchObject({
      'x-khub-client-ip': '200.1.2.3', 'x-khub-proxy-secret': segredo, 'user-agent': 'teste-safari',
    });
  });

  it('429 no refresh preserva a sessão e devolve Retry-After', async () => {
    process.env.KHUB_PROXY_SECRET = segredo;
    const chamada = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ title: 'Muitas requisições' }), { status: 429, headers: { 'retry-after': '60' } }));
    vi.stubGlobal('fetch', chamada);
    const req = new NextRequest('http://localhost/api/auth/refresh', {
      method: 'POST', headers: { cookie: 'khub_refresh=refresh-falso', 'x-forwarded-for': '200.1.2.3' },
    });
    const r = await refresh(req);
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('60');
    expect(r.headers.get('set-cookie')).toBeNull();
    expect((chamada.mock.calls[0][1] as RequestInit).headers).toMatchObject({ 'x-khub-client-ip': '200.1.2.3', 'x-khub-proxy-secret': segredo });
  });
});
