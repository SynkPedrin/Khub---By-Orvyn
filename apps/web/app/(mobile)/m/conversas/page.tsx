'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { cx } from '@/components/ui';
import { BannerNotificacoes, Cabecalho, Esqueleto, Folha, Vazio, fmtRelativo, useAtualizarAoVoltar, useVibrar } from '@/components/mobile/ui';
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
/** Pressionar e segurar (~450 ms) abre as ações; toque curto abre a conversa. */
function usePressaoLonga(onSegurar: (c: Conversa) => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const segurou = useRef(false);
  const cancelar = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  return {
    aoIniciar: (c: Conversa) => () => { segurou.current = false; cancelar(); timer.current = setTimeout(() => { segurou.current = true; onSegurar(c); }, 450); },
    aoSoltar: cancelar,
    aoClicar: (c: Conversa) => (e: React.MouseEvent) => { if (segurou.current) { e.preventDefault(); segurou.current = false; } },
  };
}

export default function ConversasMobile() {
  const router = useRouter();
  const vibrar = useVibrar();
  const [lista, setLista] = useState<Conversa[] | null>(null);
  const [erro, setErro] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>('equipe');
  const [busca, setBusca] = useState('');
  const [acoes, setAcoes] = useState<Conversa | null>(null);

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

  const pressao = usePressaoLonga((c) => { vibrar(); setAcoes(c); });
  const marcarLida = async (c: Conversa) => {
    setAcoes(null);
    setLista((l) => (l ?? []).map((x) => (x.id === c.id ? { ...x, naoLidas: 0 } : x)));
    await crm.marcarLida(c.id).catch(() => undefined);
  };
  const alternarIa = async (c: Conversa) => {
    const acao = c.atendimento === 'ia' ? 'assumir' : 'devolver_ia';
    setAcoes(null);
    try {
      const e = await crm.mudarAtendimento(c.id, { acao });
      setLista((l) => (l ?? []).map((x) => (x.id === c.id ? { ...x, atendimento: e.atendimento } : x)));
      vibrar();
    } catch { carregar(); }
  };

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
              <Link
                href={`/m/conversas/${c.id}`}
                className="flex items-center gap-3 px-3 py-3 active:bg-surface2"
                onTouchStart={(e) => { crm.conversaQuente(c.id).mensagens.catch(() => undefined); pressao.aoIniciar(c)(); }}
                onTouchEnd={pressao.aoSoltar}
                onTouchMove={pressao.aoSoltar}
                onMouseDown={pressao.aoIniciar(c)}
                onMouseUp={pressao.aoSoltar}
                onMouseLeave={pressao.aoSoltar}
                onClick={pressao.aoClicar(c)}
                onContextMenu={(e) => e.preventDefault()}
              >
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

      <Folha aberta={!!acoes} onFechar={() => setAcoes(null)} titulo={acoes?.nome ?? 'Conversa'}>
        {acoes && (
          <div className="space-y-2">
            <button type="button" className="flex h-12 w-full items-center gap-3 rounded-2xl bg-surface2 px-4 text-[15px] font-semibold text-fg"
              onClick={() => { const c = acoes; setAcoes(null); router.push(`/m/agenda?novo=1&contato=${c.contato?.id}&nome=${encodeURIComponent(c.nome)}`); }}>
              <Icon name="calendar" size={18} className="text-brand" /> Agendar no calendário
            </button>
            <button type="button" className="flex h-12 w-full items-center gap-3 rounded-2xl bg-surface2 px-4 text-[15px] font-semibold text-fg" onClick={() => void alternarIa(acoes)}>
              <Icon name={acoes.atendimento === 'ia' ? 'user' : 'ai'} size={18} className="text-brand" />
              {acoes.atendimento === 'ia' ? 'Assumir da IA' : 'Devolver para a IA'}
            </button>
            {acoes.naoLidas > 0 && (
              <button type="button" className="flex h-12 w-full items-center gap-3 rounded-2xl bg-surface2 px-4 text-[15px] font-semibold text-fg" onClick={() => void marcarLida(acoes)}>
                <Icon name="check" size={18} className="text-brand" /> Marcar como lida
              </button>
            )}
            <p className="pt-1 text-center text-[11px] text-muted">Dica: toque e segure uma conversa para abrir estas opções.</p>
          </div>
        )}
      </Folha>
    </div>
  );
}
