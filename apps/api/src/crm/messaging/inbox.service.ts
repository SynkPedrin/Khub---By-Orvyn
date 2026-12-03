import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainEventsService } from '../../events/domain-events.service';
import { StorageService, StorageError, nomeSeguro, VALIDADE_PROVEDOR_S, VALIDADE_TELA_S } from '../../common/storage.service';
import { NotificationsService } from '../../common/notifications.service';
import { ConfigRequiredException } from '../../config/config.service';
import { CrmService } from '../crm.service';
import { MessagesService, type AutorEnvio, type MidiaEnvio } from './messages.service';
import type { TipoMidia } from './provider.contract';
import type { StatusLeitura } from './leitura-midia.contrato';
import {
  LIMITE_BASE64_SEM_STORAGE,
  MENSAGEM_ERRO_MIDIA,
  corpoDaMidia,
  limiteDoTipo,
  normalizarAtalho,
  validarMidia,
  variaveisDesconhecidas,
  VARIAVEIS_RESPOSTA,
} from './midia';
import { horaCurta } from '../../common/hora';

/** Papéis que podem ser mencionados / receber conversa (viewer só lê). */
const PAPEIS_EQUIPE = ['owner', 'admin', 'manager', 'member'];
/** Quem pode editar resposta rápida de outra pessoa. */
const PAPEIS_GESTAO = ['owner', 'admin', 'manager'];

/**
 * Leitura da mídia pela IA como a tela a recebe (contrato em
 * `leitura-midia.contrato.ts`): transcrição do áudio/vídeo, descrição da
 * imagem, texto do documento. Só o que o Inbox mostra — nada do arquivo.
 */
export interface LeituraParaTela {
  status: StatusLeitura;
  /** Conteúdo lido (só em `pronta`), limitado a `LIMITE_LEITURA_TELA` caracteres. */
  texto?: string;
  /** O texto passou do limite e foi cortado para a tela (a IA recebe o original). */
  truncado?: boolean;
  /** Quem leu (auditoria): 'groq-whisper', 'claude-visao'… */
  por?: string;
  /** Motivo curto, sem dado pessoal (falhou / nao_suportado). */
  motivo?: string;
  /** Variáveis de ambiente que faltam (config_required) — só os nomes. */
  faltando?: string[];
  /** ISO 8601: quando entrou em `pendente` (a tela desiste do "lendo…" depois de um limite). */
  desde?: string;
}

export interface AnexoMensagem {
  tipo: TipoMidia;
  mime: string;
  nome: string;
  tamanho: number;
  legenda?: string;
  /** URL de leitura gerada agora (assinada, 1 h). `null` = arquivo não guardado (foi em base64). */
  url: string | null;
  /** Figurinha do WhatsApp (mídia recebida): exibida pequena e sem recorte. */
  figurinha?: boolean;
  /** Vídeo recebido (chega à tela como arquivo para baixar; a leitura dele é uma transcrição). */
  video?: boolean;
  /** Leitura da mídia pela IA, quando houver. */
  leitura?: LeituraParaTela;
}

/** Teto do texto da leitura no DTO da thread (até 300 mensagens por resposta). */
export const LIMITE_LEITURA_TELA = 20_000;

/**
 * Mensagem escrita pela equipe FORA do KHUB (WhatsApp do celular), registrada
 * a partir do `message.sent` da Stevo: autor humano, sem `enviadoPorId` e com
 * a chave de idempotência neste prefixo. A chave nunca sai da API — a tela
 * recebe só o booleano `peloCelular`.
 */
const PREFIXO_CELULAR = 'celular:';

const STATUS_LEITURA: readonly StatusLeitura[] = ['pendente', 'pronta', 'falhou', 'nao_suportado', 'config_required'];

export interface EntradaMidia {
  tipo: TipoMidia;
  mime: string;
  nome: string;
  /** Conteúdo em base64 (sem prefixo `data:`). */
  base64: string;
  legenda?: string;
}

interface AnexoGravado {
  tipo: TipoMidia;
  mime: string;
  nome: string;
  tamanho: number;
  legenda?: string;
  storageKey?: string;
  /** Mídia RECEBIDA pequena guardada na própria mensagem quando não há S3 (stevo-api-eventos). */
  dataUrl?: string;
  arquivoNoBanco?: boolean;
  figurinha?: boolean;
  video?: boolean;
  leitura?: LeituraParaTela;
}

