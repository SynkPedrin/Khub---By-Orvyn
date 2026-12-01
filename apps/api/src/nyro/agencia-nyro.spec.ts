import { AgenciaNyro, normalizar, prazoIso, resolverPorNome } from './agencia-nyro';
import type { ToolExecutorService } from './tool-executor.service';
import type { AgencyService } from '../agency/agency.service';
import type { AgencyDailyService } from '../agency/daily/daily.service';
import type { AprovacoesService } from '../aprovacoes/aprovacoes.service';

const EU = 'm-eu';
const base = {
  eu: EU, role: 'admin', podeEditar: true, fuso: 'America/Sao_Paulo',
  membros: [{ id: EU, nome: 'Pedro Master', role: 'admin', email: '' }, { id: 'm-mat', nome: 'Matheus Rial Alves', role: 'member', email: '' }, { id: 'm-mar', nome: 'Mariana', role: 'member', email: '' }],
  clientes: [{ id: 'c-dra', nome: 'Dra. Bárbara Lopes' }, { id: 'c-studio', nome: 'Studio da Beleza' }],
};

function montar() {
  const handlers = new Map<string, (a: Record<string, unknown>, ctx: never) => Promise<unknown>>();
  const executor = { registrarHandler: (n: string, f: (a: Record<string, unknown>, ctx: never) => Promise<unknown>) => handlers.set(n, f) } as unknown as ToolExecutorService;
  const tarefa = (d: Record<string, unknown>) => ({ id: 't1', numero: 7, titulo: d.titulo ?? 'x', status: 'a_fazer', prioridade: 'normal', prazoEm: d.prazoEm ?? null, cliente: d.clientId ? { nome: 'Dra. Bárbara Lopes' } : null, responsavel: d.responsavelId ? { nome: 'Matheus Rial Alves' } : null });
  const daily = {
    base: jest.fn(async () => base),
    listar: jest.fn(async () => []),
    criar: jest.fn(async (_i: string, d: Record<string, unknown>) => tarefa(d)),
    atualizar: jest.fn(async (_i: string, _id: string, d: Record<string, unknown>) => tarefa(d)),
    adicionarItem: jest.fn(async () => ({})),
    comentar: jest.fn(async () => ({ id: 'k1' })),
  } as unknown as AgencyDailyService;
  const agency = {
    overview: jest.fn(async () => ({ totalClientes: 2 })),
    listarClientes: jest.fn(async () => [{ id: 'c-dra', nome: 'Dra. Bárbara Lopes' }]),
    detalheCliente: jest.fn(async (_i: string, id: string) => ({ id })),
    criarCliente: jest.fn(async (_i: string, d: { nome: string }) => ({ id: 'c-novo', displayName: d.nome })),
  } as unknown as AgencyService;
  const aprovacoes = { porCliente: jest.fn(async () => []) } as unknown as AprovacoesService;
  new AgenciaNyro(executor, agency, daily, aprovacoes).onModuleInit();
  const ctx = { identityId: 'id-1', tenantId: 't', nicho: null, subespecialidade: null, escopo: 'agencia' } as never;
  const rodar = (n: string, a: Record<string, unknown>) => handlers.get(n)!(a, ctx);
  return { handlers, daily, agency, rodar };
}

