import type { ExecutionContext } from '@nestjs/common';
import { RateLimitGuard } from './rate-limit.guard';

describe('RateLimitGuard — IP do visitante atrás do proxy KHUB', () => {
  const anterior = process.env.KHUB_PROXY_SECRET;
  afterEach(() => {
    if (anterior === undefined) delete process.env.KHUB_PROXY_SECRET;
    else process.env.KHUB_PROXY_SECRET = anterior;
  });

  function ambiente(headers: Record<string, string>) {
    const redis = { incrWithTtl: jest.fn().mockResolvedValue(1) };
    const guard = new RateLimitGuard({ getAllAndOverride: () => false } as never, redis as never);
    const req = { ip: '10.0.0.1', socket: { remoteAddress: '10.0.0.1' }, headers };
    const ctx = {
      getType: () => 'http',
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({ setHeader: jest.fn() }) }),
    } as unknown as ExecutionContext;
    return { guard, redis, ctx };
  }

  it('usa o IP assinado pelo proxy em vez de compartilhar o IP do servidor web', async () => {
    const segredo = 's'.repeat(32);
    process.env.KHUB_PROXY_SECRET = segredo;
    const { guard, redis, ctx } = ambiente({ 'x-khub-proxy-secret': segredo, 'x-khub-client-ip': '200.1.2.3' });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(redis.incrWithTtl).toHaveBeenCalledWith(expect.stringMatching(/^rl:ip:200\.1\.2\.3:\d+$/), expect.any(Number));
  });

  it('sem assinatura válida, mantém o IP do socket e não confia no cabeçalho forjado', async () => {
    process.env.KHUB_PROXY_SECRET = 's'.repeat(32);
    const { guard, redis, ctx } = ambiente({ 'x-khub-proxy-secret': 'errado', 'x-khub-client-ip': '200.1.2.3' });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(redis.incrWithTtl).toHaveBeenCalledWith(expect.stringMatching(/^rl:ip:10\.0\.0\.1:\d+$/), expect.any(Number));
  });
});
