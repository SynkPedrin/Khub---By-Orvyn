import { Injectable, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { ToolExecutorService, type ContextoNyro } from './tool-executor.service';
import { TOOLS_POR_NOME } from './tools';
import { AgencyService } from '../agency/agency.service';
import { AgencyDailyService } from '../agency/daily/daily.service';
import { AprovacoesService } from '../aprovacoes/aprovacoes.service';
import { fusoPadrao } from '../common/hora';

/** Nome para comparação: sem acento, caixa e espaços extras. */
export const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Acha UM item pelo nome: igual vence; senão quem contém (nos dois sentidos).
 * Nenhum = erro dizendo o que existe; vários = erro pedindo para escolher.
 * O erro volta para o modelo, que pergunta ao usuário (nunca chuta).
 */
export function resolverPorNome<T>(lista: T[], nome: string, rotulo: (x: T) => string, oQue: string): T {
  const alvo = normalizar(nome);
  const exatos = lista.filter((x) => normalizar(rotulo(x)) === alvo);
  if (exatos.length === 1) return exatos[0];
  const parecidos = (exatos.length ? exatos : lista).filter((x) => {
    const n = normalizar(rotulo(x));
    return n.includes(alvo) || (alvo.length >= 3 && alvo.includes(n));
  });
  if (parecidos.length === 1) return parecidos[0];
  if (!parecidos.length) throw new Error(`não achei ${oQue} "${nome}". Existem: ${lista.map(rotulo).slice(0, 30).join(', ') || 'nenhum'}`);
  throw new Error(`"${nome}" combina com mais de ${oQue === 'a pessoa' ? 'uma pessoa' : 'um item'}: ${parecidos.map(rotulo).join(', ')}. Pergunte qual.`);
}

/** "2026-12-05" → meio-dia local (o Daily grava prazo do dia ao meio-dia: não troca de dia por fuso). ISO completo passa. */
export function prazoIso(v: string, fuso = fusoPadrao()): string {
  if (/T/.test(v)) {
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) throw new Error(`data inválida: ${v}`);
    return d.toISOString();
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`prazo inválido "${v}": use AAAA-MM-DD`);
  const [y, m, d] = v.split('-').map(Number);
  // deslocamento do fuso NAQUELE dia (sem depender do fuso do servidor)
  const meioDiaUtc = Date.UTC(y, m - 1, d, 12);
  const local = new Date(new Date(meioDiaUtc).toLocaleString('en-US', { timeZone: fuso }));
  const utc = new Date(new Date(meioDiaUtc).toLocaleString('en-US', { timeZone: 'UTC' }));
  const offset = local.getTime() - utc.getTime();
  return new Date(meioDiaUtc - offset).toISOString();
}

type Base = Awaited<ReturnType<AgencyDailyService['base']>>;

/**
 * Executa as tools do MODO AGÊNCIA da NICO (ADR-0060). Tudo pelos serviços da
 * agência com o `identityId` de quem pediu: a mesma visibilidade de subcontas,
 * o mesmo papel (viewer não escreve, só owner/admin cria cliente) e a mesma
 * auditoria de um humano — "Nyro é usuário, não deus".
 */
@Injectable()
export class AgenciaNyro implements OnModuleInit {
  constructor(
    private readonly executor: ToolExecutorService,
    private readonly agency: AgencyService,
    private readonly daily: AgencyDailyService,
    private readonly aprovacoes: AprovacoesService,
  ) {}

  onModuleInit(): void {
    const h = (nome: string, fn: (args: Record<string, unknown>, ctx: ContextoNyro) => Promise<unknown>) => {
      const tool = TOOLS_POR_NOME.get(nome)!;
      this.executor.registrarHandler(nome, (args, ctx) => fn(tool.schema.parse(args) as Record<string, unknown>, ctx));
    };
    h('agencia_visao_geral', (_a, ctx) => this.visaoGeral(ctx.identityId));
    h('agencia_ver_cliente', (a, ctx) => this.verCliente(ctx.identityId, String(a.cliente)));
    h('agencia_equipe', (_a, ctx) => this.equipe(ctx.identityId));
    h('agencia_criar_subconta', (a, ctx) => this.criarSubconta(ctx.identityId, a as { nome: string; nicho?: string }));
    h('agencia_listar_tarefas', (a, ctx) => this.listarTarefas(ctx.identityId, a));
    h('agencia_criar_tarefa', (a, ctx) => this.criarTarefa(ctx.identityId, a));
    h('agencia_atualizar_tarefa', (a, ctx) => this.atualizarTarefa(ctx.identityId, a));
    h('agencia_comentar_tarefa', (a, ctx) => this.daily.comentar(ctx.identityId, String(a.tarefaId), { corpo: String(a.texto) }).then((c) => ({ comentado: true, id: c.id })));
    h('agencia_aprovacoes', (_a, ctx) => this.aprovacoes.porCliente(ctx.identityId));
  }

