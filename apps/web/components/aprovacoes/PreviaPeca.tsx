'use client';

import { Icon } from '../icons';
import { ImagemProtegida } from '../mobile/ui';
import { descreverLink, urlArquivo, type AprovacaoResumo } from '@/lib/aprovacoes';

type Peca = Pick<AprovacaoResumo, 'id' | 'tipo' | 'titulo' | 'capaId' | 'capaMime' | 'capaNome' | 'linkExterno' | 'qtdArquivos' | 'trecho'>;

/** Rótulo curto do arquivo pela extensão/mime ("PDF", "DOCX", "PLANILHA"…). */
function tipoDoArquivo(mime: string | null | undefined, nome: string | null | undefined): string {
  if (mime === 'application/pdf') return 'PDF';
  const ext = (nome ?? '').split('.').pop()?.toLowerCase();
  if (ext && ext.length <= 5 && ext !== nome?.toLowerCase()) return ext.toUpperCase();
  return 'ARQUIVO';
}

/**
 * Prévia do que a peça é, no card da lista (painel e app do cliente). Ordem:
 * imagem anexada → miniatura do YouTube → arquivo (PDF/documento pelo nome)
 * → link (Canva, Drive…) → trecho do texto → aviso de peça vazia.
 * `miniatura`: quadrado pequeno da lista do celular (só ícone/imagem).
 */
export function PreviaPeca({ p, miniatura = false, equipe = false }: { p: Peca; miniatura?: boolean; equipe?: boolean }) {
  const link = descreverLink(p.linkExterno);
  const extras = p.qtdArquivos > 1 ? (
    <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">+{p.qtdArquivos - 1} {miniatura ? '' : p.qtdArquivos - 1 === 1 ? 'arquivo' : 'arquivos'}</span>
  ) : null;

  if (p.capaId && p.capaMime?.startsWith('image/')) {
    return (
      <>
        <ImagemProtegida src={urlArquivo(p.id, p.capaId)} alt={p.titulo} className="h-full w-full object-cover" />
        {extras}
      </>
    );
  }

  if (link?.youtubeId) {
    return (
      <>
        {/* eslint-disable-next-line @next/next/no-img-element -- miniatura pública do YouTube */}
        <img src={`https://i.ytimg.com/vi/${link.youtubeId}/hqdefault.jpg`} alt={p.titulo} className="h-full w-full object-cover" loading="lazy" />
        <span className="absolute inset-0 grid place-items-center">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-black/60 text-white"><Icon name="video" size={20} /></span>
        </span>
        {extras}
      </>
    );
  }

  if (miniatura) {
    const icone = p.capaId ? 'file' : link ? 'external' : p.tipo === 'roteiro' ? 'note' : p.tipo === 'video' ? 'video' : p.trecho ? 'note' : 'alert';
    return (
      <>
        <span className={`grid h-full w-full place-items-center ${!p.capaId && !link && !p.trecho ? 'text-faint' : 'text-brand'}`}>
          <Icon name={icone} size={26} />
        </span>
        {extras}
      </>
    );
  }

  if (p.capaId) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <span className="grid h-14 w-12 place-items-center rounded-lg border border-line bg-surface text-[11px] font-black tracking-wide text-brand shadow-sm">{tipoDoArquivo(p.capaMime, p.capaNome)}</span>
        <p className="line-clamp-2 text-[13px] font-medium text-fg">{p.capaNome ?? 'Arquivo anexado'}</p>
        {p.trecho && <p className="line-clamp-2 text-[12px] text-muted">{p.trecho}</p>}
        {extras}
      </div>
    );
  }

  if (link) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-soft text-brand"><Icon name="external" size={22} /></span>
        <p className="text-[14px] font-semibold text-fg">Material no {link.site}</p>
        <p className="max-w-full truncate text-[11px] text-muted">{link.host}</p>
        {p.trecho && <p className="line-clamp-2 text-[12px] text-muted">{p.trecho}</p>}
      </div>
    );
  }

  if (p.trecho) {
    return (
      <div className="h-full overflow-hidden px-4 pb-4 pt-12 text-[13px] leading-relaxed text-muted">
        <p className="line-clamp-5 whitespace-pre-line">{p.trecho}</p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-2xl bg-warning-soft text-warning"><Icon name="alert" size={20} /></span>
      <p className="text-[13px] font-semibold text-fg">Peça sem conteúdo</p>
      <p className="text-[12px] text-muted">{equipe ? 'Anexe a arte, um link ou o texto para o cliente ver.' : 'A equipe ainda não anexou o material.'}</p>
    </div>
  );
}