const textoCurto = (v: unknown, limite: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, limite) : undefined);

/** `anexo.leitura` do banco (Json) → DTO da tela. Status desconhecido = sem leitura. */
function leituraGravada(v: unknown): LeituraParaTela | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const status = STATUS_LEITURA.find((s) => s === o.status);
  if (!status) return undefined;
  const leitura: LeituraParaTela = { status };
  if (status === 'pronta' && typeof o.texto === 'string') {
    const texto = o.texto.trim();
    leitura.texto = texto.slice(0, LIMITE_LEITURA_TELA);
    if (texto.length > LIMITE_LEITURA_TELA) leitura.truncado = true;
  }
  const por = textoCurto(o.por, 60);
  if (por) leitura.por = por;
  const motivo = status === 'falhou' || status === 'nao_suportado' ? textoCurto(o.motivo, 200) : undefined;
  if (motivo) leitura.motivo = motivo;
  if (status === 'config_required' && Array.isArray(o.faltando)) {
    const faltando = o.faltando.filter((f): f is string => typeof f === 'string' && /^[A-Z0-9_]{1,64}$/.test(f)).slice(0, 10);
    if (faltando.length) leitura.faltando = faltando;
  }
  if (status === 'pendente' && typeof o.desde === 'string' && !Number.isNaN(Date.parse(o.desde))) leitura.desde = o.desde;
  return leitura;
}

function anexoGravado(v: Prisma.JsonValue | null): AnexoGravado | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  // Mídia recebida: figurinha é uma imagem; vídeo vira arquivo para baixar.
  const tipo = o.tipo === 'figurinha' ? 'imagem' : o.tipo === 'video' ? 'documento' : o.tipo;
  if (tipo !== 'imagem' && tipo !== 'documento' && tipo !== 'audio') return null;
  return {
    tipo,
    dataUrl: typeof o.dataUrl === 'string' && o.dataUrl.startsWith('data:') ? o.dataUrl : undefined,
    arquivoNoBanco: o.arquivoNoBanco === true,
    figurinha: o.tipo === 'figurinha' || undefined,
    video: o.tipo === 'video' || undefined,
    leitura: leituraGravada(o.leitura),
    mime: String(o.mime ?? ''),
    nome: String(o.nome ?? 'arquivo'),
    tamanho: Number(o.tamanho ?? 0),
    legenda: typeof o.legenda === 'string' ? o.legenda : undefined,
    storageKey: typeof o.storageKey === 'string' ? o.storageKey : undefined,
  };
}

/**
 * Inbox de atendimento no nível do GHL (Q2.5): mídia, notas internas com
 * @menção, respostas rápidas, iniciar conversa e painel de contexto.
 *
 * Fronteira: envio continua no `MessagesService` (dono do provedor, da
 * idempotência e das travas); aqui só se PREPARA a mídia e se lê/grava o que
 * é do Inbox. Agenda (compromissos) não é lida aqui — é de outro módulo; a
 * tela consulta a API da agenda.
 */
@Injectable()
export class InboxService {
  private readonly log = new Logger('Inbox');

  constructor(
    private readonly prisma: PrismaService,
    private readonly crm: CrmService,
    private readonly messages: MessagesService,
    private readonly storage: StorageService,
    private readonly notificacoes: NotificationsService,
    private readonly eventos: DomainEventsService,
  ) {}

  /* ------------------------------------------------------------------ */
  /* Thread: mensagens + anexos + notas internas, em ordem cronológica     */
  /* ------------------------------------------------------------------ */

