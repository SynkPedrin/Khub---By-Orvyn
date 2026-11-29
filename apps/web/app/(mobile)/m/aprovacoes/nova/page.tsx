'use client';

import { useRouter } from 'next/navigation';
import { Cabecalho } from '@/components/mobile/ui';
import { EditorPecaMobile } from '@/components/aprovacoes/EditorPecaMobile';

/** Nova peça pelo celular (master/equipe da agência), na subconta aberta. */
export default function NovaPecaMobile() {
  const router = useRouter();
  return (
    <div>
      <Cabecalho titulo="Nova peça" voltar="/m/aprovacoes" sub="Foto da galeria ou da câmera, legenda e envio para o cliente aprovar." />
      <EditorPecaMobile
        onPronto={(r) => {
          try { if (r.envio) sessionStorage.setItem(`khub:envio:${r.id}`, JSON.stringify(r.envio)); } catch { /* sem armazenamento: só perde o recado */ }
          router.replace(`/m/aprovacoes/${r.id}`);
        }}
      />
    </div>
  );
}
