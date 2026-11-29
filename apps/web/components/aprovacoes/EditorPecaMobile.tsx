'use client';

import { useRef, useState } from 'react';
import { Icon } from '../icons';
import { cx } from '../ui';
import { Aviso, BotaoGrande, ImagemProtegida } from '../mobile/ui';
import { ApiError } from '@/lib/api-error';
import { aprovacoes, prepararArquivo, ROTULO_TIPO, textoDoEnvio, urlArquivo, type AprovacaoDetalhe, type DadosAprovacao, type TipoAprovacao } from '@/lib/aprovacoes';

const CANAIS = ['Instagram', 'Facebook', 'TikTok', 'YouTube', 'LinkedIn', 'WhatsApp', 'Site', 'Anúncio'];
const paraInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
const deInput = (v: string) => (v ? new Date(v).toISOString() : null);
const erroDe = (e: unknown, padrao: string) => (e instanceof ApiError && typeof e.body?.title === 'string' && e.status < 500 ? e.body.title : e instanceof Error && !(e instanceof ApiError) ? e.message : padrao);

export interface ResultadoEditor { id: string; envio?: { texto: string; tom: 'ok' | 'aviso' } }

/**
 * Criar/editar peça pelo celular (master/equipe). Foto da galeria ou da câmera
 * (comprimida antes de subir), legenda, roteiro, link e datas. Peça nova só
 * vira registro ao salvar; os arquivos escolhidos antes sobem logo depois.
 * Peça já enviada: salvar atualiza o que o cliente vê, sem novo aviso.
 */
