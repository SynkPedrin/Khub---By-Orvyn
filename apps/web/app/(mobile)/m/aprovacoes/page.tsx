'use client';

import Link from 'next/link';
import { PreviaPeca } from '@/components/aprovacoes/PreviaPeca';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { cx } from '@/components/ui';
import { BannerNotificacoes, Cabecalho, Esqueleto, ImagemProtegida, StatusPill, Vazio, fmtDataHora, fmtRelativo, useAtualizarAoVoltar } from '@/components/mobile/ui';
import { aprovacoes, ROTULO_STATUS_EQUIPE, ROTULO_TIPO, type AprovacaoResumo, type StatusAprovacao } from '@/lib/aprovacoes';
import { useAuth } from '@/lib/auth';

type Filtro = 'pendente' | 'ajustes' | 'aprovado' | 'todas' | 'acao' | 'rascunhos';
const FILTROS: { id: Filtro; label: string }[] = [
  { id: 'pendente', label: 'Para aprovar' },
  { id: 'ajustes', label: 'Em ajuste' },
  { id: 'aprovado', label: 'Aprovadas' },
  { id: 'todas', label: 'Todas' },
];
const STATUS_DO_FILTRO: Record<Filtro, StatusAprovacao[] | undefined> = {
  pendente: ['pendente'],
  ajustes: ['ajustes'],
  aprovado: ['aprovado'],
  todas: undefined,
  acao: ['ajustes', 'recusado'],
  rascunhos: undefined,
};
/** Equipe (master): primeiro o que voltou do cliente, depois o que está com ele, rascunhos. */
const FILTROS_EQUIPE: { id: Filtro; label: string }[] = [
  { id: 'acao', label: 'Ajustes pedidos' },
  { id: 'pendente', label: 'Com o cliente' },
  { id: 'rascunhos', label: 'Rascunhos' },
  { id: 'aprovado', label: 'Aprovadas' },
  { id: 'todas', label: 'Todas' },
];

export default function AprovacoesMobile() {
  const { user } = useAuth();
  const [equipe, setEquipe] = useState<boolean | null>(null);
  const [filtro, setFiltro] = useState<Filtro>('pendente');
  const [lista, setLista] = useState<AprovacaoResumo[] | null>(null);
  const [erro, setErro] = useState(false);
  useEffect(() => {
    aprovacoes.resumo().then((r) => { setEquipe(r.equipe); if (r.equipe) setFiltro(r.ajustes + r.recusado > 0 ? 'acao' : 'pendente'); }).catch(() => setEquipe(false));
  }, []);

  const carregar = useCallback(() => {
    if (equipe === null) return;
    setErro(false);
    aprovacoes
      .listar({ status: STATUS_DO_FILTRO[filtro], visao: equipe ? undefined : 'cliente' })
      .then((l) => setLista(filtro === 'rascunhos' ? l.filter((x) => !x.enviadaEm) : equipe && filtro !== 'todas' ? l.filter((x) => x.enviadaEm) : l))
      .catch(() => setErro(true));
  }, [filtro, equipe]);
  useEffect(() => { setLista(null); carregar(); }, [carregar]);
  useAtualizarAoVoltar(carregar);

  return (
    <div>
      <Cabecalho
        titulo="Aprovações"
        sub={equipe ? `Peças de ${user?.empresa ?? 'este cliente'}` : 'Artes e roteiros da sua equipe de marketing'}
        acao={equipe ? (
          <Link href="/m/aprovacoes/nova" className="mt-1 flex h-10 items-center gap-1.5 rounded-full bg-brand px-4 text-sm font-bold text-[#0b0b0b] active:scale-95"><Icon name="plus" size={16} /> Nova</Link>
        ) : undefined}
      />
      {!equipe && <BannerNotificacoes compacto />}
      {equipe && <Link href="/m/clientes" className="-mt-2 mb-3 inline-flex items-center gap-1 text-xs font-bold text-brand">Trocar de cliente <Icon name="chevronRight" size={13} /></Link>}

      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]" role="tablist">
        {(equipe ? FILTROS_EQUIPE : FILTROS).map((f) => (
          <button
            key={f.id}
            role="tab"
            aria-selected={filtro === f.id}
            type="button"
            onClick={() => setFiltro(f.id)}
            className={cx('h-9 shrink-0 rounded-full px-4 text-sm font-semibold transition', filtro === f.id ? 'bg-fg text-bg' : 'bg-surface2 text-muted')}
          >
            {f.label}
          </button>
        ))}
      </div>

      {erro && <p className="mb-3 rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">Não foi possível carregar as aprovações.</p>}

      {lista === null ? (
        <Esqueleto linhas={4} />
      ) : lista.length === 0 ? (
        <Vazio
          icone="check2"
          titulo={equipe ? (filtro === 'acao' ? 'Nenhum ajuste pedido' : 'Nada por aqui') : filtro === 'pendente' ? 'Nada para aprovar' : 'Nada por aqui'}
          texto={equipe ? 'Toque em "Nova" para montar uma peça e mandar para o cliente aprovar.' : filtro === 'pendente' ? 'Quando a equipe enviar uma arte ou roteiro, você recebe um aviso e a peça aparece aqui.' : 'As peças deste filtro aparecem aqui.'}
        />
      ) : (
        <ul className="space-y-3">
          {lista.map((p) => (
            <li key={p.id}>
              <Link href={`/m/aprovacoes/${p.id}`} className="flex gap-3 rounded-2xl border border-line bg-surface p-3 active:scale-[0.99]">
                <span className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-surface2">
                  <PreviaPeca p={p} miniatura />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="mb-1 flex items-center gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-faint">{ROTULO_TIPO[p.tipo]}{p.canal ? ` · ${p.canal}` : ''}</span>
                  </span>
                  <span className="line-clamp-2 text-[15px] font-semibold leading-snug">{p.titulo}</span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-2">
                    {p.enviadaEm ? <StatusPill status={p.status} rotulos={equipe ? ROTULO_STATUS_EQUIPE : undefined} /> : <span className="rounded-full bg-surface3 px-2.5 py-1 text-[11px] font-bold text-muted">Rascunho</span>}
                    <span className="text-[11px] text-muted">
                      {p.status === 'pendente' && p.prazoEm ? `até ${fmtDataHora(p.prazoEm)}` : fmtRelativo(p.respondidoEm ?? p.enviadaEm ?? p.createdAt)}
                    </span>
                    {p.versao > 1 && <span className="text-[11px] text-muted">v{p.versao}</span>}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
