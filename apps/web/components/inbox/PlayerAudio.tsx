'use client';

import { useEffect, useRef, useState } from 'react';
import { cx } from '@/components/ui';
import { Icon } from '@/components/icons';
import { formatarTempo, oggPrecisaDecodificar, wavDePcm } from '@/lib/audio';

/**
 * Player de áudio do Inbox (nota de voz do WhatsApp, áudio enviado).
 * Visual próprio e discreto: botão, barra e tempo, igual em desktop e celular.
 *
 * Nota de voz do WhatsApp é OGG/Opus, que iPhone/Safari antigo não toca: nesse
 * caso o arquivo é baixado e decodificado no navegador (ogg-opus-decoder,
 * carregado só quando precisa) e toca como WAV.
 */
export function PlayerAudio({ url, mime, claro = false }: { url: string; mime?: string; claro?: boolean }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [estado, setEstado] = useState<'pronto' | 'preparando' | 'tocando' | 'erro'>('pronto');
  const [atual, setAtual] = useState(0);
  const [duracao, setDuracao] = useState(0);
  const objetoRef = useRef<string | null>(null);

  useEffect(() => () => { if (objetoRef.current) URL.revokeObjectURL(objetoRef.current); }, []);

  const preparar = async (): Promise<string | null> => {
    if (src) return src;
    if (!oggPrecisaDecodificar(mime, typeof document === 'undefined' ? null : document.createElement('audio'))) {
      setSrc(url);
      return url;
    }
    setEstado('preparando');
    try {
      const buf = new Uint8Array(await (await fetch(url, { credentials: 'same-origin' })).arrayBuffer());
      const { OggOpusDecoder } = await import('ogg-opus-decoder');
      const dec = new OggOpusDecoder();
      await dec.ready;
      const r = await dec.decodeFile(buf);
      dec.free();
      const blob = wavDePcm(r.channelData, r.sampleRate);
      const u = URL.createObjectURL(blob);
      objetoRef.current = u;
      setSrc(u);
      return u;
    } catch {
      setEstado('erro');
      return null;
    }
  };

  const alternar = async () => {
    const a = audioRef.current;
    if (!a) return;
    if (!a.paused) {
      a.pause();
      return;
    }
    const s = await preparar();
    if (!s) return;
    if (a.src !== new URL(s, location.href).href) a.src = s;
    try {
      await a.play();
    } catch {
      setEstado('erro');
    }
  };

  const tom = claro ? 'text-[var(--fg-2)]' : 'text-muted';
  const pct = duracao > 0 ? Math.min(100, (atual / duracao) * 100) : 0;

  return (
    <div className="mb-1 flex w-64 max-w-full items-center gap-2.5" data-player-audio>
      <button
        type="button"
        onClick={() => void alternar()}
        disabled={estado === 'preparando'}
        aria-label={estado === 'tocando' ? 'Pausar áudio' : 'Tocar áudio'}
        className={cx(
          'grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-60',
          claro ? 'bg-black/10 hover:bg-black/15 dark:bg-white/15 dark:hover:bg-white/20' : 'bg-[var(--fill-4)] hover:bg-[var(--fill-3)]',
        )}
      >
        {estado === 'preparando' ? (
          <Icon name="refresh" size={16} className="animate-spin" />
        ) : (
          <Icon name={estado === 'tocando' ? 'pause' : 'play'} size={16} />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <input
          type="range"
          min={0}
          max={duracao || 0}
          step={0.1}
          value={atual}
          aria-label="Posição do áudio"
          onChange={(e) => { const a = audioRef.current; if (a && duracao) a.currentTime = Number(e.target.value); }}
          className="player-audio-barra block w-full"
          style={{ ['--pct' as string]: `${pct}%` }}
        />
        <span className={cx('mt-0.5 block text-[11.5px] tabular', tom)}>
          {estado === 'erro' ? 'Não foi possível tocar este áudio' : estado === 'preparando' ? 'Preparando…' : `${formatarTempo(atual)}${duracao ? ` / ${formatarTempo(duracao)}` : ''}`}
        </span>
      </div>
      <audio
        ref={audioRef}
        preload="none"
        onPlay={() => setEstado('tocando')}
        onPause={() => setEstado((e) => (e === 'erro' ? e : 'pronto'))}
        onEnded={() => { setEstado('pronto'); setAtual(0); }}
        onTimeUpdate={(e) => setAtual(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d)) setDuracao(d); }}
        onDurationChange={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d)) setDuracao(d); }}
        onError={() => setEstado('erro')}
      />
    </div>
  );
}