export function EditorPecaMobile({ inicial, onPronto, onCancelar }: { inicial?: AprovacaoDetalhe | null; onPronto: (r: ResultadoEditor) => void; onCancelar?: () => void }) {
  const [form, setForm] = useState({
    tipo: (inicial?.tipo ?? 'arte') as TipoAprovacao,
    titulo: inicial?.titulo ?? '',
    canal: inicial?.canal ?? 'Instagram',
    legenda: inicial?.legenda ?? '',
    conteudo: inicial?.conteudo ?? '',
    linkExterno: inicial?.linkExterno ?? '',
    descricao: inicial?.descricao ?? '',
    publicarEm: paraInput(inicial?.publicarEm ?? null),
    prazoEm: paraInput(inicial?.prazoEm ?? null),
  });
  const [arquivos, setArquivos] = useState(inicial?.arquivos ?? []);
  const [novos, setNovos] = useState<{ file: File; url: string }[]>([]);
  const [ocupado, setOcupado] = useState<'salvar' | 'enviar' | 'arquivo' | null>(null);
  const [erro, setErro] = useState('');
  const fotoRef = useRef<HTMLInputElement>(null);
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  const enviada = !!inicial?.enviadaEm;
  const aguardando = enviada && inicial?.status === 'pendente';

  const dados = (): DadosAprovacao => ({
    tipo: form.tipo,
    titulo: form.titulo.trim(),
    canal: form.canal || null,
    legenda: form.legenda,
    conteudo: form.conteudo,
    linkExterno: form.linkExterno.trim() || null,
    descricao: form.descricao,
    publicarEm: deInput(form.publicarEm),
    prazoEm: deInput(form.prazoEm),
  });

  const escolher = async (files: FileList | null) => {
    if (!files?.length) return;
    setErro('');
    if (!inicial) {
      setNovos((n) => [...n, ...Array.from(files).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
    } else {
      setOcupado('arquivo');
      for (const f of Array.from(files)) {
        try {
          const a = await aprovacoes.anexar(inicial.id, await prepararArquivo(f));
          setArquivos((l) => [...l, a]);
        } catch (e) {
          setErro(erroDe(e, `Não foi possível enviar ${f.name}.`));
        }
      }
      setOcupado(null);
    }
    if (fotoRef.current) fotoRef.current.value = '';
  };

  const removerExistente = async (id: string) => {
    if (!inicial) return;
    try { await aprovacoes.removerArquivo(inicial.id, id); setArquivos((l) => l.filter((a) => a.id !== id)); } catch (e) { setErro(erroDe(e, 'Não foi possível remover.')); }
  };

  /** Salva (cria ou atualiza) e sobe os arquivos pendentes. Devolve o id. */
  const salvar = async (): Promise<string | null> => {
    if (!form.titulo.trim()) { setErro('Dê um título para a peça.'); return null; }
    let id = inicial?.id ?? null;
    if (id) await aprovacoes.atualizar(id, dados());
    else id = (await aprovacoes.criar(dados())).id;
    for (const n of novos) await aprovacoes.anexar(id, await prepararArquivo(n.file));
    setNovos([]);
    return id;
  };

  const agir = async (enviar: boolean) => {
    setOcupado(enviar ? 'enviar' : 'salvar'); setErro('');
    try {
      const id = await salvar();
      if (!id) return;
      if (enviar) {
        const r = await aprovacoes.enviar(id);
        window.dispatchEvent(new Event('khub:aprovacoes'));
        onPronto({ id, envio: textoDoEnvio(r) });
      } else {
        onPronto({ id });
      }
    } catch (e) {
      setErro(erroDe(e, 'Não foi possível salvar. Verifique a internet e tente de novo.'));
    } finally {
      setOcupado(null);
    }
  };

  const vazio = arquivos.length + novos.length === 0 && !form.linkExterno.trim() && !form.conteudo.trim() && !form.legenda.trim() && !form.descricao.trim();
  const podeEnviar = !aguardando && inicial?.status !== 'aprovado';

  return (
    <div className="space-y-4 pb-36">
      {enviada && (
        <p className="flex gap-2 rounded-2xl bg-info-soft p-3 text-[13px] text-info">
          <Icon name="info" size={16} className="mt-0.5 shrink-0" />
          O cliente já recebeu esta peça. Salvar atualiza o que ele vê na hora, sem novo aviso (a mudança fica no histórico).
        </p>
      )}

      <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Tipo de peça">
        {(['arte', 'roteiro', 'video', 'outro'] as TipoAprovacao[]).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={form.tipo === t} onClick={() => set({ tipo: t })} className={cx('h-10 rounded-xl text-sm font-bold', form.tipo === t ? 'bg-fg text-bg' : 'bg-surface2 text-muted')}>{ROTULO_TIPO[t]}</button>
        ))}
      </div>

      <Campo rotulo="Título">
        <input className="input h-12 w-full rounded-2xl text-[15px]" value={form.titulo} maxLength={200} onChange={(e) => set({ titulo: e.target.value })} placeholder="Ex.: Post Black Friday" />
      </Campo>

      {form.tipo !== 'roteiro' && (
        <Campo rotulo={form.tipo === 'arte' ? 'Arte (fotos ou PDF)' : 'Arquivos (opcional)'}>
          <div className="grid grid-cols-3 gap-2">
            {arquivos.map((a) => (
              <div key={a.id} className="relative aspect-square overflow-hidden rounded-2xl bg-surface2">
                {a.mime.startsWith('image/') && inicial ? <ImagemProtegida src={urlArquivo(inicial.id, a.id)} alt={a.nome} className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center p-2 text-center text-[11px] text-muted"><Icon name="file" size={22} />{a.nome}</span>}
                <button type="button" aria-label={`Remover ${a.nome}`} onClick={() => void removerExistente(a.id)} className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full bg-black/70 text-white"><Icon name="close" size={13} /></button>
              </div>
            ))}
            {novos.map((n, k) => (
              <div key={n.url} className="relative aspect-square overflow-hidden rounded-2xl bg-surface2">
                {/* eslint-disable-next-line @next/next/no-img-element -- prévia local do arquivo escolhido */}
                {n.file.type.startsWith('image/') ? <img src={n.url} alt={n.file.name} className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center p-2 text-center text-[11px] text-muted"><Icon name="file" size={22} />{n.file.name}</span>}
                <button type="button" aria-label={`Remover ${n.file.name}`} onClick={() => setNovos((l) => l.filter((_, i) => i !== k))} className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full bg-black/70 text-white"><Icon name="close" size={13} /></button>
              </div>
            ))}
            <button type="button" onClick={() => fotoRef.current?.click()} disabled={ocupado === 'arquivo'} className="grid aspect-square place-items-center rounded-2xl border-2 border-dashed border-line-strong text-muted active:scale-95">
              <span className="flex flex-col items-center gap-1 text-[12px] font-semibold">{ocupado === 'arquivo' ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-muted border-t-transparent" /> : <Icon name="plus" size={22} />}{ocupado === 'arquivo' ? 'Enviando' : 'Foto ou PDF'}</span>
            </button>
          </div>
          <input ref={fotoRef} type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={(e) => void escolher(e.target.files)} />
        </Campo>
      )}

      {(form.tipo === 'roteiro' || form.tipo === 'outro') && (
        <Campo rotulo={form.tipo === 'roteiro' ? 'Roteiro' : 'Texto'}>
          <textarea className="input min-h-[200px] w-full rounded-2xl text-[15px] leading-relaxed" value={form.conteudo} maxLength={20000} onChange={(e) => set({ conteudo: e.target.value })} placeholder={'CENA 1 — Abertura\nFala: "..."'} />
        </Campo>
      )}
      {form.tipo !== 'roteiro' && (
        <Campo rotulo="Legenda">
          <textarea className="input min-h-[110px] w-full rounded-2xl text-[15px]" value={form.legenda} maxLength={5000} onChange={(e) => set({ legenda: e.target.value })} placeholder="Texto que vai junto do post" />
        </Campo>
      )}
      {form.tipo !== 'roteiro' && (
        <Campo rotulo={form.tipo === 'video' ? 'Link do vídeo' : 'Link (Canva, Drive…) — opcional'}>
          <input className="input h-12 w-full rounded-2xl text-[15px]" inputMode="url" value={form.linkExterno} maxLength={1000} onChange={(e) => set({ linkExterno: e.target.value })} placeholder="https://" />
        </Campo>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo="Canal">
          <select className="input h-12 w-full rounded-2xl text-[15px]" value={form.canal ?? ''} onChange={(e) => set({ canal: e.target.value })}>
            <option value="">—</option>
            {CANAIS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Prazo de resposta">
          <input type="datetime-local" className="input h-12 w-full rounded-2xl text-[14px]" value={form.prazoEm} onChange={(e) => set({ prazoEm: e.target.value })} />
        </Campo>
      </div>
      <Campo rotulo="Publicação prevista (opcional)">
        <input type="datetime-local" className="input h-12 w-full rounded-2xl text-[14px]" value={form.publicarEm} onChange={(e) => set({ publicarEm: e.target.value })} />
      </Campo>
      <Campo rotulo="Observação para o cliente (opcional)">
        <textarea className="input min-h-[70px] w-full rounded-2xl text-[15px]" value={form.descricao} maxLength={2000} onChange={(e) => set({ descricao: e.target.value })} />
      </Campo>

      {erro && <Aviso texto={erro} />}

      <div className="fixed inset-x-0 z-30 border-t border-line bg-surface px-4 pt-3" style={{ bottom: 'calc(4.1rem + env(safe-area-inset-bottom))', paddingBottom: '0.75rem' }}>
        <div className="mx-auto flex max-w-md gap-2">
          {onCancelar && <BotaoGrande tom="neutro" className="w-auto flex-none px-4" onClick={onCancelar} aria-label="Cancelar"><Icon name="close" size={18} /></BotaoGrande>}
          <BotaoGrande tom="neutro" className="flex-1" disabled={!!ocupado} onClick={() => void agir(false)}>{ocupado === 'salvar' ? 'Salvando…' : enviada ? 'Salvar' : 'Rascunho'}</BotaoGrande>
          {podeEnviar && (
            <BotaoGrande className="flex-[1.4]" disabled={!!ocupado || vazio} onClick={() => void agir(true)}>
              <Icon name="send" size={17} /> {ocupado === 'enviar' ? 'Enviando…' : enviada ? 'Nova versão' : 'Enviar'}
            </BotaoGrande>
          )}
        </div>
        {podeEnviar && vazio && <p className="mx-auto mt-1.5 max-w-md text-center text-[11px] text-warning">Anexe a arte, um link ou o texto para poder enviar.</p>}
      </div>
    </div>
  );
}

/** Grupo com rótulo. Não é `<label>`: a grade de fotos tem botões, e um toque no vazio acionaria o primeiro. */
function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={rotulo}>
      <span className="mb-1.5 block text-[13px] font-semibold text-muted">{rotulo}</span>
      {children}
    </div>
  );
}