  async thread(tenantId: string, conversationId: string) {
    const base = await this.crm.mensagensDaConversa(tenantId, conversationId);
    const ids = base.mensagens.map((m) => m.id);
    const { anexos, peloCelular, notas } = await this.prisma.withTenant(tenantId, async (tx) => {
      const [comAnexo, doCelular, notas] = await Promise.all([
        ids.length ? tx.message.findMany({ where: { id: { in: ids }, NOT: { anexo: { equals: Prisma.DbNull } } }, select: { id: true, anexo: true } }) : Promise.resolve([]),
        // Escritas no WhatsApp do celular: o filtro roda no banco e só o id volta
        // (a chave de idempotência não sai daqui). Exigir autor humano SEM
        // `enviadoPorId` impede que um envio do KHUB com chave forjada ganhe o selo.
        ids.length
          ? tx.message.findMany({ where: { id: { in: ids }, autorTipo: 'humano', enviadoPorId: null, idempotencyKey: { startsWith: PREFIXO_CELULAR } }, select: { id: true } })
          : Promise.resolve([]),
        tx.conversationNote.findMany({ where: { conversationId }, orderBy: { createdAt: 'desc' }, take: 300 }),
      ]);
      const autores = [...new Set(notas.map((n) => n.autorId).filter((v): v is string => !!v))];
      const usuarios = autores.length ? await tx.user.findMany({ where: { identityId: { in: autores } }, select: { identityId: true, nome: true } }) : [];
      const nome = new Map(usuarios.map((u) => [u.identityId, u.nome]));
      return {
        anexos: new Map(comAnexo.map((m) => [m.id, anexoGravado(m.anexo)])),
        peloCelular: new Set(doCelular.map((m) => m.id)),
        notas: notas.map((n) => ({
          id: n.id,
          de: 'nota' as const,
          interna: true as const,
          texto: n.corpo,
          hora: horaCurta(n.createdAt),
          criadaEm: n.createdAt.toISOString(),
          enviadoPorId: n.autorId,
          enviadoPorNome: n.autorId ? nome.get(n.autorId) ?? null : null,
          mencoes: n.mencoes,
        })),
      };
    });
    const mensagens = base.mensagens.map((m) => {
      const a = anexos.get(m.id);
      return { ...m, anexo: a ? this.anexoParaTela(a, conversationId, m.id) : null, peloCelular: peloCelular.has(m.id) };
    });
    const tudo = [...mensagens, ...notas].sort((x, y) => (x.criadaEm < y.criadaEm ? -1 : x.criadaEm > y.criadaEm ? 1 : 0));
    return { id: base.id, total: base.total + notas.length, mensagens: tudo };
  }

  /**
   * Anexos das mensagens para o app do celular. A URL é ESTÁVEL (proxy do
   * próprio KHUB, não a assinada do storage): a tela atualiza a cada poucos
   * segundos e uma URL nova a cada vez reiniciava o player no meio do áudio.
   */
  async anexosEstaveis(tenantId: string, conversationId: string, ids: string[]): Promise<Map<string, AnexoMensagem>> {
    if (!ids.length) return new Map();
    const linhas = await this.prisma.withTenant(tenantId, (tx) =>
      tx.message.findMany({ where: { id: { in: ids }, conversationId, NOT: { anexo: { equals: Prisma.DbNull } } }, select: { id: true, anexo: true } }),
    );
    const out = new Map<string, AnexoMensagem>();
    for (const l of linhas) {
      const a = anexoGravado(l.anexo);
      if (!a) continue;
      out.set(l.id, this.anexoParaTela(a, conversationId, l.id));
    }
    return out;
  }

  /** Bytes do anexo de uma mensagem (inline ou storage), para o proxy de arquivo. */
  async arquivoDaMensagem(tenantId: string, conversationId: string, messageId: string): Promise<{ mime: string; nome: string; dados: Buffer }> {
    const linha = await this.prisma.withTenant(tenantId, (tx) => tx.message.findFirst({ where: { id: messageId, conversationId }, select: { anexo: true } }));
    const a = anexoGravado(linha?.anexo ?? null);
    if (!a) throw new NotFoundException('Arquivo não encontrado');
    if (a.arquivoNoBanco) {
      const [arquivo] = await this.prisma.withTenant(tenantId, tx => tx.$queryRaw<{ dados: Buffer }[]>`
        SELECT arquivo_recebido AS dados FROM messages
        WHERE id = ${messageId}::uuid AND conversation_id = ${conversationId}::uuid
          AND tenant_id = ${tenantId}::uuid AND arquivo_recebido IS NOT NULL`);
      if (!arquivo) throw new NotFoundException('Arquivo não encontrado');
      return { mime: a.mime, nome: a.nome, dados: arquivo.dados };
    }
    if (a.dataUrl) {
      const m = /^data:[^,]*;base64,(.*)$/s.exec(a.dataUrl);
      if (!m) throw new NotFoundException('Arquivo não encontrado');
      return { mime: a.mime || 'application/octet-stream', nome: a.nome, dados: Buffer.from(m[1], 'base64') };
    }
    const url = a.storageKey ? this.storage.urlLeitura(a.storageKey, 120) : null;
    if (!url) throw new NotFoundException('Arquivo não encontrado');
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new NotFoundException('Arquivo não encontrado');
    return { mime: a.mime || r.headers.get('content-type') || 'application/octet-stream', nome: a.nome, dados: Buffer.from(await r.arrayBuffer()) };
  }