  // ── leitura ─────────────────────────────────────────────────────────────

  private async visaoGeral(identityId: string) {
    const [overview, atrasadas, hoje, abertas, aprov] = await Promise.all([
      this.agency.overview(identityId),
      this.daily.listar(identityId, { escopo: 'todas', prazo: 'atrasadas' }),
      this.daily.listar(identityId, { escopo: 'todas', prazo: 'hoje' }),
      this.daily.listar(identityId, { escopo: 'todas' }),
      this.aprovacoes.porCliente(identityId).catch(() => []),
    ]);
    const porStatus: Record<string, number> = {};
    for (const t of abertas) porStatus[t.status] = (porStatus[t.status] ?? 0) + 1;
    const curta = (t: (typeof abertas)[number]) => ({ id: t.id, titulo: t.titulo, cliente: t.cliente?.nome ?? 'interno', responsavel: t.responsavel?.nome ?? null, prazo: t.prazoEm, status: t.status, prioridade: t.prioridade });
    return {
      clientes: overview,
      tarefas: { porStatus, atrasadas: atrasadas.slice(0, 20).map(curta), paraHoje: hoje.slice(0, 20).map(curta), totalAtrasadas: atrasadas.length },
      aprovacoes: aprov,
    };
  }

  private async verCliente(identityId: string, nome: string) {
    const clientes = await this.agency.listarClientes(identityId);
    const c = resolverPorNome(clientes as { id: string; nome?: string; displayName?: string }[], nome, (x) => x.nome ?? x.displayName ?? '', 'o cliente');
    return this.agency.detalheCliente(identityId, c.id);
  }

  private async equipe(identityId: string) {
    const b = await this.daily.base(identityId);
    return { eu: b.membros.find((m) => m.id === b.eu)?.nome ?? null, membros: b.membros.map((m) => ({ nome: m.nome, papel: m.role })), clientes: b.clientes.map((c) => c.nome), podeEditar: b.podeEditar };
  }

  // ── escrita ─────────────────────────────────────────────────────────────

  private async criarSubconta(identityId: string, a: { nome: string; nicho?: string }) {
    const existentes = (await this.daily.base(identityId)).clientes;
    const igual = existentes.find((c) => normalizar(c.nome) === normalizar(a.nome));
    if (igual) return { criada: false, aviso: `Já existe a subconta "${igual.nome}". Confirme se é outro cliente antes de criar de novo.` };
    const c = await this.agency.criarCliente(identityId, { nome: a.nome.trim(), nicho: a.nicho?.trim() || undefined });
    return { criada: true, cliente: { id: c.id, nome: c.displayName }, proximo: 'Ofereça iniciar o onboarding (iniciar_onboarding) e criar as tarefas de implantação.' };
  }

  private clienteId(b: Base, nome: string | null | undefined): string | null | undefined {
    if (nome === undefined) return undefined;
    if (nome === null || !nome.trim()) return null;
    if (/^(interno|agencia|agência|nenhum)$/i.test(nome.trim())) return null;
    return resolverPorNome(b.clientes, nome, (c) => c.nome, 'o cliente').id;
  }

  private responsavelId(b: Base, nome: string | null | undefined): string | null | undefined {
    if (nome === undefined) return undefined;
    if (nome === null || /^(nenhum|ninguem|ninguém)$/i.test(nome.trim())) return null;
    if (/^(eu|mim|comigo)$/i.test(nome.trim())) return b.eu;
    return resolverPorNome(b.membros, nome, (m) => m.nome, 'a pessoa').id;
  }

