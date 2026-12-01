'use client';

import { useState } from 'react';
import { cx } from '@/components/ui';
import { Icon } from '@/components/icons';
import { ApiError } from '@/lib/api-error';
import { inbox, type AnexoMensagem } from '@/lib/inbox';

/**
 * Mídia que chegou só com o rótulo ("🎤 Áudio"): o arquivo não veio do
 * WhatsApp na hora. O botão pede ao KHUB para buscar de novo e, achando,
 * a bolha troca o rótulo pelo player/imagem.
 */
export function MidiaFaltando({ conversationId, messageId, rotulo, acao, claro, onCarregado }: {
  conversationId: string;
  messageId: string;
  rotulo: string;
  acao: string;
  claro: boolean;
  onCarregado: (anexo: AnexoMensagem) => void;
}) {
  const [estado, setEstado] = useState<'parado' | 'buscando' | 'erro'>('parado');
  const [erro, setErro] = useState('');

  const carregar = async () => {
    setEstado('buscando');
    setErro('');
    try {
      await inbox.recarregarMidia(conversationId, messageId);
      const t = await inbox.thread(conversationId);
      const m = t.mensagens.find((x) => x.id === messageId);
      if (m?.anexo) {
        onCarregado(m.anexo);
        return;
      }
      throw new Error('O arquivo foi buscado, mas não apareceu. Recarregue a conversa.');
    } catch (e) {
      setErro(e instanceof ApiError && e.status < 500 ? e.message : e instanceof ApiError ? 'Não foi possível falar com o WhatsApp agora. Tente de novo.' : (e as Error).message);
      setEstado('erro');
    }
  };

  return (
    <div className="min-w-[13rem]">
      <span className="block">{rotulo}</span>
      <button
        type="button"
        onClick={() => void carregar()}
        disabled={estado === 'buscando'}
        className={cx(
          'mt-1.5 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold disabled:opacity-60',
          claro ? 'bg-black/10 text-[var(--fg-1)] hover:bg-black/15 dark:bg-white/15 dark:hover:bg-white/20' : 'border border-line bg-[var(--fill-4)] text-[var(--fg-1)] hover:bg-[var(--fill-3)]',
        )}
      >
        <Icon name={estado === 'buscando' ? 'refresh' : 'download'} size={14} className={estado === 'buscando' ? 'animate-spin' : undefined} />
        {estado === 'buscando' ? 'Buscando no WhatsApp…' : estado === 'erro' ? 'Tentar de novo' : acao}
      </button>
      {estado === 'erro' && erro && <span role="alert" className="mt-1 block max-w-[16rem] text-[12px] leading-snug text-danger">{erro}</span>}
    </div>
  );
}