  private anexoParaTela(a: AnexoGravado, conversationId: string, messageId: string): AnexoMensagem {
    return {
      tipo: a.tipo,
      mime: a.mime,
      nome: a.nome,
      tamanho: a.tamanho,
      legenda: a.legenda,
      url: a.storageKey || a.dataUrl || a.arquivoNoBanco ? `/api/inbox-arquivo/${conversationId}/${messageId}` : null,
      ...(a.figurinha ? { figurinha: true } : {}),
      ...(a.video ? { video: true } : {}),
      ...(a.leitura ? { leitura: a.leitura } : {}),
    };
  }

  /* ------------------------------------------------------------------ */
  /* Mídia de saída                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * Valida, guarda (storage) ou prepara base64, e entrega ao `MessagesService`.
   * Com storage: o arquivo vai para `inbox/<tenant>/<conversa>/<chave>-<nome>`
   * — a chave de idempotência no caminho faz o retry sobrescrever o mesmo
   * objeto em vez de duplicar. Sem storage: só ≤ 5 MB, em base64, e só se o
   * provedor aceitar (decidido no envio — gated `storage` caso contrário).
   */
  async enviarMidia(tenantId: string, conversationId: string, entrada: EntradaMidia, idempotencyKey: string, autor: AutorEnvio) {
    if (!/^[A-Za-z0-9+/=\s]+$/.test(entrada.base64)) throw new BadRequestException('conteúdo do arquivo inválido (base64)');
    const conteudo = Buffer.from(entrada.base64, 'base64');
    const erro = validarMidia(entrada.tipo, entrada.mime, conteudo);
    if (erro) {
      const limite = Math.round(limiteDoTipo(entrada.tipo) / 1024 / 1024);
      throw new UnprocessableEntityException(erro === 'arquivo_grande' ? `${MENSAGEM_ERRO_MIDIA[erro]} (máximo ${limite} MB)` : MENSAGEM_ERRO_MIDIA[erro]);
    }
    const nome = entrada.nome.trim().slice(0, 160) || 'arquivo';
    const legenda = entrada.legenda?.trim() || undefined;
    const mime = entrada.mime.split(';')[0].trim().toLowerCase();
    const midia: MidiaEnvio = { tipo: entrada.tipo, mime, nome, legenda, tamanho: conteudo.length };

    if (this.storage.configurado()) {
      // A conversa existe e é deste tenant ANTES de gravar qualquer byte.
      await this.exigirConversa(tenantId, conversationId);
      const chave = `inbox/${tenantId}/${conversationId}/${idempotencyKey}-${nomeSeguro(nome)}`;
      try {
        await this.storage.enviar(chave, conteudo, mime);
      } catch (e) {
        if (e instanceof StorageError) throw new ConflictException('não consegui guardar o arquivo agora; tente de novo');
        throw e;
      }
      midia.storageKey = chave;
      midia.url = this.storage.urlLeitura(chave, VALIDADE_PROVEDOR_S) ?? undefined;
    } else if (conteudo.length <= LIMITE_BASE64_SEM_STORAGE) {
      midia.base64 = conteudo.toString('base64');
      midia.storageFaltando = this.storage.faltando();
    } else {
      // Nada a fazer sem storage: recusa ANTES de gravar (não há o que persistir).
      throw new ConfigRequiredException('storage', this.storage.faltando());
    }

    const r = await this.messages.send(tenantId, conversationId, corpoDaMidia(entrada.tipo, nome, legenda), idempotencyKey, undefined, autor, midia);
    const anexo: AnexoMensagem = { tipo: midia.tipo, mime, nome, tamanho: midia.tamanho, legenda, url: midia.storageKey ? this.storage.urlLeitura(midia.storageKey, VALIDADE_TELA_S) : null };
    return { ...r, anexo };
  }

