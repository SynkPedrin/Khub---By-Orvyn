'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '../icons';
import { Aviso, BotaoGrande, Cabecalho, Folha, ImagemProtegida, StatusPill, fmtDataHora, fmtRelativo } from '../mobile/ui';
import { PreviaPost } from './PreviaPost';
import { EditorPecaMobile } from './EditorPecaMobile';
import { useAuth } from '@/lib/auth';
import { ApiError } from '@/lib/api-error';
import { aprovacoes, ROTULO_STATUS_EQUIPE, ROTULO_TIPO, textoDoEnvio, urlArquivo, type AprovacaoDetalhe } from '@/lib/aprovacoes';

const ROTULO_ACAO: Record<string, string> = { aprovado: 'aprovou', ajustes: 'pediu ajustes', recusado: 'recusou', reenviado: 'enviou uma nova versão' };
const erroDe = (e: unknown, padrao: string) => (e instanceof ApiError && typeof e.body?.title === 'string' && e.status < 500 ? e.body.title : padrao);

/**
 * Peça vista pela EQUIPE no celular: prévia como o cliente vê, editar (mesmo
 * depois de enviada), enviar/reenviar, apagar e a conversa com o cliente.
 */
export function DetalheEquipeMobile({ a, recarregar }: { a: AprovacaoDetalhe; recarregar: () => void }) {
  const router = useRouter();
  const { user } = useAuth();
  const [editando, setEditando] = useState(false);
  const [msg, setMsg] = useState<{ texto: string; tom: 'ok' | 'aviso' } | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [comentario, setComentario] = useState('');
  const [ampliada, setAmpliada] = useState<string | null>(null);
  const [apagar, setApagar] = useState(false);

  // Resultado do envio feito na tela "Nova peça" (ela redireciona para cá).
  useEffect(() => {
    try {
      const k = `khub:envio:${a.id}`;
      const v = sessionStorage.getItem(k);
      if (v) { setMsg(JSON.parse(v)); sessionStorage.removeItem(k); }
    } catch { /* armazenamento bloqueado: sem recado, a peça aparece igual */ }
  }, [a.id]);

  const enviar = async () => {
    setOcupado(true); setErro('');
    try {
      const r = await aprovacoes.enviar(a.id);
      setMsg(textoDoEnvio(r));
      window.dispatchEvent(new Event('khub:aprovacoes'));
      recarregar();
    } catch (e) {
      setErro(erroDe(e, 'Não foi possível enviar.'));
    } finally {
      setOcupado(false);
    }
  };

  const comentar = async () => {
    if (!comentario.trim()) return;
    setOcupado(true); setErro('');
    try { await aprovacoes.comentar(a.id, comentario); setComentario(''); recarregar(); } catch (e) { setErro(erroDe(e, 'Não foi possível comentar.')); } finally { setOcupado(false); }
  };

  const remover = async () => {
    setOcupado(true);
    try { await aprovacoes.remover(a.id); window.dispatchEvent(new Event('khub:aprovacoes')); router.replace('/m/aprovacoes'); } catch (e) { setErro(erroDe(e, 'Não foi possível apagar.')); setOcupado(false); }
  };

  if (editando) {
    return (
      <div>
        <Cabecalho titulo="Editar peça" sub={a.titulo} />
        <EditorPecaMobile
          inicial={a}
          onCancelar={() => setEditando(false)}
          onPronto={(r) => {
            setEditando(false);
            setMsg(r.envio ?? { tom: 'ok', texto: a.enviadaEm ? 'Salvo. O cliente já vê a versão atualizada (sem novo aviso).' : 'Rascunho salvo.' });
            recarregar();
          }}
        />
      </div>
    );
  }

  const aguardando = !!a.enviadaEm && a.status === 'pendente';
  const podeEnviar = a.status !== 'aprovado' && !aguardando;
  const editavel = a.status !== 'aprovado';

  return (
    <div className="pb-28">
      <Cabecalho
        titulo={a.titulo}
        voltar="/m/aprovacoes"
        sub={
          <span className="flex flex-wrap items-center gap-2 pt-1">
            {a.enviadaEm ? <StatusPill status={a.status} rotulos={ROTULO_STATUS_EQUIPE} /> : <span className="rounded-full bg-surface3 px-2.5 py-1 text-[11px] font-bold text-muted">Rascunho</span>}
            <span>{ROTULO_TIPO[a.tipo]}{a.versao > 1 ? ` · v${a.versao}` : ''}</span>
          </span>
        }
        acao={editavel ? (
          <button type="button" onClick={() => setEditando(true)} className="mt-1 flex h-10 items-center gap-1.5 rounded-full bg-surface2 px-4 text-sm font-bold active:scale-95"><Icon name="edit" size={15} /> Editar</button>
        ) : undefined}
      />

      {msg && <div className="mb-4"><p role="status" className={msg.tom === 'ok' ? 'rounded-2xl bg-success-soft p-3 text-sm font-semibold text-success' : 'rounded-2xl bg-warning-soft p-3 text-sm font-semibold text-warning'}>{msg.texto}</p></div>}

      <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted"><Icon name="eye" size={13} /> Como o cliente vê</p>
      <PreviaPost p={a} marca={user?.empresa || 'Cliente'} onAmpliar={setAmpliada} />
      <p className="mt-2 text-center text-xs text-muted">
        {a.enviadaEm ? `Enviada ${fmtRelativo(a.enviadaEm)}` : 'O cliente ainda não vê esta peça.'}
        {a.prazoEm && aguardando ? ` · responder até ${fmtDataHora(a.prazoEm)}` : ''}
      </p>

      <section className="my-5">
        <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-muted">Conversa com o cliente</h2>
        {a.comentarios.length === 0 ? (
          <p className="text-sm text-faint">Sem comentários ainda.</p>
        ) : (
          <ol className="space-y-3">
            {a.comentarios.map((c) => (
              <li key={c.id} className="rounded-2xl bg-surface2 p-3.5">
                <p className="text-[13px]"><strong>{c.autorNome || 'Alguém'}</strong> {c.acao && <span className="text-muted">{ROTULO_ACAO[c.acao]}{c.acao === 'reenviado' ? ` (v${c.versao})` : ''}</span>}<span className="text-faint"> · {fmtRelativo(c.createdAt)}</span></p>
                {c.texto && <p className="mt-1 whitespace-pre-wrap text-sm">{c.texto}</p>}
              </li>
            ))}
          </ol>
        )}
        <div className="mt-3 flex items-end gap-2">
          <textarea value={comentario} onChange={(e) => setComentario(e.target.value)} rows={1} maxLength={2000} placeholder="Responder ao cliente…" className="input min-h-[46px] flex-1 resize-none rounded-2xl py-3 text-[15px]" />
          <button type="button" aria-label="Enviar comentário" disabled={ocupado || !comentario.trim()} onClick={() => void comentar()} className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-2xl bg-brand text-[#0b0b0b] disabled:opacity-40"><Icon name="send" size={18} /></button>
        </div>
      </section>

      {erro && <div className="mb-3"><Aviso texto={erro} /></div>}
      <button type="button" onClick={() => setApagar(true)} className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-danger"><Icon name="trash" size={15} /> Apagar peça</button>

      <div className="fixed inset-x-0 z-30 border-t border-line bg-surface px-4 pt-3" style={{ bottom: 'calc(4.1rem + env(safe-area-inset-bottom))', paddingBottom: '0.75rem' }}>
        <div className="mx-auto flex max-w-md gap-2">
          {editavel && <BotaoGrande tom="neutro" className="flex-1" onClick={() => setEditando(true)}><Icon name="edit" size={17} /> Editar</BotaoGrande>}
          {podeEnviar ? (
            <BotaoGrande className="flex-[1.4]" disabled={ocupado} onClick={() => void enviar()}><Icon name="send" size={17} /> {ocupado ? 'Enviando…' : a.enviadaEm ? 'Enviar nova versão' : 'Enviar para aprovação'}</BotaoGrande>
          ) : (
            <span className="flex flex-[1.4] items-center justify-center rounded-2xl bg-surface2 px-3 text-center text-[13px] font-semibold text-muted">{a.status === 'aprovado' ? 'Aprovada pelo cliente' : 'Aguardando o cliente'}</span>
          )}
        </div>
      </div>

      <Folha aberta={apagar} onFechar={() => setApagar(false)} titulo="Apagar esta peça?">
        <p className="mb-4 text-sm text-muted">A peça, os arquivos e a conversa saem do KHUB{a.enviadaEm ? ' e somem do app do cliente' : ''}. Não dá para desfazer.</p>
        <div className="space-y-2">
          <BotaoGrande tom="perigo" disabled={ocupado} onClick={() => void remover()}>Apagar</BotaoGrande>
          <BotaoGrande tom="neutro" onClick={() => setApagar(false)}>Voltar</BotaoGrande>
        </div>
      </Folha>

      {ampliada && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black" role="dialog" aria-modal="true" aria-label="Imagem em tela cheia" onClick={() => setAmpliada(null)}>
          <ImagemProtegida src={urlArquivo(a.id, ampliada)} alt={a.titulo} className="max-h-full max-w-full object-contain" />
          <button type="button" aria-label="Fechar" className="absolute right-4 grid h-11 w-11 place-items-center rounded-full bg-white/15 text-white" style={{ top: 'calc(0.75rem + env(safe-area-inset-top))' }}><Icon name="close" size={22} /></button>
        </div>
      )}
    </div>
  );
}
