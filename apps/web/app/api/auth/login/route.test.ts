// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const request = () => new Request('https://example.invalid/api/auth/login', { method: 'POST', body: '{}' });
afterEach(() => vi.unstubAllGlobals());

it('abre a sessão após uma resposta HTML temporária da hospedagem', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response('<html>Unavailable</html>', { status: 503 }))
    .mockResolvedValueOnce(Response.json({ user: { nome: 'Teste' }, access: 'teste', refresh: 'teste' }));
  vi.stubGlobal('fetch', fetch);
  const res = await POST(request());
  expect(res.status).toBe(200);
  expect(res.cookies.get('khub_access')?.value).toBe('teste');
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('preserva uma recusa de credenciais sem repetir a tentativa', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ title: 'credenciais inválidas' }, { status: 401 }));
  vi.stubGlobal('fetch', fetch);
  expect((await POST(request())).status).toBe(401);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('responde 503 sem criar sessão quando a hospedagem continua indisponível', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Offline</html>', { status: 502 })));
  const res = await POST(request());
  expect(res.status).toBe(503);
  expect(res.cookies.get('khub_access')).toBeUndefined();
});
