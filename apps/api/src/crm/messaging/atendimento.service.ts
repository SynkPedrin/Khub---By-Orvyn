import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AtendimentoConversa } from '@khub/types';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainEventsService } from '../../events/domain-events.service';
import { modoDoAgente } from '../../common/modo-agente';
import { contatoNoPublico, publicoDoAgente } from '../../common/publico-agente';
import { PushService } from '../../push/push.service';

type Tx = Prisma.TransactionClient;

/** Quem fez a mudança de atendimento — vai para o audit_log. */
export type AtorAtendimento = { tipo: 'humano'; identityId: string } | { tipo: 'ia'; agentId: string | null } | { tipo: 'sistema' };

/** Papéis que podem receber conversa (viewer só lê). */
const PAPEIS_ATENDENTES = ['owner', 'admin', 'manager', 'member'];

export interface EstadoAtendimento {
  id: string;
  atendimento: AtendimentoConversa;
  agentId: string | null;
  assigneeId: string | null;
  handoffMotivo: string | null;
}

/**
 * Estado de atendimento da conversa (RV-06 · ADR-0030).
 *
 * Dono ÚNICO de "quem responde agora": IA (um agente) ou humano (um
 * responsável). Inbox, runtime do agente e o envio manual passam por aqui —
 * assim a regra de transferência e a distribuição existem em um lugar só.
 *
 * Fronteira: o CRM lê a tabela `agents` só para decidir ROTEAMENTO (há agente
 * padrão ativo? o agente pedido existe e está ativo?). Configurar agente é
 * do módulo `agents`, que depende do CRM — nunca o contrário.
 */
