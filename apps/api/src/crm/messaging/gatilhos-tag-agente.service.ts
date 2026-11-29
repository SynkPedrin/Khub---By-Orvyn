import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AtendimentoService } from './atendimento.service';
import { MessagesService } from './messages.service';
import { gatilhosDaTag, mensagemComNome, type GatilhoTag } from '../../common/gatilhos-tag-agente';

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

export interface ResultadoGatilhoTag {
  agenteId: string;
  gatilhoId: string;
  acao: GatilhoTag['acao'];
  feito: boolean;
  motivo?: string;
  mensagemEnviada?: boolean;
}

/**
 * Executa `config.gatilhosTag` dos agentes quando uma tag entra no contato
 * (evento `contact.tagged`, via fila de gatilhos). Ver common/gatilhos-tag-agente.ts.
 *
 * - transferir: só age se ESTE agente está atendendo a conversa (IA ligada);
 *   manda a mensagem configurada e entrega para a equipe.
 * - ativar_ia: liga o agente (respeita público por tag e status ativo); cria
 *   a conversa de WhatsApp se o contato tiver telefone e ainda não tiver uma.
 * Idempotente pela chave do evento: o mesmo evento entregue 2x não manda 2 mensagens.
 */
@Injectable()
export class GatilhosTagAgenteService {
  private readonly log = new Logger('GatilhosTagAgente');

  constructor(
    private readonly prisma: PrismaService,
    private readonly atendimento: AtendimentoService,
    private readonly mensagens: MessagesService,
  ) {}

  async aoTag(tenantId: string, contactId: string, tag: string, chaveEvento: string): Promise<ResultadoGatilhoTag[]> {
    if (!contactId || !tag) return [];
    const agentes = await this.prisma.withTenant(tenantId, (tx) =>
      tx.agent.findMany({ where: { status: { not: 'arquivado' } }, select: { id: true, nome: true, status: true, config: true } }),
    );
    const alvos = agentes.flatMap((a) => gatilhosDaTag(a.config, tag).map((g) => ({ agente: a, g })));
    if (!alvos.length) return [];

    const out: ResultadoGatilhoTag[] = [];
    for (const { agente, g } of alvos) {
      try {
        out.push(await this.executar(tenantId, contactId, agente, g, chaveEvento));
      } catch (e) {
        const motivo = (e as Error).message.slice(0, 200);
        this.log.warn(`gatilho de tag "${g.tag}" do agente ${agente.nome} falhou: ${motivo}`);
        out.push({ agenteId: agente.id, gatilhoId: g.id, acao: g.acao, feito: false, motivo });
      }
    }
    if (alvos.some(({ g }) => g.removerTag)) await this.removerTag(tenantId, contactId, tag);
    return out;
  }

  private async executar(tenantId: string, contactId: string, agente: { id: string; nome: string; status: string }, g: GatilhoTag, chaveEvento: string): Promise<ResultadoGatilhoTag> {
    const base = { agenteId: agente.id, gatilhoId: g.id, acao: g.acao };
    const { contato, conv } = await this.prisma.withTenant(tenantId, async (tx) => ({
      contato: await tx.contact.findUnique({ where: { id: contactId }, select: { nome: true, telefone: true, optedOutAt: true } }),
      conv: await tx.conversation.findFirst({ where: { contactId }, orderBy: { updatedAt: 'desc' }, select: { id: true, atendimento: true, agentId: true } }),
    }));
    if (!contato) return { ...base, feito: false, motivo: 'contato inexistente' };
    const texto = g.mensagem.trim() ? mensagemComNome(g.mensagem, contato.nome) : '';
    const autor = { tipo: 'ia' as const, agentId: agente.id };
    const enviar = async (conversationId: string) => {
      if (!texto || contato.optedOutAt) return false;
      const r = await this.mensagens.send(tenantId, conversationId, texto, `gtag:${chaveEvento}:${agente.id}:${g.id}`, undefined, autor);
      return r.status === 'sent';
    };

    if (g.acao === 'transferir') {
      if (!conv || conv.atendimento !== 'ia' || (conv.agentId && conv.agentId !== agente.id)) {
        return { ...base, feito: false, motivo: 'a IA deste agente não estava atendendo a conversa' };
      }
      // Avisa primeiro (ainda como o agente), depois entrega para a equipe.
      const mensagemEnviada = await enviar(conv.id);
      await this.atendimento.transferirParaHumano(tenantId, conv.id, `tag "${g.tag}" (gatilho do agente ${agente.nome})`, autor);
      this.log.log(`tag "${g.tag}": ${agente.nome} passou a conversa para a equipe`);
      return { ...base, feito: true, mensagemEnviada };
    }

    // ativar_ia
    if (agente.status !== 'ativo') return { ...base, feito: false, motivo: `agente ${agente.status}: ative o agente para a tag ligar a IA` };
    let conversationId = conv?.id ?? null;
    if (!conversationId) {
      if (!contato.telefone) return { ...base, feito: false, motivo: 'contato sem conversa e sem telefone' };
      const criada = await this.prisma.withTenant(tenantId, (tx) =>
        tx.conversation.create({ data: { tenantId, contactId, nome: contato.nome, canal: 'WhatsApp', atendimento: 'humano' }, select: { id: true } }),
      );
      conversationId = criada.id;
    }
    if (!(conv?.atendimento === 'ia' && conv.agentId === agente.id)) await this.atendimento.ativarIaSistema(tenantId, conversationId, agente.id);
    const mensagemEnviada = await enviar(conversationId);
    this.log.log(`tag "${g.tag}": ${agente.nome} ligado na conversa`);
    return { ...base, feito: true, mensagemEnviada };
  }

  private async removerTag(tenantId: string, contactId: string, tag: string) {
    await this.prisma.withTenant(tenantId, async (tx) => {
      const c = await tx.contact.findUnique({ where: { id: contactId }, select: { tags: true } });
      if (!c) return;
      const restantes = c.tags.filter((t) => norm(t) !== norm(tag));
      if (restantes.length !== c.tags.length) await tx.contact.update({ where: { id: contactId }, data: { tags: restantes } });
    });
  }
}
