/** Utilidades puras do player de áudio do Inbox. */

/** 75 → "1:15". */
export function formatarTempo(seg: number): string {
  if (!Number.isFinite(seg) || seg < 0) return '0:00';
  const s = Math.floor(seg);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Precisa decodificar no navegador? Só para OGG/Opus quando o navegador não
 * toca (Safari/iPhone antigo). `elemento` = um <audio> para perguntar.
 */
export function oggPrecisaDecodificar(mime: string | null | undefined, elemento: { canPlayType(t: string): string } | null): boolean {
  if (!mime || !/ogg|opus/i.test(mime) || !elemento) return false;
  return elemento.canPlayType('audio/ogg; codecs="opus"') === '' && elemento.canPlayType('audio/ogg') === '';
}

/** PCM float (canais) → WAV 16-bit, que qualquer navegador toca. */
export function wavDePcm(canais: Float32Array[], taxa: number): Blob {
  return new Blob([wavBytes(canais, taxa)], { type: 'audio/wav' });
}

/** Bytes do WAV 16-bit (cabeçalho RIFF + amostras intercaladas). */
export function wavBytes(canais: Float32Array[], taxa: number): ArrayBuffer {
  const n = canais.length || 1;
  const amostras = canais[0]?.length ?? 0;
  const bytes = amostras * n * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, n, true);
  v.setUint32(24, taxa, true);
  v.setUint32(28, taxa * n * 2, true);
  v.setUint16(32, n * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, bytes, true);
  let o = 44;
  for (let i = 0; i < amostras; i++) {
    for (let c = 0; c < n; c++) {
      const x = Math.max(-1, Math.min(1, canais[c]?.[i] ?? 0));
      v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      o += 2;
    }
  }
  return buf;
}