  /* ------------------------------------------------------------------ */
  /* Notas internas                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * Nota interna: nunca vai ao provedor, nem à prévia da conversa, nem ao
   * histórico do agente de IA (tabela própria — db/055). @menção gera
   * notificação para cada membro citado (menos o próprio autor).
   */
  async criarNota(tenantId: string, conversationId: string, autorId: string, corpo: string, mencoes: string[] = []) {
    const texto = corpo.trim();
    if (!texto) throw new BadRequestException('a nota está vazia');
    const unicos = [...new Set(mencoes)].filter((m) => m !== autorId);
    const r = await this.prisma.withTenant(tenantId, async (tx) => {
      const conv = await tx.conversation.findUnique({ where: { id: conversationId }, select: { id: true, nome: true } });
      if (!conv) throw new NotFoundException('conversa inexistente');
      const membros = unicos.length
        ? await tx.user.findMany({ where: { identityId: { in: unicos }, role: { in: PAPEIS_EQUIPE } }, select: { identityId: true } })
        : [];
      if (membros.length !== unicos.length) throw new BadRequestException('menção a alguém que não é da equipe desta conta');
      const autor = await tx.user.findFirst({ where: { identityId: autorId }, select: { nome: true } });
      const nota = await tx.conversationNote.create({ data: { tenantId, conversationId, autorId, corpo: texto, mencoes: unicos } });
      const notificadas: { id: string; identityId: string }[] = [];
      for (const destino of unicos) {
        notificadas.push(
          await this.notificacoes.criar(tx, tenantId, {
            identityId: destino,
            tipo: 'mencao',
            titulo: `${autor?.nome ?? 'Alguém da equipe'} mencionou você em ${conv.nome}`,
            detalhe: texto.slice(0, 140),
            url: `/conversas?c=${conversationId}`,
            entidade: 'conversation',
            entidadeId: conversationId,
          }),
        );
      }
      await tx.$executeRaw`INSERT INTO audit_logs (tenant_id, actor_type, actor_id, acao, entidade, entidade_id, payload)
        VALUES (${tenantId}::uuid, 'humano', ${autorId}, 'conversa.nota_interna', 'conversation', ${conversationId}, ${JSON.stringify({ notaId: nota.id, mencoes: unicos.length })}::jsonb)`;
      return {
        nota: {
          id: nota.id,
          de: 'nota' as const,
          interna: true as const,
          texto: nota.corpo,
          hora: horaCurta(nota.createdAt),
          criadaEm: nota.createdAt.toISOString(),
          enviadoPorId: autorId,
          enviadoPorNome: autor?.nome ?? null,
          mencoes: nota.mencoes,
        },
        notificadas,
      };
    });
    this.eventos.publicar(tenantId, 'conversation.note_created', { conversationId, id: r.nota.id });
    for (const n of r.notificadas) this.eventos.publicar(tenantId, 'notification.created', { id: n.id, paraIdentityId: n.identityId });
    return r.nota;
  }

  /* ------------------------------------------------------------------ */
  /* Iniciar conversa                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * Conversa nova pelo WhatsApp a partir de um contato com telefone — ou de um
   * número digitado direto (cria o contato na hora). Se já existe conversa de
   * WhatsApp com ele, devolve a mesma (nunca duplica: lock no contato, a mesma
   * ordem de lock da entrada por webhook). Quem inicia fica como responsável,
   * com atendimento humano.
   */
  async iniciarConversa(tenantId: string, entrada: { contactId?: string; telefone?: string; nome?: string }, identityId: string) {
    const r = await this.prisma.withTenant(tenantId, async (tx) => {
      let contato: { id: string; nome: string; telefone: string | null } | null = null;

      if (entrada.contactId) {
        await tx.$queryRaw`SELECT id FROM contacts WHERE id = ${entrada.contactId}::uuid FOR UPDATE`;
        contato = await tx.contact.findUnique({ where: { id: entrada.contactId }, select: { id: true, nome: true, telefone: true } });
        if (!contato) throw new NotFoundException('contato inexistente');
      } else if (entrada.telefone) {
        // Normaliza: só dígitos, com DDI 55 (Brasil) quando omitido.
        const digitos = entrada.telefone.replace(/\D/g, '');
        if (digitos.length < 10) throw new UnprocessableEntityException('número incompleto — use DDD + número');
        const comDdi = digitos.startsWith('55') && digitos.length >= 12 ? digitos : `55${digitos}`;
        // O telefone salvo pode ter formatação variada ("+55 18 99777-6655"):
        // casa comparando só os dígitos, pelo final do número (DDD + número).
        const final = comDdi.slice(-11);
        const [encontrado] = await tx.$queryRaw<{ id: string; nome: string; telefone: string }[]>`SELECT id, nome, telefone FROM contacts WHERE telefone IS NOT NULL AND regexp_replace(telefone, '\D', '', 'g') LIKE ${'%' + final} LIMIT 1`;
        contato = encontrado ?? null;
        if (!contato) {
          contato = await tx.contact.create({
            data: { tenantId, nome: entrada.nome?.trim() || `+${comDdi}`, telefone: `+${comDdi}` },
            select: { id: true, nome: true, telefone: true },
          });
        }
      } else {
        throw new BadRequestException('informe o contato ou o número de telefone');
      }

      if (!contato.telefone?.replace(/\D/g, '')) throw new UnprocessableEntityException('este contato não tem telefone; cadastre um para iniciar pelo WhatsApp');
      const existente = await tx.conversation.findFirst({ where: { contactId: contato.id, canal: 'WhatsApp' }, select: { id: true } });
      if (existente) return { id: existente.id, criada: false };
      const conv = await tx.conversation.create({
        data: { tenantId, contactId: contato.id, nome: contato.nome, canal: 'WhatsApp', atendimento: 'humano', assigneeId: identityId, naoLidas: 0 },
        select: { id: true },
      });
      await tx.$executeRaw`INSERT INTO audit_logs (tenant_id, actor_type, actor_id, acao, entidade, entidade_id)
        VALUES (${tenantId}::uuid, 'humano', ${identityId}, 'conversa.iniciada', 'conversation', ${conv.id})`;
      return { id: conv.id, criada: true };
    });
    if (r.criada) this.eventos.publicar(tenantId, 'conversation.updated', { id: r.id, atendimento: 'humano', assigneeId: identityId, naoLidas: 0 });
    return r;
  }