@Injectable()
export class AtendimentoService {
  private readonly log = new Logger('Atendimento');

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventos: DomainEventsService,
      @Optional() private readonly push?: PushService,
  ) {}

  /** Conversa nova: nasce com a IA se houver agente padrão ativo para o canal. */
  async estadoInicial(tx: Tx, canal: string, tagsDoContato: readonly string[] | null = null): Promise<{ atendimento: AtendimentoConversa; agentId: string | null }> {
    const padrao = await tx.agent.findFirst({
      where: { padrao: true, status: 'ativo', canais: { has: canal } },
      select: { id: true, config: true },
    });
    // Modo sugestivo (ADR-0048): a conversa nasce com humano; a IA só entra
    // quando uma automação ("Ativar IA") ou alguém na conversa a ativar.
    if (!padrao || modoDoAgente(padrao.config) === 'sugestivo') return { atendimento: 'humano', agentId: null };
    // Público por tag (ADR-0059): contato sem a tag nasce com a equipe.
    if (!contatoNoPublico(tagsDoContato, publicoDoAgente(padrao.config))) return { atendimento: 'humano', agentId: null };
    return { atendimento: 'ia', agentId: padrao.id };
  }

  /**
   * A equipe respondeu PELO CELULAR (mensagem do próprio número, fora do KHUB)
   * numa conversa que estava com a IA: a IA sai na hora, senão a secretária e a
   * IA respondiam o mesmo paciente (piloto automático, 29/11). Sem responsável
   * (não sabemos quem digitou), com motivo gravado: o piloto automático não
   * puxa de volta (só assume conversa sem motivo) e "Devolver para a IA" funciona.
   */
  async aoEquipeResponderPeloCelular(tx: Tx, tenantId: string, conversationId: string): Promise<EstadoAtendimento | null> {
    const conv = await tx.conversation.findUnique({ where: { id: conversationId }, select: { atendimento: true } });
    if (!conv || conv.atendimento !== 'ia') return null;
    return this.gravar(tx, tenantId, conversationId, { atendimento: 'humano', handoffMotivo: 'equipe respondeu pelo celular', handoffAt: new Date() }, { tipo: 'sistema' }, 'atendimento.celular_assumiu');
  }

  /**
   * Humano enviou mensagem manualmente numa conversa da IA: ele assumiu.
   * Roda DENTRO da transação do envio, para não existir janela em que a IA
   * responde por cima do humano.
   */
  async aoHumanoEnviar(tx: Tx, tenantId: string, conversationId: string, identityId: string): Promise<EstadoAtendimento | null> {
    const conv = await tx.conversation.findUnique({ where: { id: conversationId }, select: { atendimento: true, assigneeId: true } });
    if (!conv || (conv.atendimento === 'humano' && conv.assigneeId)) return null;
    const estado = await this.gravar(tx, tenantId, conversationId, {
      atendimento: 'humano',
      assigneeId: conv.assigneeId ?? identityId,
      handoffMotivo: conv.atendimento === 'ia' ? 'humano assumiu ao responder' : null,
      handoffAt: conv.atendimento === 'ia' ? new Date() : undefined,
    }, { tipo: 'humano', identityId }, 'conversa.assumida');
    return estado;
  }

  /** "Assumir conversa" no Inbox. */
  async assumir(tenantId: string, conversationId: string, identityId: string): Promise<EstadoAtendimento> {
    const estado = await this.prisma.withTenant(tenantId, async (tx) => {
      await this.exigirConversa(tx, conversationId);
      return this.gravar(tx, tenantId, conversationId, { atendimento: 'humano', assigneeId: identityId, handoffMotivo: 'assumida manualmente', handoffAt: new Date() }, { tipo: 'humano', identityId }, 'conversa.assumida');
    });
    this.publicar(tenantId, estado);
    return estado;
  }

  /** Atribuir a um membro específico (continua com humano). */
  async atribuir(tenantId: string, conversationId: string, assigneeId: string, actorId: string): Promise<EstadoAtendimento> {
    const estado = await this.prisma.withTenant(tenantId, async (tx) => {
      await this.exigirConversa(tx, conversationId);
      const membro = await tx.user.findFirst({ where: { identityId: assigneeId, role: { in: PAPEIS_ATENDENTES } }, select: { identityId: true } });
      if (!membro) throw new BadRequestException('responsável não é atendente desta conta');
      return this.gravar(tx, tenantId, conversationId, { atendimento: 'humano', assigneeId }, { tipo: 'humano', identityId: actorId }, 'conversa.atribuida');
    });
    this.publicar(tenantId, estado);
    return estado;
  }

  /** Devolver para a IA: o agente pedido (ou o padrão) precisa estar ativo. */
  async devolverParaIa(tenantId: string, conversationId: string, actorId: string, agentId?: string): Promise<EstadoAtendimento> {
    const estado = await this.prisma.withTenant(tenantId, async (tx) => {
      await this.exigirConversa(tx, conversationId);
      const agente = await tx.agent.findFirst({
        where: agentId ? { id: agentId, status: 'ativo' } : { padrao: true, status: 'ativo' },
        select: { id: true },
      });
      if (!agente) throw new BadRequestException(agentId ? 'agente inexistente ou não está ativo' : 'não há agente padrão ativo — escolha um agente');
      return this.gravar(tx, tenantId, conversationId, { atendimento: 'ia', agentId: agente.id, assigneeId: null, handoffMotivo: null, handoffAt: null }, { tipo: 'humano', identityId: actorId }, 'conversa.devolvida_ia');
    });
    this.publicar(tenantId, estado);
    return estado;
  }

  /**
   * Nó de automação "Ativar IA": liga o agente na conversa em nome do sistema.
   * Mesmas regras do `devolverParaIa`, mas o agente precisa atender o CANAL da
   * conversa e o autor registrado é `sistema` (não um humano).
   */
  async ativarIaSistema(tenantId: string, conversationId: string, agentId?: string): Promise<EstadoAtendimento> {
    const estado = await this.prisma.withTenant(tenantId, async (tx) => {
      const conv = await tx.conversation.findUnique({ where: { id: conversationId }, select: { id: true, canal: true, contactId: true } });
      if (!conv) throw new NotFoundException('conversa inexistente');
      const agente = await tx.agent.findFirst({
        where: agentId
          ? { id: agentId, status: 'ativo', canais: { has: conv.canal } }
          : { padrao: true, status: 'ativo', canais: { has: conv.canal } },
        select: { id: true, config: true },
      });
      if (!agente) throw new BadRequestException(agentId ? 'agente inexistente, inativo ou não atende este canal' : 'não há agente padrão ativo para este canal');
      // Público por tag (ADR-0059): a automação não liga a IA para contato sem a tag.
      const publico = publicoDoAgente(agente.config);
      if (publico.length) {
        const contato = conv.contactId ? await tx.contact.findUnique({ where: { id: conv.contactId }, select: { tags: true } }) : null;
        if (!contatoNoPublico(contato?.tags, publico)) throw new BadRequestException(`contato fora do público do agente (precisa de uma destas tags: ${publico.join(', ')})`);
      }
      return this.gravar(tx, tenantId, conversationId, { atendimento: 'ia', agentId: agente.id, assigneeId: null, handoffMotivo: null, handoffAt: null }, { tipo: 'sistema' }, 'conversa.devolvida_ia');
    });
    this.publicar(tenantId, estado);
    return estado;
  }

  /**
   * IA → humano. Chamado pelo runtime do agente (pedido do modelo, recusa,
   * limite, erro, falta de credencial). Se ninguém é responsável, distribui
   * para o atendente com MENOS conversas humanas abertas — o lead nunca fica
   * sem dono.
   */
  async transferirParaHumano(tenantId: string, conversationId: string, motivo: string, ator: AtorAtendimento): Promise<EstadoAtendimento> {
    const estado = await this.prisma.withTenant(tenantId, async (tx) => {
      const conv = await this.exigirConversa(tx, conversationId);
      const assigneeId = conv.assigneeId ?? (await this.escolherResponsavel(tx));
      return this.gravar(tx, tenantId, conversationId, { atendimento: 'humano', assigneeId, handoffMotivo: motivo.slice(0, 300), handoffAt: new Date() }, ator, 'conversa.transferida');
    });
    this.publicar(tenantId, estado);
    // A IA/sistema passou para a equipe: avisa no celular (quem transferiu à mão já sabe).
    if (ator.tipo !== 'humano' && this.push) {
      void this.prisma.withTenant(tenantId, (tx) => tx.conversation.findUnique({ where: { id: conversationId }, select: { nome: true, contact: { select: { nome: true } } } }))
        .then((c) => this.push!.enviar(tenantId, null, { titulo: `Atender: ${c?.contact?.nome || c?.nome || 'contato'}`, corpo: `A IA passou a conversa para a equipe — ${motivo}`.slice(0, 160), url: `/m/conversas/${conversationId}`, tag: `conv-${conversationId}` }))
        .catch((e: Error) => this.log.warn(`aviso de transferência falhou: ${e.message}`));
    }
    return estado;
  }

  /** Atendentes da conta com a carga atual (para o seletor de responsável). */
  async atendentes(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const membros = await tx.user.findMany({
        where: { identityId: { not: null }, role: { in: PAPEIS_ATENDENTES } },
        select: { identityId: true, nome: true, email: true, role: true },
        orderBy: { nome: 'asc' },
      });
      const cargas = await this.cargas(tx);
      return membros.map((m) => ({ identityId: m.identityId!, nome: m.nome, email: m.email, role: m.role, abertas: cargas.get(m.identityId!) ?? 0 }));
    });
  }

  /**
   * Distribuição: menor carga de conversas humanas abertas; empate decide
   * pelo identityId (determinístico — o mesmo cenário dá sempre o mesmo dono).
   * Sem atendente cadastrado → null (a conversa fica na fila "sem responsável").
   */
  async escolherResponsavel(tx: Tx): Promise<string | null> {
    const membros = await tx.user.findMany({ where: { identityId: { not: null }, role: { in: PAPEIS_ATENDENTES } }, select: { identityId: true } });
    if (!membros.length) return null;
    const cargas = await this.cargas(tx);
    const ordenados = membros
      .map((m) => ({ id: m.identityId!, carga: cargas.get(m.identityId!) ?? 0 }))
      .sort((a, b) => a.carga - b.carga || a.id.localeCompare(b.id));
    return ordenados[0].id;
  }

  private async cargas(tx: Tx): Promise<Map<string, number>> {
    const linhas = await tx.conversation.groupBy({
      by: ['assigneeId'],
      where: { atendimento: 'humano', status: 'aberta', assigneeId: { not: null } },
      _count: { _all: true },
    });
    return new Map(linhas.map((l) => [l.assigneeId!, l._count._all]));
  }

  private async exigirConversa(tx: Tx, conversationId: string) {
    const conv = await tx.conversation.findUnique({ where: { id: conversationId }, select: { id: true, assigneeId: true } });
    if (!conv) throw new NotFoundException('conversa inexistente');
    return conv;
  }

  private async gravar(
    tx: Tx,
    tenantId: string,
    conversationId: string,
    data: { atendimento: AtendimentoConversa; agentId?: string | null; assigneeId?: string | null; handoffMotivo?: string | null; handoffAt?: Date | null },
    ator: AtorAtendimento,
    acao: string,
  ): Promise<EstadoAtendimento> {
    const c = await tx.conversation.update({
      where: { id: conversationId },
      data,
      select: { id: true, atendimento: true, agentId: true, assigneeId: true, handoffMotivo: true },
    });
    const actorType = ator.tipo === 'ia' ? 'nyro' : ator.tipo === 'humano' ? 'humano' : 'sistema';
    const actorId = ator.tipo === 'humano' ? ator.identityId : ator.tipo === 'ia' ? ator.agentId : null;
    await tx.$executeRaw`INSERT INTO audit_logs (tenant_id, actor_type, actor_id, acao, entidade, entidade_id, payload)
      VALUES (${tenantId}::uuid, ${actorType}, ${actorId}, ${acao}, 'conversation', ${conversationId}, ${JSON.stringify(data)}::jsonb)`;
    return { id: c.id, atendimento: c.atendimento as AtendimentoConversa, agentId: c.agentId, assigneeId: c.assigneeId, handoffMotivo: c.handoffMotivo };
  }

  /** Avisa a tela (depois do commit). Falhar aqui não desfaz a mudança. */
  publicar(tenantId: string, e: EstadoAtendimento): void {
    try {
      this.eventos.publicar(tenantId, 'conversation.updated', { id: e.id, atendimento: e.atendimento, agentId: e.agentId, assigneeId: e.assigneeId, handoffMotivo: e.handoffMotivo });
    } catch (err) {
      this.log.warn(`falha ao publicar atendimento: ${(err as Error).message}`);
    }
  }
}
