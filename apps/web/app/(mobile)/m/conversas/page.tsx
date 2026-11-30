'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { cx } from '@/components/ui';
import { BannerNotificacoes, Cabecalho, Esqueleto, Vazio, fmtRelativo, useAtualizarAoVoltar } from '@/components/mobile/ui';
import { crm, type Conversa } from '@/lib/crm';
import { CorOrigem } from '@/components/mobile/OrigemLead';

type Filtro = 'equipe' | 'ia' | 'todas';
const FILTROS: { id: Filtro; label: string }[] = [
  { id: 'equipe', label: 'Para responder' },
  { id: 'ia', label: 'Com a IA' },
  { id: 'todas', label: 'Todas' },
];

/**
 * Conversas no celular (secretária): quem precisa de resposta primeiro, a
 * origem do lead à vista (Meta, Google…) e atualização automática.
 */
export default function ConversasMobile() {
  const [lista, setLista] = useState<Conversa[] | null>(null);
  const [erro, setErro] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>('equipe');
  const [busca, setBusca] = useState('');

  const carregar = useCallback(() => {
    crm.conversations('canal=WhatsApp&limit=300')
      .then((l) => { setLista(l); setErro(false); })
      .catch(() => setErro(true));
  }, []);
  useEffect(() => { carregar(); const t = setInterval(carregar, 15_000); return () => clearInterval(t); }, [carregar]);
  useAtualizarAoVoltar(carregar, 10_000);

  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (lista ?? [])
      .filter((c) => (filtro === 'todas' ? true : filtro === 'ia' ? c.atendimento === 'ia' : c.atendimento !== 'ia'))
      .filter((c) => !q || c.nome.toLowerCase().includes(q) || (c.contato?.telefone ?? '').includes(q.replace(/\D/g, '') || '§'))
      .sort((a, b) => (filtro === 'equipe' ? Number(b.naoLidas > 0) - Number(a.naoLidas > 0) : 0) || String(b.ultimaMensagemEm ?? b.atualizadaEm ?? '').localeCompare(String(a.ultimaMensagemEm ?? a.atualizadaEm ?? '')));
  }, [lista, filtro, busca]);
  const naoLidasEquipe = (lista ?? []).filter((c) => c.atendimento !== 'ia' && c.naoLidas > 0).length;

  return (
    <div>
      <Cabecalho titulo="Conversas" sub={naoLidasEquipe ? `${naoLidasEquipe} esperando resposta` : 'WhatsApp da clínica'} />
      <BannerNotificacoes compacto />
      <label className="mb-3 flex items-center gap-2 rounded-2xl border border-line bg-surface px-3">
        <Icon name="search" size={16} className="text-muted" />
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar nome ou telefone" aria-label="Buscar conversa" className="h-11 w-full bg-transparent text-[15px] outline-none" />
      </label>
      <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
        {FILTROS.map((f) => (
          <button key={f.id} type="button" onClick={() => setFiltro(f.id)} className={cx('shrink-0 rounded-full px-4 py-2 text-sm font-semibold', filtro === f.id ? 'bg-brand text-on-brand' : 'bg-surface2 text-muted')}>
            {f.label}{f.id === 'equipe' && naoLidasEquipe > 0 ? ` · ${naoLidasEquipe}` : ''}
          </button>
        ))}
      </div>
      {erro && !lista ? (
        <Vazio icone="alert" titulo="Não consegui carregar" texto="Verifique a internet e puxe para atualizar." />
      ) : !lista ? (
        <Esqueleto linhas={6} />
      ) : visiveis.length === 0 ? (
        <Vazio icone="chat" titulo={filtro === 'equipe' ? 'Nada esperando você' : 'Nenhuma conversa aqui'} texto={filtro === 'equipe' ? 'Quando um lead escrever ou a IA passar uma conversa, aparece aqui e você recebe o aviso.' : undefined} />
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {visiveis.map((c) => (
            <li key={c.id}>
              <Link href={`/m/conversas/${c.id}`} className="flex items-center gap-3 px-3 py-3 active:bg-surface2">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand-soft text-[15px] font-bold text-brand">{(c.nome || '?').trim().charAt(0).toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className={cx('truncate text-[15px]', c.naoLidas > 0 ? 'font-bold text-fg' : 'font-semibold text-fg')}>{c.nome}</span>
                    {c.contato?.lead && <CorOrigem lead={c.contato.lead} />}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5">
                    {c.atendimento === 'ia' && <span className="shrink-0 rounded bg-violet-500/15 px-1.5 text-[10px] font-bold text-violet-600 dark:text-violet-300">IA</span>}
                    <span className={cx('truncate text-[13px]', c.naoLidas > 0 ? 'text-fg' : 'text-muted')}>{c.ultimaPrevia ?? ''}</span>
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-[11px] text-faint">{c.ultimaMensagemEm ? fmtRelativo(c.ultimaMensagemEm) : c.ultimaHora ?? ''}</span>
                  {c.naoLidas > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-on-brand">{c.naoLidas}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
