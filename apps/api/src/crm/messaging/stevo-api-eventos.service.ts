import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MessagesService } from './messages.service';
import { AvatarContatoService } from './avatar-contato.service';
import { StorageService } from '../../common/storage.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { baixarMidiaAberta, baixarMidiaWhatsApp, TETO_MIDIA_BYTES } from './midia-whatsapp';
import { LIMITE_INLINE, ROTULO_MIDIA, type MidiaEntrada, type ReferralWhatsApp } from './midia-entrada';
import { AtribuicaoService } from '../atribuicao.service';
import { toqueDeReferralWhatsApp } from '../atribuicao';
import type { EventoStevoApi } from './stevo-api-webhook.controller';

/** JID do WhatsApp (`5511999999999@s.whatsapp.net`, `…:12@…`) → só dígitos. */
export function numeroDoJid(jid: string | null): string | null {
  if (!jid) return null;
  const digitos = jid.replace(/@.*$/, '').replace(/:.*$/, '').replace(/\D/g, '');
  return digitos.length >= 8 ? digitos : null;
}

/**
 * Ordem do status de entrega. Recibos chegam fora de ordem (o `read` pode vir
 * antes do `delivered`); o status só AVANÇA — nunca volta de lido p/ entregue.
 */
const ORDEM: Record<string, number> = { sending: 1, pending: 1, unknown: 1, sent: 2, delivered: 3, read: 4 };

export type DesfechoEvento = 'entrada' | 'ignorado' | 'status' | 'instancia';

/**
 * Processa os eventos do webhook de conta da Stevo (worker, via outbox).
 * Formatos: tipos normalizados do SDK oficial (`StevoMessageEventData`,
 * `StevoReceiptEventData`, `StevoConnectionEventData`).
 */
@Injectable()
export class StevoApiEventosService {
  private readonly log = new Logger('StevoApiEventos');

  constructor(
    private readonly prisma: PrismaService,
    private readonly mensagens: MessagesService,
    private readonly avatares?: AvatarContatoService,
    private readonly storage?: StorageService,
    private readonly realtime?: RealtimeService,
    private readonly atribuicao?: AtribuicaoService,
  ) {}

  async processar(tenantId: string, ev: EventoStevoApi): Promise<DesfechoEvento> {
    switch (ev.tipo) {
      case 'message.received':
        return this.recebida(tenantId, ev);
      case 'message.sent':
        // A Stevo emite a mensagem digitada no celular como `message.sent`
        // com from_me+texto — não como `message.received`. Mensagens que o
        // próprio KHUB enviou também chegam aqui, mas já existem no banco
        // (provider_id) e são deduplicadas no receberHumano.
        if (ev.fromMe && (ev.texto?.trim() || ev.midia)) return this.recebida(tenantId, ev);
        return this.atualizarStatus(tenantId, ev.messageId ? [ev.messageId] : [], 'sent');
      case 'message.delivered':
        return this.atualizarStatus(tenantId, ev.messageIds, 'delivered');
      case 'message.read':
        return this.atualizarStatus(tenantId, ev.messageIds, 'read');
      case 'message.failed':
        return this.falhou(tenantId, ev);
      case 'instance.connected':
      case 'instance.disconnected':
      case 'instance.auth_failed':
        return this.instancia(tenantId, ev);
      default:
        return 'ignorado';
    }
  }

