import { ForbiddenException } from '@nestjs/common';
import { AprovacoesService, camposAlterados } from './aprovacoes.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { NotificationsService } from '../common/notifications.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { PushService } from '../push/push.service';
import type { AgencyService } from '../agency/agency.service';

const T = '11111111-1111-4111-8111-111111111111';
const MASTER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DRA = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const atualBase = {
  tipo: 'arte', titulo: 'Post Black Friday', status: 'pendente', versao: 1, enviadaEm: new Date('2026-11-28T10:00:00Z'), criadoPor: MASTER,
  conteudo: null, linkExterno: null, legenda: 'Legenda antiga', descricao: null, canal: 'Instagram', publicarEm: null, prazoEm: null, qtdArquivos: 1,
};

function montar(o: { atual?: Record<string, unknown>; clientes?: string[]; agencia?: boolean; temAgencia?: boolean } = {}) {
  const sqls: string[] = [];
  const params: unknown[][] = [];
  const tx = {
    $queryRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
      const sql = s.join('?');
      sqls.push(sql);
      params.push(v);
      if (sql.includes('FROM aprovacoes a WHERE a.tenant_id') && sql.includes('FOR UPDATE')) return [{ ...atualBase, ...o.atual }];
      if (sql.includes('FROM memberships m')) return (o.clientes ?? [DRA]).map((id) => ({ identity_id: id }));
      if (sql.includes('SELECT nome FROM users')) return [{ nome: 'Master KHUB' }];
      if (sql.includes('DELETE FROM aprovacao_arquivos')) return [{ nome: 'arte.jpg' }];
      return [];
    }),
    $executeRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => { sqls.push(s.join('?')); params.push(v); return 1; }),
  };
  const prisma = {
    withTenant: jest.fn(async (_t: string, w: (t: unknown) => Promise<unknown>) => w(tx)),
    $queryRaw: jest.fn(async () => [{ agencia: o.agencia ?? false, temAgencia: o.temAgencia ?? true }]),
  } as unknown as PrismaService;
  const notificadas: string[] = [];
  const notificacoes = { criar: jest.fn(async (_tx: unknown, _t: string, n: { identityId: string }) => { notificadas.push(n.identityId); return { id: `n-${n.identityId}`, identityId: n.identityId }; }) } as unknown as NotificationsService;
  const realtime = { publicar: jest.fn() } as unknown as RealtimeService;
  const push = { enviar: jest.fn(async (_t: string, para: string[] | null) => (para ? para.length : 99)) } as unknown as PushService;
  const agencia = { seletor: jest.fn(async () => [{ id: 'c1', tenantId: T, nome: 'Dra. Bárbara Lopes', status: 'active' }]) } as unknown as AgencyService;
  const svc = new AprovacoesService(prisma, notificacoes, realtime, push, agencia);
  return { svc, tx, sqls, params, notificadas, push, prisma };
}

describe('aprovações — quem é equipe e quem é avisado', () => {
  it('membro da agência dona da subconta é equipe; admin do CLIENTE não é', async () => {
    expect(await montar({ agencia: true }).svc.ehEquipe(T, MASTER, true)).toBe(true);
    expect(await montar({ agencia: false, temAgencia: true }).svc.ehEquipe(T, DRA, true)).toBe(false);
  });
  it('subconta sem agência (cliente direto): vale a permissão', async () => {
    expect(await montar({ agencia: false, temAgencia: false }).svc.ehEquipe(T, MASTER, true)).toBe(true);
    expect(await montar({ agencia: false, temAgencia: false }).svc.ehEquipe(T, DRA, false)).toBe(false);
  });
  it('quem não é equipe não monta nem edita peça', async () => {
    await expect(montar({ agencia: false }).svc.exigirEquipe(T, DRA, true)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('enviar avisa SÓ o cliente (sino + celular), nunca a equipe', async () => {
    const m = montar({ atual: { enviadaEm: null }, clientes: [DRA] });
    const r = await m.svc.enviar(T, MASTER, 'p1');
    expect(m.notificadas).toEqual([DRA]);
    expect(m.push.enviar).toHaveBeenCalledWith(T, [DRA], expect.objectContaining({ url: '/m/aprovacoes/p1' }));
    expect(r).toMatchObject({ avisados: 1, celulares: 1, semCliente: false });
    // a consulta de destinatários exclui membros da agência
    expect(m.sqls.find((s) => s.includes('FROM memberships m'))).toContain('NOT EXISTS');
  });
  it('sem ninguém do cliente na subconta: ninguém é avisado e a tela sabe disso', async () => {
    const m = montar({ atual: { enviadaEm: null }, clientes: [] });
    const r = await m.svc.enviar(T, MASTER, 'p1');
    expect(m.notificadas).toEqual([]);
    expect(r).toMatchObject({ avisados: 0, celulares: 0, semCliente: true });
  });
});

describe('aprovações — editar depois de enviar', () => {
  it('peça já enviada: salva, registra no histórico e NÃO avisa ninguém', async () => {
    const m = montar();
    const r = await m.svc.atualizar(T, 'p1', { legenda: 'Legenda nova', canal: 'Instagram' }, MASTER);
    expect(r).toEqual({ ok: true, alterados: ['legenda'], enviada: true });
    const i = m.sqls.findIndex((s) => s.includes('INSERT INTO aprovacao_comentarios'));
    expect(i).toBeGreaterThan(-1);
    expect(m.params[i]).toContain('✏️ Atualizou legenda');
    expect(m.push.enviar).not.toHaveBeenCalled();
    expect(m.notificadas).toEqual([]);
  });
  it('rascunho: salva sem histórico', async () => {
    const m = montar({ atual: { enviadaEm: null } });
    await m.svc.atualizar(T, 'p1', { legenda: 'x' }, MASTER);
    expect(m.sqls.some((s) => s.includes('INSERT INTO aprovacao_comentarios'))).toBe(false);
  });
  it('remover arquivo de peça enviada fica no histórico', async () => {
    const m = montar();
    await m.svc.removerArquivo(T, 'p1', 'a1', MASTER);
    const i = m.sqls.findIndex((s) => s.includes('INSERT INTO aprovacao_comentarios'));
    expect(m.params[i]).toContain('✏️ Removeu arte.jpg');
  });
  it('camposAlterados ignora o que não mudou de verdade (espaços, mesma data)', () => {
    const a = { ...atualBase, publicarEm: new Date('2026-12-01T12:00:00Z') } as Parameters<typeof camposAlterados>[0];
    expect(camposAlterados(a, { titulo: '  Post Black Friday ', publicarEm: '2026-12-01T12:00:00.000Z', canal: 'Instagram' })).toEqual([]);
    expect(camposAlterados(a, { titulo: 'Post novo', prazoEm: '2026-12-02T12:00:00Z', linkExterno: '' })).toEqual(['titulo', 'prazoEm']);
  });
});

describe('aprovações — painel do master por cliente', () => {
  it('lista as subcontas que ele vê com o que está parado', async () => {
    const m = montar();
    (m.tx.$queryRaw as jest.Mock).mockImplementationOnce(async () => [{ pendente: 2, ajustes: 1, recusado: 0, rascunhos: 3, aprovadasSemana: 4, ultimaAtividade: null }]);
    expect(await m.svc.porCliente(MASTER)).toEqual([{ clienteId: 'c1', tenantId: T, nome: 'Dra. Bárbara Lopes', pendente: 2, ajustes: 1, recusado: 0, rascunhos: 3, aprovadasSemana: 4, ultimaAtividade: null }]);
  });
});