describe('NICO modo agência — execução das tools (ADR-0060)', () => {
  it('registra todas as tools da agência', () => {
    expect([...montar().handlers.keys()].sort()).toEqual(['agencia_aprovacoes', 'agencia_atualizar_tarefa', 'agencia_comentar_tarefa', 'agencia_criar_subconta', 'agencia_criar_tarefa', 'agencia_equipe', 'agencia_listar_tarefas', 'agencia_ver_cliente', 'agencia_visao_geral']);
  });

  it('criar tarefa resolve cliente e pessoa por nome, prazo ao meio-dia de Brasília e checklist', async () => {
    const m = montar();
    const r = await m.rodar('agencia_criar_tarefa', { titulo: 'Cronograma de dezembro', cliente: 'dra barbara', responsavel: 'matheus', prazo: '2026-12-05', checklist: ['Pauta', 'Artes'] });
    expect(m.daily.criar).toHaveBeenCalledWith('id-1', { titulo: 'Cronograma de dezembro', clientId: 'c-dra', responsavelId: 'm-mat', prazoEm: '2026-12-05T15:00:00.000Z' });
    expect(m.daily.adicionarItem).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ criada: true, checklist: 2 });
  });

  it('responsável "eu" é quem pediu; cliente "interno" é tarefa da agência', async () => {
    const m = montar();
    await m.rodar('agencia_criar_tarefa', { titulo: 'Reunião de pauta', cliente: 'interno', responsavel: 'eu' });
    expect(m.daily.criar).toHaveBeenCalledWith('id-1', { titulo: 'Reunião de pauta', clientId: null, responsavelId: EU });
  });

  it('nome ambíguo ou inexistente vira erro para a NICO perguntar (nunca chuta)', async () => {
    const m = montar();
    await expect(m.rodar('agencia_criar_tarefa', { titulo: 'x', responsavel: 'ma' })).rejects.toThrow(/mais de uma pessoa/);
    await expect(m.rodar('agencia_criar_tarefa', { titulo: 'x', cliente: 'Padaria' })).rejects.toThrow(/não achei o cliente/);
    expect(m.daily.criar).not.toHaveBeenCalled();
  });

  it('atualizar: prazo "sem" limpa, arquivar, e nada para mudar é recusado', async () => {
    const m = montar();
    await m.rodar('agencia_atualizar_tarefa', { tarefaId: '11111111-1111-4111-8111-111111111111', status: 'concluida', prazo: 'sem', arquivar: true });
    expect(m.daily.atualizar).toHaveBeenCalledWith('id-1', '11111111-1111-4111-8111-111111111111', { status: 'concluida', prazoEm: null, arquivada: true });
    await expect(m.rodar('agencia_atualizar_tarefa', { tarefaId: '11111111-1111-4111-8111-111111111111' })).rejects.toThrow(/nada para alterar/);
  });

  it('criar subconta não duplica cliente que já existe', async () => {
    const m = montar();
    expect(await m.rodar('agencia_criar_subconta', { nome: 'studio da beleza' })).toMatchObject({ criada: false });
    expect(m.agency.criarCliente).not.toHaveBeenCalled();
    expect(await m.rodar('agencia_criar_subconta', { nome: 'Padaria Pão Quente', nicho: 'alimentação' })).toMatchObject({ criada: true, cliente: { nome: 'Padaria Pão Quente' } });
  });

  it('listar tarefas traduz nomes para os filtros do Daily', async () => {
    const m = montar();
    await m.rodar('agencia_listar_tarefas', { cliente: 'Studio', responsavel: 'eu', status: ['a_fazer', 'em_andamento'], prazo: 'atrasadas' });
    expect(m.daily.listar).toHaveBeenCalledWith('id-1', { escopo: 'todas', cliente: 'c-studio', responsavel: 'eu', status: 'a_fazer,em_andamento', prazo: 'atrasadas' });
  });
});

describe('ajudantes', () => {
  it('normalizar ignora acento e caixa', () => expect(normalizar('  Dra.  Bárbara ')).toBe('dra barbara'));
  it('resolverPorNome prefere o nome exato', () => {
    const l = [{ n: 'Ana' }, { n: 'Ana Paula' }];
    expect(resolverPorNome(l, 'ana', (x) => x.n, 'a pessoa')).toEqual({ n: 'Ana' });
  });
  it('prazo AAAA-MM-DD vira meio-dia no fuso; ISO completo passa', () => {
    expect(prazoIso('2026-12-24', 'America/Sao_Paulo')).toBe('2026-12-24T15:00:00.000Z');
    expect(prazoIso('2026-12-24T09:30:00-03:00')).toBe('2026-12-24T12:30:00.000Z');
  });
});
