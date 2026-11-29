'use client';

import { useState } from 'react';
import { Icon } from '../icons';
import { cx } from '../ui';
import { ImagemProtegida } from '../mobile/ui';
import { descreverLink, urlArquivo, type ArquivoAprovacao, type TipoAprovacao } from '@/lib/aprovacoes';

export interface PecaParaPrevia {
  id: string;
  tipo: TipoAprovacao;
  titulo: string;
  canal: string | null;
  legenda: string | null;
  conteudo: string | null;
  descricao: string | null;
  linkExterno: string | null;
  publicarEm: string | null;
  arquivos: ArquivoAprovacao[];
}

const fmt = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).replace('.', '');

/**
 * Prévia da peça como o CLIENTE vai ver, em formato de post (perfil, mídia em
 * carrossel, legenda). Roteiro vira documento. Usada no painel da equipe
 * (aba Prévia) e no app do master no celular.
 */
export function PreviaPost({ p, marca, onAmpliar }: { p: PecaParaPrevia; marca: string; onAmpliar?: (arquivoId: string) => void }) {
  const imagens = p.arquivos.filter((a) => a.mime.startsWith('image/'));
  const outros = p.arquivos.filter((a) => !a.mime.startsWith('image/'));
  const link = descreverLink(p.linkExterno);
  const [i, setI] = useState(0);
  const [verMais, setVerMais] = useState(false);
  const atual = Math.min(i, Math.max(0, imagens.length - 1));
  const inicial = (marca.trim()[0] ?? 'K').toUpperCase();
  const legenda = p.legenda?.trim() ?? '';
  const longa = legenda.length > 220;

  return (
    <article className="mx-auto w-full max-w-[420px] overflow-hidden rounded-3xl border border-line bg-surface shadow-sm" aria-label={`Prévia: ${p.titulo}`}>
      <header className="flex items-center gap-3 px-4 py-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand to-brand-2 text-sm font-black text-on-brand">{inicial}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-bold">{marca}</span>
          <span className="block truncate text-[11px] text-muted">{p.canal ?? 'Peça para aprovação'}{p.publicarEm ? ` · ${fmt(p.publicarEm)}` : ''}</span>
        </span>
        <Icon name="dots" size={18} className="text-muted" />
      </header>

      {/* Mídia */}
      {imagens.length > 0 ? (
        <div className="relative aspect-square w-full bg-black">
          <ImagemProtegida
            src={urlArquivo(p.id, imagens[atual].id)}
            alt={`${p.titulo} — imagem ${atual + 1}`}
            className={cx('h-full w-full object-contain', onAmpliar && 'cursor-zoom-in')}
            onClick={onAmpliar ? () => onAmpliar(imagens[atual].id) : undefined}
          />
          {imagens.length > 1 && (
            <>
              <span className="absolute right-3 top-3 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-bold text-white">{atual + 1}/{imagens.length}</span>
              {atual > 0 && (
                <button type="button" aria-label="Imagem anterior" onClick={() => setI(atual - 1)} className="absolute left-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-black shadow">
                  <Icon name="chevronRight" size={16} style={{ transform: 'rotate(180deg)' }} />
                </button>
              )}
              {atual < imagens.length - 1 && (
                <button type="button" aria-label="Próxima imagem" onClick={() => setI(atual + 1)} className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-black shadow">
                  <Icon name="chevronRight" size={16} />
                </button>
              )}
              <div className="absolute inset-x-0 bottom-2 flex justify-center gap-1">
                {imagens.map((img, k) => <span key={img.id} className={cx('h-1.5 w-1.5 rounded-full', k === atual ? 'bg-white' : 'bg-white/45')} />)}
              </div>
            </>
          )}
        </div>
      ) : link?.youtubeId ? (
        <a href={p.linkExterno!} target="_blank" rel="noreferrer noopener" className="relative block aspect-video w-full bg-black">
          {/* eslint-disable-next-line @next/next/no-img-element -- miniatura pública do YouTube */}
          <img src={`https://i.ytimg.com/vi/${link.youtubeId}/hqdefault.jpg`} alt={p.titulo} className="h-full w-full object-cover" />
          <span className="absolute inset-0 grid place-items-center"><span className="grid h-14 w-14 place-items-center rounded-full bg-black/60 text-white"><Icon name="play" size={24} /></span></span>
        </a>
      ) : p.tipo === 'roteiro' || (!link && !outros.length && p.conteudo) ? (
        <div className="max-h-[420px] overflow-y-auto border-y border-line bg-surface2 px-5 py-4">
          <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted"><Icon name="note" size={13} /> {p.tipo === 'roteiro' ? 'Roteiro' : 'Texto'}</p>
          <div className="whitespace-pre-wrap text-[14px] leading-relaxed">{p.conteudo || <span className="text-faint">Roteiro ainda vazio.</span>}</div>
        </div>
      ) : link ? (
        <a href={p.linkExterno!} target="_blank" rel="noreferrer noopener" className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-2 border-y border-line bg-surface2 px-6 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-soft text-brand"><Icon name={p.tipo === 'video' ? 'play' : 'external'} size={22} /></span>
          <span className="text-[14px] font-bold">{p.tipo === 'video' ? 'Vídeo' : 'Material'} no {link.site}</span>
          <span className="max-w-full truncate text-[11px] text-muted">{link.host}</span>
        </a>
      ) : !outros.length ? (
        <div className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-2 border-y border-line bg-surface2 text-center">
          <Icon name="alert" size={22} className="text-warning" />
          <span className="text-[13px] font-semibold">Sem imagem, link ou texto</span>
        </div>
      ) : null}

      {outros.length > 0 && (
        <div className="space-y-1.5 border-b border-line px-4 py-3">
          {outros.map((a) => (
            <a key={a.id} href={urlArquivo(p.id, a.id)} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-xl bg-surface2 px-3 py-2 text-[13px] font-semibold">
              <Icon name="file" size={15} className="text-brand" /> <span className="min-w-0 flex-1 truncate">{a.nome}</span> <Icon name="external" size={13} className="text-muted" />
            </a>
          ))}
        </div>
      )}
      {link && imagens.length > 0 && (
        <a href={p.linkExterno!} target="_blank" rel="noreferrer noopener" className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-[13px] font-semibold text-brand">
          <Icon name="external" size={14} /> Abrir no {link.site}
        </a>
      )}

      {/* Legenda */}
      <div className="space-y-2 px-4 py-3">
        {legenda ? (
          <p className="whitespace-pre-wrap text-[14px] leading-relaxed">
            <strong className="mr-1.5">{marca}</strong>
            {longa && !verMais ? `${legenda.slice(0, 220).trimEnd()}… ` : legenda}
            {longa && <button type="button" onClick={() => setVerMais(!verMais)} className="ml-1 text-muted">{verMais ? 'ver menos' : 'mais'}</button>}
          </p>
        ) : (
          p.tipo !== 'roteiro' && <p className="text-[13px] text-faint">Sem legenda.</p>
        )}
        {p.descricao && <p className="rounded-xl bg-surface2 px-3 py-2 text-[12.5px] text-muted"><strong className="text-fg">Observação para o cliente:</strong> {p.descricao}</p>}
      </div>
    </article>
  );
}
