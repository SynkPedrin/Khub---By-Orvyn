import type { Response } from 'express';

/**
 * Responde um arquivo em memória respeitando `Range: bytes=a-b` (206 +
 * Content-Range). O `<audio>` do Safari (iPhone) pede o arquivo em pedaços
 * e não toca se o servidor ignorar o Range.
 */
export function respostaComIntervalo(res: Response, a: { mime: string; nome: string; dados: Buffer }, range?: string) {
  const total = a.dados.length;
  res.setHeader('content-type', a.mime);
  res.setHeader('accept-ranges', 'bytes');
  res.setHeader('cache-control', 'private, max-age=3600');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (!m || (!m[1] && !m[2])) {
    res.setHeader('content-length', String(total));
    res.status(200).end(a.dados);
    return;
  }
  // "bytes=-500" = os últimos 500 bytes.
  let inicio = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2]));
  let fim = m[1] && m[2] ? Number(m[2]) : total - 1;
  fim = Math.min(fim, total - 1);
  if (!Number.isFinite(inicio) || inicio > fim || inicio >= total) {
    res.setHeader('content-range', `bytes */${total}`);
    res.status(416).end();
    return;
  }
  inicio = Math.max(0, inicio);
  res.setHeader('content-range', `bytes ${inicio}-${fim}/${total}`);
  res.setHeader('content-length', String(fim - inicio + 1));
  res.status(206).end(a.dados.subarray(inicio, fim + 1));
}
