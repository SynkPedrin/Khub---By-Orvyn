import { respostaComIntervalo } from './resposta-intervalo';

function resFalsa() {
  const r = { headers: {} as Record<string, string>, codigo: 0, corpo: undefined as Buffer | undefined,
    setHeader(k: string, v: string) { this.headers[k] = v; },
    status(c: number) { this.codigo = c; return this; },
    end(b?: Buffer) { this.corpo = b; } };
  return r;
}
const A = { mime: 'audio/ogg', nome: 'áudio.ogg', dados: Buffer.from('0123456789') };

describe('respostaComIntervalo (Range para o <audio> do Safari)', () => {
  it('sem Range: 200 com o arquivo inteiro e accept-ranges', () => {
    const r = resFalsa();
    respostaComIntervalo(r as never, A);
    expect(r.codigo).toBe(200);
    expect(r.headers['accept-ranges']).toBe('bytes');
    expect(r.corpo?.toString()).toBe('0123456789');
  });
  it('bytes=0-1 (sondagem do Safari): 206 com 2 bytes', () => {
    const r = resFalsa();
    respostaComIntervalo(r as never, A, 'bytes=0-1');
    expect(r.codigo).toBe(206);
    expect(r.headers['content-range']).toBe('bytes 0-1/10');
    expect(r.corpo?.toString()).toBe('01');
  });
  it('aberto no fim e sufixo', () => {
    const a = resFalsa();
    respostaComIntervalo(a as never, A, 'bytes=7-');
    expect(a.corpo?.toString()).toBe('789');
    const b = resFalsa();
    respostaComIntervalo(b as never, A, 'bytes=-3');
    expect(b.headers['content-range']).toBe('bytes 7-9/10');
  });
  it('fora do arquivo: 416', () => {
    const r = resFalsa();
    respostaComIntervalo(r as never, A, 'bytes=50-60');
    expect(r.codigo).toBe(416);
  });
});
