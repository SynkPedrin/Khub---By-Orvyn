import { describe, expect, it } from 'vitest';
import { formatarTempo, oggPrecisaDecodificar, wavBytes, wavDePcm } from './audio';

describe('player de áudio', () => {
  it('formata o tempo', () => {
    expect(formatarTempo(0)).toBe('0:00');
    expect(formatarTempo(75.9)).toBe('1:15');
    expect(formatarTempo(Number.NaN)).toBe('0:00');
  });
  it('só decodifica OGG quando o navegador não toca', () => {
    const safariAntigo = { canPlayType: () => '' };
    const chrome = { canPlayType: (t: string) => (t.includes('ogg') ? 'probably' : '') };
    expect(oggPrecisaDecodificar('audio/ogg; codecs=opus', safariAntigo)).toBe(true);
    expect(oggPrecisaDecodificar('audio/ogg; codecs=opus', chrome)).toBe(false);
    expect(oggPrecisaDecodificar('audio/mpeg', safariAntigo)).toBe(false);
    expect(oggPrecisaDecodificar(undefined, safariAntigo)).toBe(false);
  });
  it('gera WAV 16-bit com cabeçalho certo', () => {
    expect(wavDePcm([new Float32Array([0])], 8000).type).toBe('audio/wav');
    const v = new DataView(wavBytes([new Float32Array([0, 1, -1])], 48000));
    expect(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3))).toBe('RIFF');
    expect(v.getUint32(24, true)).toBe(48000);
    expect(v.getUint32(40, true)).toBe(6);
    expect(v.getInt16(46, true)).toBe(32767);
    expect(v.getInt16(48, true)).toBe(-32768);
  });
});
