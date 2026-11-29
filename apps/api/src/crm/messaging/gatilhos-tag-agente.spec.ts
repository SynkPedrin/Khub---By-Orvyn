import { GatilhosTagAgenteService } from './gatilhos-tag-agente.service';
import { gatilhosDaTag, mensagemComNome } from '../../common/gatilhos-tag-agente';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AtendimentoService } from './atendimento.service';
import type { MessagesService } from './messages.service';

const T = '00000000-0000-0000-0000-0000000000aa';
const CARO = { id: 'ag-carol', nome: 'Carol', status: 'ativo', config: { gatilhosTag: [] as unknown[] } };

function montar(o: { agentes?: unknown[]; conv?: Record<string, unknown> | null; contato?: Record<string, unknown> | null; tags?: string[] } = {}) {
  const update = jest.fn(async () => ({}));
  const criarConv = jest.fn(async () => ({ id: 'conv-nova' }));
  const tx = {
    agent: { findMany: jest.fn(async () => o.agentes ?? [CARO]) },
    contact: {
      findUnique: jest.fn(async (q: { select: Record<string, boolean> }) => (q.select.tags ? { tags: o.tags ?? [] } : o.contato === undefined ? { nome: 'Maria Souza', telefone: '5518999990000', optedOutAt: null } : o.contato)),
      update,
    },
    conversation: { findFirst: jest.fn(async () => (o.conv === undefined ? { id: 'conv1', atendimento: 'ia', agentId: 'ag-carol' } : o.conv)), create: criarConv },
  };
  const prisma = { withTenant: jest.fn(async (_t: string, fn: (x: typeof tx) => unknown) => fn(tx)) } as unknown as PrismaService;
  const atendimento = { transferirParaHumano: jest.fn(async () => ({})), ativarIaSistema: jest.fn(async () => ({})) };
  const mensagens = { send: jest.fn(async () => ({ status: 'sent' })) };
  const svc = new GatilhosTagAgenteService(prisma, atendimento as unknown as AtendimentoService, mensagens as unknown as MessagesService);
  return { svc, atendimento, mensagens, update, criarConv };
}
const agenteCom = (...gatilhos: unknown[]) => ({ ...CARO, config: { gatilhosTag: gatilhos } });

describe('gatilhos por tag do agente', () => {
  it('helpers: casa a tag sem maiúscula/acento, ignora inativo/inválido; {{nome}} vira o primeiro nome', () => {
    const cfg = { gatilhosTag: [{ id: 'a', tag: 'Atendimento Humano' }, { id: 'b', tag: 'atendimento humano', ativo: false }, { id: 'c' }] };
    expect(gatilhosDaTag(cfg, 'ATENDIMENTO HUMANO').map((g) => g.id)).toEqual(['a']);
    expect(gatilhosDaTag(null, 'x')).toEqual([]);
    expect(mensagemComNome('Oi, {{nome}}! Tudo bem?', 'maria souza')).toBe('Oi, Maria! Tudo bem?');
    expect(mensagemComNome('Oi, {{nome}}! Tudo bem?', '5518999990000')).toBe('Oi! Tudo bem?');
  });

  it('transferir: com a IA do agente na conversa, avisa (como o agente) e entrega para a equipe', async () => {
    const m = montar({ agentes: [agenteCom({ id: 'g1', tag: 'humano', acao: 'transferir', mensagem: 'Oi {{nome}}, vou te passar para a equipe 💜' })] });
    const r = await m.svc.aoTag(T, 'c1', 'Humano', 'ev1');
    expect(r[0]).toMatchObject({ feito: true, mensagemEnviada: true, acao: 'transferir' });
    expect(m.mensagens.send).toHaveBeenCalledWith(T, 'conv1', 'Oi Maria, vou te passar para a equipe 💜', 'gtag:ev1:ag-carol:g1', undefined, { tipo: 'ia', agentId: 'ag-carol' });
    expect(m.atendimento.transferirParaHumano).toHaveBeenCalledWith(T, 'conv1', expect.stringContaining('humano'), { tipo: 'ia', agentId: 'ag-carol' });
    // ordem: avisa antes de transferir
    expect(m.mensagens.send.mock.invocationCallOrder[0]).toBeLessThan(m.atendimento.transferirParaHumano.mock.invocationCallOrder[0]);
  });

  it('transferir: conversa já com a equipe não recebe mensagem nem é mexida', async () => {
    const m = montar({ conv: { id: 'conv1', atendimento: 'humano', agentId: null }, agentes: [agenteCom({ id: 'g1', tag: 'humano', mensagem: 'x' })] });
    const r = await m.svc.aoTag(T, 'c1', 'humano', 'ev2');
    expect(r[0].feito).toBe(false);
    expect(m.mensagens.send).not.toHaveBeenCalled();
    expect(m.atendimento.transferirParaHumano).not.toHaveBeenCalled();
  });

  it('ativar_ia: lead sem conversa (formulário/Lead Ads) ganha conversa, IA ligada e mensagem de boas-vindas', async () => {
    const m = montar({ conv: null, agentes: [agenteCom({ id: 'g2', tag: 'lead ads', acao: 'ativar_ia', mensagem: 'Oi, {{nome}}! Aqui é a Carol.' })] });
    const r = await m.svc.aoTag(T, 'c1', 'Lead Ads', 'ev3');
    expect(r[0]).toMatchObject({ feito: true, mensagemEnviada: true });
    expect(m.criarConv).toHaveBeenCalled();
    expect(m.atendimento.ativarIaSistema).toHaveBeenCalledWith(T, 'conv-nova', 'ag-carol');
    expect(m.mensagens.send).toHaveBeenCalledWith(T, 'conv-nova', 'Oi, Maria! Aqui é a Carol.', expect.any(String), undefined, { tipo: 'ia', agentId: 'ag-carol' });
  });

  it('ativar_ia com agente pausado não liga nada (motivo claro)', async () => {
    const m = montar({ agentes: [{ ...agenteCom({ id: 'g2', tag: 'ia', acao: 'ativar_ia' }), status: 'pausado' }] });
    const r = await m.svc.aoTag(T, 'c1', 'ia', 'ev4');
    expect(r[0]).toMatchObject({ feito: false });
    expect(r[0].motivo).toMatch(/pausado/);
    expect(m.atendimento.ativarIaSistema).not.toHaveBeenCalled();
  });

  it('removerTag: tira a tag depois de agir (pode acionar de novo); contato em "não perturbe" não recebe mensagem', async () => {
    const m = montar({ tags: ['Humano', 'vip'], contato: { nome: 'Ana', telefone: '5511', optedOutAt: new Date() }, agentes: [agenteCom({ id: 'g1', tag: 'humano', mensagem: 'x', removerTag: true })] });
    await m.svc.aoTag(T, 'c1', 'humano', 'ev5');
    expect(m.mensagens.send).not.toHaveBeenCalled();
    expect(m.atendimento.transferirParaHumano).toHaveBeenCalled();
    expect(m.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { tags: ['vip'] } });
  });

  it('tag sem gatilho configurado: não faz nada', async () => {
    const m = montar({ agentes: [agenteCom({ id: 'g1', tag: 'humano' })] });
    expect(await m.svc.aoTag(T, 'c1', 'vip', 'ev6')).toEqual([]);
  });
});
