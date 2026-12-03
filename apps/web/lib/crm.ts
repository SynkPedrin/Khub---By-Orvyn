'use client';

import type { AnexoMensagem } from './inbox';
import { clienteApi } from './session-fetch';

export function brl(v: number): string {
  return (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
}

/**
 * Cliente autenticado deste módulo.
 *
 * A lógica de 401 → renovar → repetir → encerrar sessão vive em
 * `session-fetch.ts`. Ela estava copiada em dez arquivos e cada cópia
 * carregava o mesmo loop de redirecionamento infinito.
 */
const req = clienteApi('/api/crm/');

export interface ContagemOrigem { total: number; mes: number; semana: number }
export type PeriodoDashboard = '7d' | '30d' | '90d';
/** KPI do mockup: total histórico + movimento do período + série diária (sparkline). */
export interface KpiPeriodo {
  total: number;
  noPeriodo: number;
  /** % vs. período anterior; null = sem base (período anterior zerado). */
  delta: number | null;
  serie: { dia: string; valor: number }[];
}
export interface Overview {
  periodo?: PeriodoDashboard;
  /** `negocios`/`valorFunil` = só ABERTOS do funil principal; `conversaoBase` diz de onde veio a taxa. */
  kpis: {
    contatos: number; negocios: number; valorFunil: number; ganho: number; conversao: number; conversaoBase?: 'fechados' | 'etapa_final' | null;
    /** Contagem de negócios ganhos/perdidos do funil principal (base honesta da conversão, Q1.9). Opcional até a API enviar. */
    ganhos?: number; perdidos?: number;
    /** KPIs do mockup do Dashboard (opcionais até a API nova ir ao ar). */
    leads?: KpiPeriodo; conversas?: KpiPeriodo; agendamentos?: KpiPeriodo; receita?: KpiPeriodo;
  };
  /** Leads que vieram de anúncio (atribuição da entrada; contato antigo usa o texto de origem). */
  leadsPorOrigem?: { meta: ContagemOrigem; google: ContagemOrigem };
  funilNome?: string | null;
  /** `novos`/`deltaNovos` = negócios criados no período vs. período anterior; `pct` = fatia dos abertos. */
  funil: { id: string; nome: string; cor: string; total: number; valor: number; novos?: number; deltaNovos?: number | null; pct?: number }[];
  /** Receita fechada por mês (AAAA-MM), últimos 6 meses com zeros. */
  receitaMensal?: { mes: string; valor: number }[];
  /** Receita fechada por dia no período — gráfico "Desempenho Geral". */
  receitaSerie?: { dia: string; valor: number }[];
  /** Rosca "Fontes de Leads": grupos fixos (Meta Ads, Google Ads, Indicação, Orgânico, Outros). */
  fontes?: { rotulo: string; valor: number; pct: number }[];
  /** Barras "Receita por Canal": receita ganha no período por grupo de fonte. */
  receitaPorCanal?: { canal: string; valor: number; pct: number }[];
  /** Insights determinísticos (sem LLM) calculados no servidor a partir dos números reais. */
  insights?: { icone: 'chart' | 'leads' | 'check2' | 'clock'; texto: string }[];
  /** Meta de receita do trimestre (settings do tenant) + realizado; null = não definida. */
  meta?: { valor: number; realizado: number } | null;
  atividades: { actor: string; acao: string; tone: string; createdAt: string }[];
  contatosRecentes: { id: string; nome: string; tag: string; valor: number }[];
}
export interface PipelineData {
  /** Funil exibido e a lista de funis (seletor quando houver mais de um). */
  pipelineId?: string | null;
  pipelines?: { id: string; nome: string; abertos: number }[];
  stages: { id: string; nome: string; cor: string; deals: { id: string; titulo: string; contato: string; valor: number; origem: string }[] }[];
}
export interface Contato {
  id: string; nome: string; email: string | null; telefone: string | null; empresa: string | null;
  companyId: string | null; tag: string; valor: number; ultimoContatoAt: string | null;
}
/** Página por cursor: `nextCursor: null` = acabou. */
export interface Pagina<T> { items: T[]; nextCursor: string | null }

export interface Contato360 {
  id: string; nome: string; email: string | null; telefone: string | null; empresa: string | null;
  tag: string; tags: string[]; valor: number; camposCustom: Record<string, unknown>;
  ultimoContatoAt: string | null; createdAt: string;
  /** "Não perturbe" (Q2.2): data em que foi marcado; null = recebe mensagens. */
  optedOutAt?: string | null; ownerId?: string | null;
  company: { id: string; nome: string; dominio: string | null; segmento: string | null } | null;
  negocios: { id: string; titulo: string; valor: number; status: string; stage: string; cor: string; origem: string | null }[];
  conversas: { id: string; canal: string; ultimaPrevia: string | null; ultimaHora: string | null; naoLidas: number }[];
  tarefas: Tarefa[];
  notas: Nota[];
  timeline: { id: string; actor: string; acao: string; tone: string; createdAt: string }[];
}
export interface Negocio360 {
  id: string; titulo: string; valor: number; origem: string | null; status: string;
  stage: { id: string; nome: string; cor: string } | null;
  contato: { id: string; nome: string; email: string | null; telefone: string | null } | null;
  createdAt: string; updatedAt: string; tarefas: Tarefa[]; notas: Nota[];
  /** Valores dos campos personalizados do negócio (Q2.3). */
  camposCustom?: Record<string, unknown>;
  /** Dono e motivo de perda (Q2.1). */
  ownerId?: string | null;
  motivoPerda?: { id: string; nome: string } | null;
  motivoPerdaObs?: string | null;
}
export interface Tarefa {
  id: string; titulo: string; descricao?: string | null; status: string; prioridade: string;
  dueAt: string | null; atrasada?: boolean; completedAt?: string | null;
  contato?: { id: string; nome: string } | null; negocio?: { id: string; titulo: string } | null;
}
export interface Nota { id: string; corpo: string; autor: string | null; createdAt: string }
export interface Empresa {
  id: string; nome: string; dominio: string | null; telefone: string | null; segmento: string | null;
  tamanho: string | null; site: string | null; contatos: number;
}
export interface Empresa360 {
  id: string; nome: string; dominio: string | null; telefone: string | null; endereco: string | null;
  segmento: string | null; tamanho: string | null; site: string | null; createdAt: string;
  contatos: { id: string; nome: string; email: string | null; telefone: string | null; tag: string }[];
  negocios: { id: string; titulo: string; valor: number; status: string; stage: string; cor: string; contato: string | null }[];
  valorAberto: number; tarefas: Tarefa[]; notas: Nota[];
  /** Valores dos campos personalizados da empresa (Q2.3). */
  camposCustom?: Record<string, unknown>;
}
export type Atendimento = 'ia' | 'humano';
const cacheConversa = new Map<string, { conversa: Promise<Conversa>; mensagens: Promise<{ id: string; total: number; temMais?: boolean; mensagens: MensagemConversa[] }> }>();

export interface Conversa {
  id: string; nome: string; canal: string; ultimaPrevia: string | null; naoLidas: number; ultimaHora: string | null;
  /** Quem responde agora (ADR-0030). */
  atendimento: Atendimento;
  agentId: string | null;
  assigneeId: string | null;
  handoffMotivo: string | null;
  /** ISO da última atividade (a lista é leve: as mensagens vêm de `crm.mensagens`). */
  atualizadaEm?: string;
  /** ISO da última mensagem: é o que a lista mostra (ver lib/hora-conversa.ts). */
  ultimaMensagemEm?: string | null;
  contato?: { id: string; telefone: string | null; email: string | null; fotoUrl?: string | null; empresa?: string | null; temFoto?: boolean; lead?: { fonte: string; rotulo: string; campanha: string | null } | null } | null;
  mensagens: { id: string; de: string; texto: string; hora: string | null; agentId?: string | null }[];
  /** Conversas omnichannel (db/063): DM ou comentário, aberta/resolvida e etiquetas do contato. */
  tipo?: 'dm' | 'comentario';
  status?: string;
  etiquetas?: string[];
  contextoExterno?: Record<string, string | undefined> | null;
}
export interface MensagemConversa {
  id: string; de: string; texto: string; hora: string | null; status?: string; agentId?: string | null; criadaEm?: string;
  /** Áudio/foto/documento (URL estável via /api/inbox-arquivo). */
  anexo?: AnexoMensagem | null;
  /** Escrita no WhatsApp do celular da clínica (não no KHUB). */
  peloCelular?: boolean;
  /** Nome da agente de IA que enviou (de='ia') — ex.: "Ana". */
  agentNome?: string | null;
  /** Origem (migration 036): automação que enviou (de='automacao') ou atendente que digitou (de='humano'). */
  workflowId?: string | null; workflowNome?: string | null;
  enviadoPorId?: string | null; enviadoPorNome?: string | null;
}
export interface EstadoAtendimento { id: string; atendimento: Atendimento; agentId: string | null; assigneeId: string | null; handoffMotivo: string | null }
export interface Atendente { identityId: string; nome: string; email: string; role: string; abertas: number }

/** A mensagem SEMPRE persiste; só a entrega externa pode ficar pendente (ADR-0008). */
export interface SendResult {
  id: string;
  hora: string;
  status: 'sent' | 'failed' | 'sem_telefone' | 'config_required' | 'unknown' | 'pending' | 'cancelled' | 'canal_desconectado' | 'bloqueado_dev' | 'midia_nao_suportada';
  erro: string | null;
  missing?: string[];
}

export interface SearchResult {
  tipo: 'contato' | 'negocio' | 'conversa';
  id: string;
  titulo: string;
  subtitulo: string;
  url: string;
}

export const crm = {
  overview: (periodo?: PeriodoDashboard) => req<Overview>(`overview${periodo ? `?periodo=${periodo}` : ''}`),
  /** Meta de receita do trimestre (card "Meta em foco" do Dashboard). */
  definirMetaReceita: (valor: number) => req<{ ok: boolean; valor: number }>('overview/meta', { method: 'PATCH', body: JSON.stringify({ valor }) }),
  search: (q: string) => req<SearchResult[]>(`search?q=${encodeURIComponent(q)}`),
  pipeline: (pipelineId?: string) => req<PipelineData>(`pipeline${pipelineId ? `?pipelineId=${encodeURIComponent(pipelineId)}` : ''}`),

  // ---- Contatos ----
  contacts: (opts: { q?: string; cursor?: string; limit?: number } = {}) => {
    const p = new URLSearchParams();
    if (opts.q) p.set('q', opts.q);
    if (opts.cursor) p.set('cursor', opts.cursor);
    if (opts.limit) p.set('limit', String(opts.limit));
    const qs = p.toString();
    return req<Pagina<Contato>>(`contacts${qs ? `?${qs}` : ''}`);
  },
  contact: (id: string) => req<Contato360>(`contacts/${id}`),
  createContact: (data: Record<string, unknown>) => req<{ id: string }>('contacts', { method: 'POST', body: JSON.stringify(data) }),
  updateContact: (id: string, data: Record<string, unknown>) => req<{ ok: boolean }>(`contacts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteContact: (id: string) => req<{ ok: boolean }>(`contacts/${id}`, { method: 'DELETE' }),

  // ---- Negócios ----
  deal: (id: string) => req<Negocio360>(`deals/${id}`),
  moveDeal: (id: string, stageId: string) => req<{ ok: boolean }>(`deals/${id}/stage`, { method: 'PATCH', body: JSON.stringify({ stageId }) }),
  createDeal: (data: Record<string, unknown>) => req<{ id: string }>('deals', { method: 'POST', body: JSON.stringify(data) }),
  updateDeal: (id: string, data: Record<string, unknown>) => req<{ ok: boolean }>(`deals/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteDeal: (id: string) => req<{ ok: boolean }>(`deals/${id}`, { method: 'DELETE' }),

  // ---- Empresas ----
  companies: (q?: string) => req<Empresa[]>(`companies${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  company: (id: string) => req<Empresa360>(`companies/${id}`),
  createCompany: (data: Record<string, unknown>) => req<{ id: string }>('companies', { method: 'POST', body: JSON.stringify(data) }),
  updateCompany: (id: string, data: Record<string, unknown>) => req<{ ok: boolean }>(`companies/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteCompany: (id: string) => req<{ ok: boolean }>(`companies/${id}`, { method: 'DELETE' }),

  // ---- Tarefas ----
  tasks: (filtro: 'todas' | 'abertas' | 'concluidas' | 'hoje' | 'atrasadas' = 'abertas') => req<Tarefa[]>(`tasks?filtro=${filtro}`),
  createTask: (data: Record<string, unknown>) => req<{ id: string }>('tasks', { method: 'POST', body: JSON.stringify(data) }),
  updateTask: (id: string, data: Record<string, unknown>) => req<{ ok: boolean }>(`tasks/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  toggleTask: (id: string) => req<{ ok: boolean; status: string }>(`tasks/${id}/toggle`, { method: 'POST' }),
  deleteTask: (id: string) => req<{ ok: boolean }>(`tasks/${id}`, { method: 'DELETE' }),

  // ---- Notas ----
  createNote: (data: Record<string, unknown>) => req<{ id: string; createdAt: string }>('notes', { method: 'POST', body: JSON.stringify(data) }),
  updateNote: (id: string, corpo: string) => req<{ ok: boolean }>(`notes/${id}`, { method: 'PATCH', body: JSON.stringify({ corpo }) }),
  deleteNote: (id: string) => req<{ ok: boolean }>(`notes/${id}`, { method: 'DELETE' }),

  // ---- Inbox ----
  /** Lista filtrada no servidor (canal, status, etiqueta, tipo, busca) — ver lib/conversas-filtro. */
  conversations: (qs = '') => req<Conversa[]>(`conversations${qs ? `?${qs}` : ''}`),
  /** Uma conversa só (tela de conversa do app não baixa a lista inteira). */
  conversa: (id: string) => req<Conversa>(`conversations/${id}`),
  /**
   * Pré-aquece conversa+mensagens no toque do item da lista: ao abrir, os
   * dados já estão a caminho (a tela consome com `conversaQuente`).
   */
  conversaQuente: (id: string) => {
    const c = cacheConversa.get(id);
    if (c) return c;
    const quente = { conversa: req<Conversa>(`conversations/${id}`), mensagens: req<{ id: string; total: number; temMais?: boolean; mensagens: MensagemConversa[] }>(`conversations/${id}/messages`) };
    cacheConversa.set(id, quente);
    // Vale por 15 s: dali em diante pode estar velha; some sozinha.
    setTimeout(() => { if (cacheConversa.get(id) === quente) cacheConversa.delete(id); }, 15_000);
    quente.conversa.catch(() => cacheConversa.delete(id));
    return quente;
  },
  atendentes: () => req<Atendente[]>('atendentes'),
  mudarAtendimento: (id: string, body: { acao: 'assumir' | 'devolver_ia' | 'atribuir'; agentId?: string; assigneeId?: string }) =>
    req<EstadoAtendimento>(`conversations/${id}/atendimento`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  /** Mensagens de UMA conversa (as 300 mais recentes) + total. */
  mensagens: (conversationId: string, antes?: string) => req<{ id: string; total: number; temMais?: boolean; mensagens: MensagemConversa[] }>(`conversations/${conversationId}/messages${antes ? `?antes=${encodeURIComponent(antes)}` : ''}`),
  marcarLida: (conversationId: string) => req<{ ok: boolean }>(`conversations/${conversationId}/lida`, { method: 'POST' }),
  sendMessage: (conversationId: string, texto: string, key: string = crypto.randomUUID()) =>
    req<SendResult>(`conversations/${conversationId}/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify({ texto }) }),
};
