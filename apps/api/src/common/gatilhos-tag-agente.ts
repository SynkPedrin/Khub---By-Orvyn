import { z } from 'zod';

/**
 * GATILHOS POR TAG DO AGENTE (config.gatilhosTag)
 * ===============================================
 * "Quando colocarem a tag X no contato → o agente faz Y e manda a mensagem Z",
 * NA HORA em que a tag entra (equipe, automação, importação ou o próprio
 * agente), sem esperar o contato escrever.
 *
 *   transferir → desliga a IA nesta conversa e entrega para a equipe
 *   ativar_ia  → liga este agente na conversa do contato
 *
 * Fica em `common` porque o agente valida a configuração (agents) e quem
 * executa no evento de tag é o CRM — nenhum dos dois importa o outro.
 */
export const ACOES_GATILHO_TAG = ['transferir', 'ativar_ia'] as const;
export type AcaoGatilhoTag = (typeof ACOES_GATILHO_TAG)[number];

export const gatilhoTagSchema = z
  .object({
    id: z.string().min(1).max(40),
    tag: z.string().trim().min(1).max(40),
    acao: z.enum(ACOES_GATILHO_TAG).default('transferir'),
    /** Mensagem ao contato no momento da ação (vazio = nenhuma). Aceita {{nome}}. */
    mensagem: z.string().max(1000).default(''),
    /** Tira a tag depois de agir: a mesma tag pode acionar de novo no futuro. */
    removerTag: z.boolean().default(false),
    ativo: z.boolean().default(true),
  })
  .strict();
export type GatilhoTag = z.infer<typeof gatilhoTagSchema>;

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/** Gatilhos ATIVOS do agente para a tag (sem diferenciar maiúscula/acento). Config inválida = nenhum. */
export function gatilhosDaTag(config: unknown, tag: string): GatilhoTag[] {
  if (!config || typeof config !== 'object') return [];
  const lista = (config as Record<string, unknown>).gatilhosTag;
  if (!Array.isArray(lista)) return [];
  const alvo = norm(tag);
  const out: GatilhoTag[] = [];
  for (const bruto of lista) {
    const r = gatilhoTagSchema.safeParse(bruto);
    if (r.success && r.data.ativo && norm(r.data.tag) === alvo) out.push(r.data);
  }
  return out;
}

/** `{{nome}}`/`{{primeiro_nome}}` → primeiro nome do contato (nome que é só telefone vira vazio). */
export function mensagemComNome(texto: string, nomeContato: string | null | undefined): string {
  const primeiro = (nomeContato ?? '').trim().split(/\s+/)[0] ?? '';
  const nome = !primeiro || /^[+\d()\s-]+$/.test(primeiro) ? '' : primeiro.charAt(0).toUpperCase() + primeiro.slice(1).toLowerCase();
  return texto
    .replace(/\{\{\s*(primeiro_nome|nome|contato\.primeiroNome|contato\.nome)\s*\}\}/gi, nome)
    .replace(/[ \t]+([,.!?])/g, '$1')
    .replace(/,\s*!/g, '!')
    .trim();
}
