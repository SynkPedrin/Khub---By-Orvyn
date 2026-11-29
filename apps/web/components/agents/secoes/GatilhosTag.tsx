'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { cx } from '@/components/ui';
import type { GatilhoTag } from '@/lib/agents';
import { BarraSalvar, Painel, Vazio } from '../kit';
import { useSecaoConfig, type SecaoProps } from '../editor';

const MODELOS: { titulo: string; descricao: string; g: Omit<GatilhoTag, 'id'> }[] = [
  {
    titulo: 'Pausar a IA e passar para a equipe',
    descricao: 'Ex.: a equipe coloca a tag "atendimento humano" e a IA sai da conversa na hora.',
    g: { tag: 'atendimento humano', acao: 'transferir', mensagem: 'Oi, {{nome}}! Vou te passar para a nossa equipe, em instantes alguém continua com você por aqui. 💜', removerTag: true, ativo: true },
  },
  {
    titulo: 'Ligar a IA para o lead novo',
    descricao: 'Ex.: a automação coloca a tag "lead ads" e a IA já puxa a conversa.',
    g: { tag: 'lead ads', acao: 'ativar_ia', mensagem: 'Oi, {{nome}}! Aqui é a Carol, do Instituto Bárbara Lopes. Vi que você se cadastrou no nosso anúncio, posso te ajudar a agendar sua avaliação?', removerTag: false, ativo: true },
  },
];

