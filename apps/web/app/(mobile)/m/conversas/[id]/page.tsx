'use client';

import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { cx } from '@/components/ui';
import { Aviso, Cabecalho, Esqueleto, fmtDataHora, useAtualizarAoVoltar, useVibrar } from '@/components/mobile/ui';
import { CorOrigem } from '@/components/mobile/OrigemLead';
import { crm, type Conversa, type MensagemConversa } from '@/lib/crm';
import { midiaSemArquivo } from '@/lib/inbox';
import { AnexoBolha } from '@/components/inbox/AnexoBolha';
import { MidiaFaltando } from '@/components/inbox/MidiaFaltando';

const AUTOR: Record<string, string> = { ia: 'IA', automacao: 'Automação', humano: 'Equipe' };
const STATUS_ENVIO: Record<string, string> = { failed: 'não enviada', canal_desconectado: 'WhatsApp desconectado', sem_telefone: 'contato sem telefone', unknown: 'envio incerto', pending: 'enviando…' };

/** Uma conversa no celular: ler, ver/ouvir mídias, responder, assumir da IA ou devolver para ela. */
export default function ConversaMobile() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const vibrar = useVibrar();
  const [conv, setConv] = useState<Conversa | null>(null);
  const [msgs, setMsgs] = useState<MensagemConversa[] | null>(null);
  const [temMais, setTemMais] = useState(false);
  const [carregandoAntigas, setCarregandoAntigas] = useState(false);
  const listaRef = useRef<HTMLDivElement>(null);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const fimRef = useRef<HTMLDivElement>(null);
  const qtdAntes = useRef(0);

  const primeira = useRef(true);
  const carregar = useCallback(async () => {
    try {
      // 1ª carga: consome o fetch disparado no toque da lista (já está a
      // caminho — a conversa abre praticamente instantânea). Depois, busca direta.
      const fonte = primeira.current ? crm.conversaQuente(id) : null;
      primeira.current = false;
      const [c, m] = await Promise.all(fonte ? [fonte.conversa, fonte.mensagens] : [crm.conversa(id), crm.mensagens(id)]);
      setConv(c);
      setMsgs(m.mensagens);
      setTemMais(!!m.temMais);
    } catch {
      setErro('Não consegui carregar a conversa.');
    }
  }, [id]);
  useEffect(() => {
    void carregar();
    void crm.marcarLida(id).catch(() => undefined);
    const t = setInterval(() => void carregar(), 6_000);
    return () => clearInterval(t);
  }, [carregar, id]);
  useAtualizarAoVoltar(() => void carregar(), 5_000);

  // Rola para o fim quando chega mensagem nova (não a cada atualização).
  useLayoutEffect(() => {
    const n = msgs?.length ?? 0;
    if (n > qtdAntes.current) fimRef.current?.scrollIntoView({ block: 'end' });
    qtdAntes.current = n;
  }, [msgs]);

  const enviar = async () => {
    const t = texto.trim();
    if (!t || enviando) return;
    setEnviando(true);
    setErro('');
    setTexto('');
    // Otimista: a mensagem aparece na hora como "enviando…"; a próxima
    // atualização a substitui pela gravada.
    const provisoria = { id: `tmp-${Date.now()}`, de: 'humano', texto: t, hora: null, status: 'pending', criadaEm: new Date().toISOString() };
    setMsgs((m) => [...(m ?? []), provisoria]);
    try {
      const r = await crm.sendMessage(id, t);
      if (r.status !== 'sent' && r.status !== 'pending') setErro(`Mensagem não saiu: ${STATUS_ENVIO[r.status] ?? r.status}.`);
      vibrar();
      await carregar();
    } catch {
      setMsgs((m) => (m ?? []).filter((x) => x.id !== provisoria.id));
      setTexto(t);
      setErro('Não consegui enviar. Tente de novo.');
    } finally {
      setEnviando(false);
    }
  };

  // Histórico completo: cada toque traz a página anterior, sem pular a rolagem.
  const carregarAntigas = async () => {
    if (!msgs?.length || carregandoAntigas) return;
    setCarregandoAntigas(true);
    const lista = listaRef.current;
    const alturaAntes = lista?.scrollHeight ?? 0;
    const topoAntes = lista?.scrollTop ?? 0;
    try {
      const maisAntiga = msgs[0]?.criadaEm;
      const pagina = await crm.mensagens(id, maisAntiga);
      setMsgs((atual) => [...pagina.mensagens, ...(atual ?? [])]);
      setTemMais(!!pagina.temMais);
      requestAnimationFrame(() => { if (lista) lista.scrollTop = lista.scrollHeight - alturaAntes + topoAntes; });
    } catch {
      setErro('Não consegui carregar as mensagens antigas.');
    } finally {
      setCarregandoAntigas(false);
    }
  };

  const mudar = async (acao: 'assumir' | 'devolver_ia') => {
    try {
      const e = await crm.mudarAtendimento(id, { acao });
      setConv((c) => (c ? { ...c, atendimento: e.atendimento, assigneeId: e.assigneeId, handoffMotivo: e.handoffMotivo } : c));
      vibrar();
    } catch {
      setErro(acao === 'assumir' ? 'Não consegui assumir a conversa.' : 'Não consegui devolver para a IA.');
    }
  };

  const comIa = conv?.atendimento === 'ia';
  return (
    <div className="flex min-h-[calc(100dvh-7rem)] flex-col">
      <Cabecalho
        titulo={conv?.nome ?? 'Conversa'}
        voltar="/m/conversas"
        acao={
          conv?.contato?.id ? (
            <button
              type="button"
              onClick={() => router.push(`/m/agenda?novo=1&contato=${conv.contato!.id}&nome=${encodeURIComponent(conv.nome)}`)}
              aria-label="Agendar para este contato"
              className="grid h-10 w-10 place-items-center rounded-full bg-brand text-on-brand"
            >
              <Icon name="calendar" size={18} />
            </button>
          ) : undefined
        }
        sub={
          <span className="flex flex-wrap items-center gap-2">
            {conv?.contato?.telefone && <span>{conv.contato.telefone}</span>}
            {conv?.contato?.lead && <CorOrigem lead={conv.contato.lead} grande />}
          </span>
        }
      />
      {conv && (
        <div className={cx('mb-3 flex items-center gap-2 rounded-2xl px-3 py-2.5 text-[13px]', comIa ? 'bg-violet-500/10 text-violet-700 dark:text-violet-200' : 'bg-surface2 text-muted')}>
          <Icon name={comIa ? 'ai' : 'user'} size={16} />
          <span className="flex-1">{comIa ? 'A IA está respondendo esta conversa.' : conv.handoffMotivo ? `Com a equipe — ${conv.handoffMotivo}` : 'Com a equipe.'}</span>
          {comIa ? (
            <button type="button" onClick={() => void mudar('assumir')} className="rounded-xl bg-brand px-3 py-1.5 text-[13px] font-bold text-on-brand">Assumir</button>
          ) : (
            <button type="button" onClick={() => void mudar('devolver_ia')} className="rounded-xl border border-line bg-surface px-3 py-1.5 text-[13px] font-semibold text-fg">Devolver p/ IA</button>
          )}
        </div>
      )}

      <div ref={listaRef} className="flex-1 space-y-2 pb-36">
        {!msgs ? (
          <Esqueleto linhas={5} />
        ) : msgs.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">Nenhuma mensagem ainda.</p>
        ) : (
          <>
          {temMais && (
            <button type="button" onClick={() => void carregarAntigas()} disabled={carregandoAntigas}
              className="mx-auto mb-2 flex items-center gap-2 rounded-full bg-surface2 px-4 py-2 text-[13px] font-semibold text-muted disabled:opacity-50">
              {carregandoAntigas ? 'Carregando…' : 'Ver mensagens anteriores'}
            </button>
          )}
          {msgs.map((m) => {
            const nossa = m.de !== 'contato';
            const status = m.status && STATUS_ENVIO[m.status];
            const midia = !m.anexo ? midiaSemArquivo(m.texto) : null;
            return (
              <div key={m.id} className={cx('flex', nossa ? 'justify-end' : 'justify-start')}>
                <div className={cx('max-w-[82%] rounded-2xl px-3 py-2 text-[15px] leading-snug', nossa ? 'rounded-br-md bg-brand-soft text-fg' : 'rounded-bl-md border border-line bg-surface text-fg')}>
                  {nossa && <p className="mb-0.5 text-[10px] font-bold uppercase tracking-wide text-brand">{m.agentNome ?? m.enviadoPorNome ?? m.workflowNome ?? (m.peloCelular ? 'Equipe · pelo WhatsApp' : AUTOR[m.de] ?? m.de)}</p>}
                  {m.anexo ? (
                    <>
                      <AnexoBolha anexo={m.anexo} claro={false} />
                      {m.anexo.legenda && <p className="whitespace-pre-wrap break-words">{m.anexo.legenda}</p>}
                    </>
                  ) : midia && !m.id.startsWith('tmp-') ? (
                    <MidiaFaltando conversationId={id} messageId={m.id} rotulo={m.texto} acao={midia.acao} claro={false} onCarregado={() => void carregar()} />
                  ) : (
                    <p className="whitespace-pre-wrap break-words">{m.texto}</p>
                  )}
                  <p className="mt-1 text-right text-[10px] text-faint">
                    {m.criadaEm ? fmtDataHora(m.criadaEm) : m.hora}
                    {nossa && m.status === 'read' && ' · lida'}
                    {nossa && m.status === 'delivered' && ' · entregue'}
                    {status && <span className="text-danger"> · {status}</span>}
                  </p>
                </div>
              </div>
            );
          })}
          </>
        )}
        <div ref={fimRef} />
      </div>

      <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-surface/95 px-3 py-2 backdrop-blur">
        <div className="mx-auto max-w-md">
          {erro && <div className="mb-2"><Aviso texto={erro} /></div>}
          {comIa && <p className="mb-1.5 text-[11px] text-muted">Se você responder, a conversa passa para você e a IA para de responder.</p>}
          <div className="flex items-end gap-2">
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              rows={1}
              maxLength={4000}
              placeholder="Escreva uma mensagem"
              aria-label="Mensagem"
              className="max-h-32 min-h-[44px] flex-1 resize-none rounded-2xl border border-line bg-surface2 px-3 py-2.5 text-[15px] outline-none focus:border-brand-border"
            />
            <button type="button" onClick={() => void enviar()} disabled={!texto.trim() || enviando} aria-label="Enviar" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand text-on-brand disabled:opacity-40">
              <Icon name="send" size={18} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
