import { Redis } from 'ioredis';
import { opcoesRedisFila } from './queue-connection';

/**
 * Remove do Redis jobs do BullMQ com payload gigante (> 1 MB). Um job assim
 * (ex.: mensagem com mídia em base64 de 19 MB) é recarregado a cada boot pelo
 * worker e derruba a instância de 512 MB por falta de memória, em loop.
 * Roda uma vez no boot, antes de os processadores subirem. Nunca lança.
 */
export async function purgarJobsGigantes(limiteBytes = 1_000_000): Promise<number> {
  if (!process.env.REDIS_URL) return 0;
  const redis = new Redis({ ...opcoesRedisFila(), maxRetriesPerRequest: 1, connectTimeout: 5000, enableOfflineQueue: false });
  redis.on('error', () => undefined);
  let removidos = 0;
  try {
    let cursor = '0';
    do {
      const [prox, chaves] = await redis.scan(cursor, 'MATCH', 'bull:*', 'COUNT', 500);
      cursor = prox;
      for (const chave of chaves) {
        if (/:(id|meta|events|stalled-check|marker|limiter|wait|active|paused|completed|failed|delayed|prioritized|repeat|de|dlq)$/.test(chave)) continue;
        if ((await redis.type(chave)) !== 'hash') continue;
        const dado = await redis.hstrlen(chave, 'data').catch(() => 0);
        if (dado > limiteBytes) {
          await redis.del(chave);
          removidos++;
          process.stdout.write(`[purgar-jobs] removido ${chave} (${dado} bytes)\n`);
        }
      }
    } while (cursor !== '0');
  } catch (e) {
    process.stderr.write(`[purgar-jobs] ignorado: ${e instanceof Error ? e.message : String(e)}\n`);
  } finally {
    redis.disconnect();
  }
  return removidos;
}