const novoId = () => `gt_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/**
 * "Quando colocarem a tag X no contato": o agente age NA HORA (sem esperar o
 * contato escrever). Executado no servidor pelo evento de tag
 * (crm/messaging/gatilhos-tag-agente.service.ts).
 */
export function GatilhosTag({ agente, onAtualizado }: SecaoProps) {
  const r = useSecaoConfig(agente, 'gatilhosTag', onAtualizado);
  const lista = r.rascunho ?? [];
  const [aberto, setAberto] = useState<string | null>(null);
  const atualizar = (id: string, patch: Partial<GatilhoTag>) => r.setRascunho(lista.map((g) => (g.id === id ? { ...g, ...patch } : g)));
  const adicionar = (base: Omit<GatilhoTag, 'id'>) => {
    const g = { ...base, id: novoId() };
    r.setRascunho([...lista, g]);
    setAberto(g.id);
  };
  const repetidas = new Set(lista.filter((g, i) => lista.findIndex((x) => x.tag.trim().toLowerCase() === g.tag.trim().toLowerCase() && x.acao === g.acao) !== i).map((g) => g.id));

  return (
    <Painel
      titulo="Gatilhos por tag"
      descricao="Quando a equipe, uma automação ou a própria IA colocar a tag no contato, o agente age na hora: pausa a IA e passa para a equipe, ou liga a IA, e manda a mensagem que você escrever."
      acao={<button className="btn btn-soft btn-sm" onClick={() => adicionar({ tag: '', acao: 'transferir', mensagem: '', removerTag: false, ativo: true })} disabled={lista.length >= 20}><Icon name="plus" size={14} /> Novo gatilho</button>}
    >
      {lista.length === 0 ? (
        <div className="space-y-3">
          <Vazio icone="tag" titulo="Nenhum gatilho por tag" descricao="Comece por um modelo e ajuste a tag e a mensagem." />
          <div className="grid gap-2 sm:grid-cols-2">
            {MODELOS.map((m) => (
              <button key={m.titulo} type="button" onClick={() => adicionar(m.g)} className="rounded-xl border border-line p-3 text-left transition hover:border-brand-border hover:bg-surface2">
                <p className="text-[14px] font-semibold text-fg">{m.titulo}</p>
                <p className="mt-1 text-xs text-muted">{m.descricao}</p>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {lista.map((g) => {
            const aberta = aberto === g.id;
            const semTag = !g.tag.trim();
            return (
              <li key={g.id} className={cx('rounded-xl border border-line', !g.ativo && 'opacity-70')}>
                <div className="flex flex-wrap items-center gap-2 px-3.5 py-3">
                  <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setAberto(aberta ? null : g.id)} aria-expanded={aberta}>
                    <Icon name={aberta ? 'minus' : 'plus'} size={13} />
                    <span className="truncate text-[14px] font-medium text-fg">
                      Tag <span className="rounded-md bg-surface2 px-1.5 py-0.5 font-mono text-[13px]">{g.tag.trim() || '…'}</span> → {g.acao === 'transferir' ? 'pausar IA e passar para a equipe' : 'ligar a IA'}
                    </span>
                  </button>
                  {g.mensagem.trim() && <span className="text-xs text-muted">com mensagem</span>}
                  <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" className="checkbox" checked={g.ativo} onChange={(e) => atualizar(g.id, { ativo: e.target.checked })} /> Ativo</label>
                  <button className="btn btn-ghost btn-icon btn-sm" aria-label="Remover gatilho" onClick={() => r.setRascunho(lista.filter((x) => x.id !== g.id))}><Icon name="trash" size={13} /></button>
                </div>
                {aberta && (
                  <div className="space-y-4 border-t border-line px-3.5 py-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block text-[13px] font-semibold text-fg">Quando colocarem a tag</span>
                        <input className={cx('input', semTag && 'border-warning')} maxLength={40} value={g.tag} onChange={(e) => atualizar(g.id, { tag: e.target.value })} placeholder="Ex.: atendimento humano" />
                        <span className="mt-1 block text-xs text-muted">Sem diferença de maiúscula ou acento.</span>
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[13px] font-semibold text-fg">O agente</span>
                        <select className="select" value={g.acao} onChange={(e) => atualizar(g.id, { acao: e.target.value as GatilhoTag['acao'] })}>
                          <option value="transferir">Pausa a IA e passa para a equipe</option>
                          <option value="ativar_ia">Liga a IA na conversa</option>
                        </select>
                        <span className="mt-1 block text-xs text-muted">
                          {g.acao === 'transferir' ? 'Só age se esta IA estiver atendendo a conversa naquele momento.' : 'Se o contato ainda não tiver conversa (formulário, Lead Ads, planilha), a conversa de WhatsApp é criada.'}
                        </span>
                      </label>
                    </div>
                    <label className="block">
                      <span className="mb-1 block text-[13px] font-semibold text-fg">Mensagem para o contato (opcional)</span>
                      <textarea className="textarea min-h-[84px] w-full" maxLength={1000} value={g.mensagem} onChange={(e) => atualizar(g.id, { mensagem: e.target.value })} placeholder={g.acao === 'transferir' ? 'Ex.: Oi, {{nome}}! Vou te passar para a nossa equipe, já já alguém te responde.' : 'Ex.: Oi, {{nome}}! Aqui é a Carol. Posso te ajudar a agendar sua avaliação?'} />
                      <span className="mt-1 block text-xs text-muted">Sai na hora, como mensagem do agente. {'{{nome}}'} vira o primeiro nome. Vazio = só muda o atendimento, sem mensagem. Contato em “não perturbe” não recebe.</span>
                    </label>
                    <label className="flex items-center gap-2 text-[13px] text-muted">
                      <input type="checkbox" className="checkbox" checked={g.removerTag} onChange={(e) => atualizar(g.id, { removerTag: e.target.checked })} />
                      Tirar a tag depois de agir (assim ela pode ser usada de novo no futuro)
                    </label>
                    {semTag && <p className="text-xs text-warning">Escreva a tag: sem ela o gatilho não é salvo.</p>}
                    {repetidas.has(g.id) && <p className="text-xs text-warning">Já existe outro gatilho com esta tag e a mesma ação: os dois vão agir.</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted">
        Dica: o lead pediu para falar com alguém? Junte este gatilho a uma regra de conduta “SE mensagem contém ‘atendente|pessoa|humano’ ENTÃO adicionar a tag ‘atendimento humano’”. A IA coloca a tag e o gatilho cuida da mensagem e da transferência.
      </p>
      <BarraSalvar sujo={r.sujo} salvando={r.salvando} onSalvar={r.salvar} onDescartar={r.descartar} />
    </Painel>
  );
}