  private async listarTarefas(identityId: string, a: Record<string, unknown>) {
    const b = await this.daily.base(identityId);
    const q: Record<string, unknown> = { escopo: a.escopo ?? 'todas' };
    if (typeof a.cliente === 'string') q.cliente = this.clienteId(b, a.cliente) ?? 'interno';
    if (typeof a.responsavel === 'string') {
      const r = /^eu$/i.test(a.responsavel.trim()) ? 'eu' : /^(nenhum|ninguem|ninguém)$/i.test(a.responsavel.trim()) ? 'nenhum' : this.responsavelId(b, a.responsavel);
      q.responsavel = r ?? 'nenhum';
    }
    if (Array.isArray(a.status) && a.status.length) q.status = a.status.join(',');
    if (typeof a.prazo === 'string') q.prazo = a.prazo;
    if (typeof a.busca === 'string') q.q = a.busca;
    const lista = await this.daily.listar(identityId, q);
    const limite = typeof a.limite === 'number' ? a.limite : 40;
    return {
      total: lista.length,
      tarefas: lista.slice(0, limite).map((t) => ({ id: t.id, numero: t.numero, titulo: t.titulo, status: t.status, prioridade: t.prioridade, tipo: t.tipo, cliente: t.cliente?.nome ?? 'interno', responsavel: t.responsavel?.nome ?? null, prazo: t.prazoEm, checklist: t.checklist })),
    };
  }

  private async criarTarefa(identityId: string, a: Record<string, unknown>) {
    const b = await this.daily.base(identityId);
    const corpo: Record<string, unknown> = { titulo: String(a.titulo).trim() };
    if (typeof a.descricao === 'string') corpo.descricao = a.descricao;
    if (a.tipo) corpo.tipo = a.tipo;
    if (a.prioridade) corpo.prioridade = a.prioridade;
    if (a.status) corpo.status = a.status;
    const cliente = this.clienteId(b, a.cliente as string | undefined);
    if (cliente !== undefined) corpo.clientId = cliente;
    const resp = this.responsavelId(b, a.responsavel as string | undefined);
    if (resp !== undefined) corpo.responsavelId = resp;
    if (typeof a.prazo === 'string') corpo.prazoEm = prazoIso(a.prazo);
    if (typeof a.subtarefaDe === 'string') corpo.parentId = a.subtarefaDe;
    const t = await this.daily.criar(identityId, corpo);
    const itens = Array.isArray(a.checklist) ? (a.checklist as string[]) : [];
    for (const texto of itens) await this.daily.adicionarItem(identityId, t.id, { texto });
    return { criada: true, id: t.id, numero: t.numero, titulo: t.titulo, cliente: t.cliente?.nome ?? 'interno', responsavel: t.responsavel?.nome ?? null, prazo: t.prazoEm, checklist: itens.length };
  }

  private async atualizarTarefa(identityId: string, a: Record<string, unknown>) {
    const b = await this.daily.base(identityId);
    const corpo: Record<string, unknown> = {};
    for (const k of ['titulo', 'descricao', 'status', 'prioridade'] as const) if (a[k] !== undefined) corpo[k] = a[k];
    if (typeof a.prazo === 'string') corpo.prazoEm = /^(sem|nenhum|limpar|tirar)$/i.test(a.prazo.trim()) ? null : prazoIso(a.prazo.trim());
    const resp = this.responsavelId(b, a.responsavel as string | null | undefined);
    if (resp !== undefined) corpo.responsavelId = resp;
    const cliente = this.clienteId(b, a.cliente as string | null | undefined);
    if (cliente !== undefined) corpo.clientId = cliente;
    if (typeof a.arquivar === 'boolean') corpo.arquivada = a.arquivar;
    if (!Object.keys(corpo).length) throw new Error('nada para alterar: diga o que muda na tarefa');
    const t = await this.daily.atualizar(identityId, String(a.tarefaId), corpo);
    return { atualizada: true, id: t.id, titulo: t.titulo, status: t.status, prioridade: t.prioridade, cliente: t.cliente?.nome ?? 'interno', responsavel: t.responsavel?.nome ?? null, prazo: t.prazoEm };
  }
}