  /**
   * Mensagem do contato → inbox. Grupo fica de fora (não é atendimento 1:1).
   * `from_me` (a equipe digitando direto no celular) entra como mensagem de
   * `humano` — o inbox passa a refletir a conversa real (doc 18, 2026-11-23).
   */
  private async recebida(tenantId: string, ev: EventoStevoApi): Promise<DesfechoEvento> {
    if (ev.isGroup) return 'ignorado';
    // Mensagem chegando = instância viva. Se um `instance.disconnected` ficou
    // sem o `connected` de volta (reconexão silenciosa da Stevo), o painel
    // ficaria "desconectado" para sempre — auto-cura aqui (no-op se já ok).
    void this.prisma.withTenant(tenantId, (tx) =>
      tx.integration.updateMany({
        where: { provider: 'stevo_api', externalBusinessId: ev.instanciaId, status: 'disconnected' },
        data: { status: 'connected', health: 'ok', erro: null, lastSyncAt: new Date(), updatedAt: new Date() },
      }),
    ).catch((e: Error) => this.log.warn(`auto-cura da integração falhou: ${e.message.slice(0, 120)}`));
    const numero = numeroDoJid(ev.chat) ?? numeroDoJid(ev.from);
    if (!numero) return 'ignorado';
    const midia = ev.midia ?? null;
    const texto = ev.texto?.trim() || midia?.legenda || (midia ? ROTULO_MIDIA[midia.tipo] : ev.conteudoTipo && ev.conteudoTipo !== 'text' ? `[${ev.conteudoTipo}]` : '');
    if (!texto) return 'ignorado';
    if (ev.fromMe) {
      await this.mensagens.receberHumano({
        tenantId,
        numeroContato: numero,
        texto: texto.slice(0, 4000),
        providerMessageId: `stevo_api:${ev.messageId ?? ev.eventId}`,
      });
      return 'entrada';
    }
    const r = await this.mensagens.receiveInbound({
      tenantId,
      fromNumber: numero,
      fromName: ev.pushName ?? undefined,
      text: texto.slice(0, 4000),
      // id do WhatsApp quando houver; senão o event_id (único e estável em retries).
      providerMessageId: `stevo_api:${ev.messageId ?? ev.eventId}`,
      // Com referral de anúncio (CTWA), a atribuição é do anúncio — o casamento
      // de link rastreado (db/080) não roda nessa mensagem.
      ...(ev.referral && (ev.referral.adId || ev.referral.cliqueId) ? { referral: true } : {}),
    });
    if (midia) await this.anexarRecebida(tenantId, `stevo_api:${ev.messageId ?? ev.eventId}`, midia);
    if ('conversationId' in r && r.conversationId) {
      // Foto e atribuição podem terminar depois do processamento do arquivo.
      void this.depoisDaEntrada(tenantId, r.conversationId, ev.referral ?? null).catch((e: Error) => this.log.warn(`pós-entrada falhou: ${e.message.slice(0, 160)}`));
    }
    return 'entrada';
  }

  /** Atualiza foto de perfil e atribuição do contato.
   *  Público: o open-wa (ADR-0058) reaproveita o mesmo pós-entrada. */
  async depoisDaEntrada(tenantId: string, conversationId: string, referral: ReferralWhatsApp | null = null) {
    const conv = await this.prisma.withTenant(tenantId, tx => tx.conversation.findUnique({
      where: { id: conversationId }, select: { contact: { select: { id: true, fotoEm: true, fotoUrl: true } } },
    }));
    this.avatares?.revalidarSeVencido(tenantId, conv?.contact ?? null);
    if (conv?.contact) await this.atribuicao?.registrar(tenantId, conv.contact.id, toqueDeReferralWhatsApp(referral));
  }

  async anexarRecebida(tenantId: string, providerMessageId: string, midia: MidiaEntrada) {
    if (!midia.base64 && !midia.cripto && !midia.url) return;
    const chaves = [`entrada:${providerMessageId}`];
    if (providerMessageId.startsWith('openwa:')) chaves.push(`wa:${providerMessageId.slice(7)}`);
    const msg = await this.prisma.withTenant(tenantId, tx => tx.message.findFirst({
      where: { idempotencyKey: { in: chaves }, autorTipo: 'contato', anexo: { equals: Prisma.DbNull } },
      select: { id: true, conversationId: true },
    }));
    if (msg && await this.guardarAnexo(tenantId, msg.id, midia)) {
      this.realtime?.publicar(tenantId, 'conversation.updated', { id: msg.conversationId });
    }
  }