  /* ------------------------------------------------------------------ */
  /* Painel de contexto                                                   */
  /* ------------------------------------------------------------------ */

  async contexto(tenantId: string, conversationId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const conv = await tx.conversation.findUnique({ where: { id: conversationId }, select: { id: true, contactId: true, assigneeId: true } });
      if (!conv) throw new NotFoundException('conversa inexistente');
      const c = conv.contactId
        ? await tx.contact.findUnique({
            where: { id: conv.contactId },
            select: { id: true, nome: true, telefone: true, email: true, empresa: true, tag: true, tags: true, origem: true, ownerId: true, createdAt: true },
          })
        : null;
      const [negocios, tarefas, observacoes, atividades] = c
        ? await Promise.all([
            tx.deal.findMany({
              where: { contactId: c.id, status: 'aberto' },
              orderBy: { updatedAt: 'desc' },
              take: 3,
              select: { id: true, titulo: true, valor: true, stage: { select: { nome: true, cor: true } }, pipeline: { select: { nome: true } } },
            }),
            tx.task.findMany({
              where: { contactId: c.id, status: { not: 'concluida' } },
              orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }],
              take: 3,
              select: { id: true, titulo: true, dueAt: true, prioridade: true },
            }),
            // "Observações" e "Atividades recentes" do painel Dados do Lead (Conversas, db/063).
            tx.note.findMany({ where: { contactId: c.id }, orderBy: { createdAt: 'desc' }, take: 3, select: { id: true, corpo: true, authorNome: true, createdAt: true } }),
            tx.activity.findMany({ where: { contactId: c.id }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, acao: true, actor: true, tone: true, createdAt: true } }),
          ])
        : [[], [], [], []];
      const pessoas = [c?.ownerId, conv.assigneeId].filter((v): v is string => !!v);
      const usuarios = pessoas.length ? await tx.user.findMany({ where: { identityId: { in: pessoas } }, select: { identityId: true, nome: true } }) : [];
      const nome = new Map(usuarios.map((u) => [u.identityId, u.nome]));
      return {
        conversationId,
        responsavel: conv.assigneeId ? { identityId: conv.assigneeId, nome: nome.get(conv.assigneeId) ?? null } : null,
        contato: c
          ? {
              id: c.id,
              nome: c.nome,
              telefone: c.telefone,
              email: c.email,
              empresa: c.empresa,
              tags: [...new Set([c.tag, ...c.tags].filter(Boolean))],
              origem: c.origem,
              dono: c.ownerId ? { identityId: c.ownerId, nome: nome.get(c.ownerId) ?? null } : null,
              criadoEm: c.createdAt.toISOString(),
            }
          : null,
        negocios: negocios.map((d) => ({ id: d.id, titulo: d.titulo, valor: Number(d.valor), etapa: d.stage?.nome ?? '', cor: d.stage?.cor ?? null, funil: d.pipeline?.nome ?? '' })),
        tarefas: tarefas.map((t) => ({ id: t.id, titulo: t.titulo, dueAt: t.dueAt?.toISOString() ?? null, prioridade: t.prioridade })),
        observacoes: observacoes.map((n) => ({ id: n.id, corpo: n.corpo, autor: n.authorNome, criadaEm: n.createdAt.toISOString() })),
        atividades: atividades.map((a) => ({ id: a.id, acao: a.acao, ator: a.actor, tom: a.tone, criadaEm: a.createdAt.toISOString() })),
      };
    });
  }

  /* ------------------------------------------------------------------ */
  /* Respostas rápidas                                                    */
  /* ------------------------------------------------------------------ */

  async listarRespostas(tenantId: string) {
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.quickReply.findMany({ orderBy: { atalho: 'asc' }, select: { id: true, atalho: true, titulo: true, corpo: true, criadoPor: true, updatedAt: true } }),
    );
  }

  async criarResposta(tenantId: string, identityId: string, dto: { atalho: string; titulo: string; corpo: string }) {
    const dados = this.validarResposta(dto);
    try {
      return await this.prisma.withTenant(tenantId, (tx) =>
        tx.quickReply.create({ data: { tenantId, ...dados, criadoPor: identityId }, select: { id: true, atalho: true, titulo: true, corpo: true, criadoPor: true, updatedAt: true } }),
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(`já existe uma resposta com o atalho /${dados.atalho}`);
      throw e;
    }
  }

  async atualizarResposta(tenantId: string, user: { identityId: string; role: string }, id: string, dto: { atalho?: string; titulo?: string; corpo?: string }) {
    try {
      return await this.prisma.withTenant(tenantId, async (tx) => {
        const atual = await tx.quickReply.findUnique({ where: { id } });
        if (!atual) throw new NotFoundException('resposta rápida inexistente');
        this.exigirDono(atual.criadoPor, user);
        const dados = this.validarResposta({ atalho: dto.atalho ?? atual.atalho, titulo: dto.titulo ?? atual.titulo, corpo: dto.corpo ?? atual.corpo });
        return tx.quickReply.update({ where: { id }, data: { ...dados, updatedAt: new Date() }, select: { id: true, atalho: true, titulo: true, corpo: true, criadoPor: true, updatedAt: true } });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('já existe uma resposta com esse atalho');
      throw e;
    }
  }

  async removerResposta(tenantId: string, user: { identityId: string; role: string }, id: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const atual = await tx.quickReply.findUnique({ where: { id }, select: { criadoPor: true } });
      if (!atual) throw new NotFoundException('resposta rápida inexistente');
      this.exigirDono(atual.criadoPor, user);
      await tx.quickReply.delete({ where: { id } });
      return { ok: true };
    });
  }

  /** Quem criou edita; gestão (owner/admin/manager) edita qualquer uma. */
  private exigirDono(criadoPor: string | null, user: { identityId: string; role: string }) {
    if (criadoPor !== user.identityId && !PAPEIS_GESTAO.includes(user.role)) throw new ForbiddenException('só quem criou ou a gestão pode alterar esta resposta');
  }

  private validarResposta(dto: { atalho: string; titulo: string; corpo: string }) {
    const atalho = normalizarAtalho(dto.atalho);
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(atalho)) throw new BadRequestException('atalho deve ter de 1 a 32 letras, números, "-" ou "_"');
    const titulo = dto.titulo.trim();
    const corpo = dto.corpo.trim();
    if (!titulo || !corpo) throw new BadRequestException('título e texto são obrigatórios');
    const desconhecidas = variaveisDesconhecidas(corpo);
    if (desconhecidas.length) {
      throw new BadRequestException(`variável desconhecida: ${desconhecidas.map((v) => `{{${v}}}`).join(', ')}. Aceitas: ${VARIAVEIS_RESPOSTA.map((v) => `{{${v}}}`).join(', ')}`);
    }
    return { atalho, titulo, corpo };
  }

  private async exigirConversa(tenantId: string, conversationId: string) {
    const ok = await this.prisma.withTenant(tenantId, (tx) => tx.conversation.findUnique({ where: { id: conversationId }, select: { id: true } }));
    if (!ok) throw new NotFoundException('conversa inexistente');
  }
}
