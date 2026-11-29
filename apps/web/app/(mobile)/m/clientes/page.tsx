'use client';

import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { cx } from '@/components/ui';
import { Aviso, Cabecalho, Esqueleto, Vazio, fmtRelativo, useAtualizarAoVoltar } from '@/components/mobile/ui';
import { useAuth } from '@/lib/auth';
import { agency } from '@/lib/agency';
import { aprovacoes, type ResumoCliente } from '@/lib/aprovacoes';

/**
 * Master/equipe da agência no celular: cada cliente com o que está parado em
 * aprovação. Tocar entra na subconta (troca a sessão, como o seletor do
 * desktop) e abre as peças dela, onde dá para criar, editar e enviar.
 */
export default function ClientesMobile() {
  const { user } = useAuth();
  const [lista, setLista] = useState<ResumoCliente[] | null>(null);
  const [erro, setErro] = useState('');
  const [entrando, setEntrando] = useState<string | null>(null);

  const carregar = useCallback(() => {
    aprovacoes.clientes().then(setLista).catch(() => { setLista([]); setErro('Não foi possível carregar seus clientes.'); });
  }, []);
  useEffect(() => { carregar(); }, [carregar]);
  useAtualizarAoVoltar(carregar);

  const abrir = async (c: ResumoCliente, destino: string) => {
    if (c.tenantId === user?.tenantId) { window.location.href = destino; return; }
    setEntrando(c.clienteId); setErro('');
    try {
      await agency.ativarCliente(c.clienteId);
      // Recarrega para a sessão nova valer em tudo (aba, contadores, cookies).
      window.location.href = destino;
    } catch {
      setErro(`Não consegui entrar em ${c.nome}.`);
      setEntrando(null);
    }
  };

  const totalAcao = lista?.reduce((n, c) => n + c.ajustes + c.recusado, 0) ?? 0;

  return (
    <div>
      <Cabecalho titulo="Clientes" sub={lista ? (totalAcao ? `${totalAcao} peça${totalAcao > 1 ? 's' : ''} voltou${totalAcao > 1 ? 'ram' : ''} com ajuste` : 'Envios e aprovações de cada cliente') : undefined} />
      {erro && <div className="mb-3"><Aviso texto={erro} /></div>}

      {lista === null ? (
        <Esqueleto linhas={4} />
      ) : lista.length === 0 ? (
        <Vazio icone="building" titulo="Nenhum cliente" texto="As subcontas que você atende aparecem aqui." />
      ) : (
        <ul className="space-y-3">
          {lista.map((c) => {
            const atual = c.tenantId === user?.tenantId;
            const acao = c.ajustes + c.recusado;
            return (
              <li key={c.clienteId} className={cx('rounded-3xl border bg-surface p-4', atual ? 'border-brand-border' : 'border-line')}>
                <button type="button" disabled={!!entrando} onClick={() => void abrir(c, '/m/aprovacoes')} className="flex w-full items-center gap-3 text-left active:scale-[0.99]">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-surface2 text-lg font-black text-brand">{(c.nome.trim()[0] ?? '?').toUpperCase()}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[16px] font-bold">{c.nome}</span>
                      {atual && <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold text-brand">aberto</span>}
                    </span>
                    <span className="block text-xs text-muted">{c.ultimaAtividade ? `Última atividade ${fmtRelativo(c.ultimaAtividade)}` : 'Sem peças ainda'}</span>
                  </span>
                  {entrando === c.clienteId ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-muted border-t-transparent" aria-label="Entrando" /> : <Icon name="chevronRight" size={20} className="text-muted" />}
                </button>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <Contador valor={acao} rotulo="Ajustes" tom={acao ? 'bg-info-soft text-info' : undefined} />
                  <Contador valor={c.pendente} rotulo="Com o cliente" tom={c.pendente ? 'bg-warning-soft text-warning' : undefined} />
                  <Contador valor={c.rascunhos} rotulo="Rascunhos" />
                </div>
                <div className="mt-3 flex gap-2">
                  <button type="button" disabled={!!entrando} onClick={() => void abrir(c, '/m/aprovacoes/nova')} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-brand text-sm font-bold text-[#0b0b0b] active:scale-[0.98] disabled:opacity-50">
                    <Icon name="plus" size={16} /> Nova peça
                  </button>
                  <button type="button" disabled={!!entrando} onClick={() => void abrir(c, '/m/aprovacoes')} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl border border-line bg-surface2 text-sm font-bold active:scale-[0.98] disabled:opacity-50">
                    Ver peças
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Contador({ valor, rotulo, tom }: { valor: number; rotulo: string; tom?: string }) {
  return (
    <span className={cx('rounded-2xl px-2 py-2', tom ?? 'bg-surface2 text-muted')}>
      <span className="block text-lg font-bold leading-none">{valor}</span>
      <span className="mt-1 block text-[11px] font-semibold">{rotulo}</span>
    </span>
  );
}