  /**
   * Guarda o anexo no storage ou na própria mensagem.
   * `false` = nada guardado (sem conteúdo disponível dentro do limite).
   * Público: o "carregar de novo" do Inbox (open-wa) usa o mesmo caminho.
   */
  async guardarAnexo(tenantId: string, msgId: string, midia: MidiaEntrada): Promise<boolean> {
    const bruto = await this.baixar(midia);
    if (!bruto) return false;
    const mime = midia.mime ?? (midia.tipo === 'figurinha' ? 'image/webp' : 'application/octet-stream');
    const nome = midia.nome ?? `${midia.tipo}-${msgId.slice(0, 8)}`;
    const base = { tipo: midia.tipo, mime, nome, tamanho: bruto.length, ...(midia.legenda ? { legenda: midia.legenda } : {}) };
    let anexo: Record<string, unknown> | null = null;
    if (this.storage?.configurado()) {
      const storageKey = `inbox/${tenantId}/${msgId}`;
      await this.storage.enviar(storageKey, bruto, mime);
      anexo = { ...base, storageKey };
    } else if (bruto.length <= LIMITE_INLINE) {
      // Sem S3: mídia pequena (figurinha, foto, áudio curto) vai junto da mensagem.
      anexo = { ...base, dataUrl: `data:${mime};base64,${bruto.toString('base64')}` };
    }
    if (!anexo) {
      // Os bytes maiores ficam fora do JSON que a listagem das conversas carrega.
      const meta = JSON.stringify({ ...base, arquivoNoBanco: true });
      const gravados = await this.prisma.withTenant(tenantId, tx => tx.$executeRaw`
        UPDATE messages SET arquivo_recebido = ${bruto}, anexo = ${meta}::jsonb
        WHERE id = ${msgId}::uuid AND tenant_id = ${tenantId}::uuid`);
      return gravados === 1;
    }
    await this.prisma.withTenant(tenantId, (tx) => tx.message.update({ where: { id: msgId }, data: { anexo: anexo as Prisma.InputJsonValue } }));
    return true;
  }

  /** Mídia por URL https (até 15 MB) ou base64 que veio no evento. */
  private async baixar(m: MidiaEntrada): Promise<Buffer | null> {
    if (m.base64 && Buffer.byteLength(m.base64, 'base64') <= TETO_MIDIA_BYTES) {
      const bytes = Buffer.from(m.base64, 'base64');
      if (bytes.length) return bytes;
    }
    if (m.cripto) return baixarMidiaWhatsApp(m.cripto);
    return m.url ? baixarMidiaAberta(m.url) : null;
  }

  private async atualizarStatus(tenantId: string, ids: string[], novo: 'sent' | 'delivered' | 'read'): Promise<DesfechoEvento> {
    if (!ids.length) return 'ignorado';
    const avancaveis = Object.entries(ORDEM).filter(([, n]) => n < ORDEM[novo]).map(([s]) => s);
    const r = await this.prisma.withTenant(tenantId, (tx) =>
      tx.message.updateMany({
        where: { providerId: { in: ids }, deliveryStatus: { in: avancaveis } },
        data: { deliveryStatus: novo, ...(novo === 'sent' ? { sentAt: new Date() } : {}) },
      }),
    );
    return r.count ? 'status' : 'ignorado';
  }

  private async falhou(tenantId: string, ev: EventoStevoApi): Promise<DesfechoEvento> {
    if (!ev.messageId) return 'ignorado';
    await this.prisma.withTenant(tenantId, (tx) =>
      tx.message.updateMany({
        where: { providerId: ev.messageId!, deliveryStatus: { notIn: ['delivered', 'read'] } },
        data: { deliveryStatus: 'failed', deliveryError: 'stevo: message.failed' },
      }),
    );
    return 'status';
  }

  /** Estado da instância → integração do tenant (o painel mostra conectado/caiu). */
  private async instancia(tenantId: string, ev: EventoStevoApi): Promise<DesfechoEvento> {
    const conectado = ev.tipo === 'instance.connected';
    await this.prisma.withTenant(tenantId, (tx) =>
      tx.integration.updateMany({
        where: { provider: 'stevo_api', externalBusinessId: ev.instanciaId, status: { not: 'revoked' } },
        data: {
          status: conectado ? 'connected' : 'disconnected',
          // 'down' é o que o sino de notificações e o card de Integrações leem.
          health: conectado ? 'ok' : 'down',
          erro: conectado ? null : `${ev.tipo}${ev.motivo ? `: ${ev.motivo}` : ''}`.slice(0, 300),
          lastSyncAt: new Date(),
          updatedAt: new Date(),
        },
      }),
    );
    if (!conectado) this.log.warn(`instância ${ev.instanciaId.slice(0, 8)}… ${ev.tipo} (tenant ${tenantId.slice(0, 8)}…)`);
    return 'instancia';
  }
}
