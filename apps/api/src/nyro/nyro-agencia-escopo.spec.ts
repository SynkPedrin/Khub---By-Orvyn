import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { NyroService } from './nyro.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { AgencyService } from '../agency/agency.service';

const EU = 'id-master';
const conversas = [
  { id: 'a1', titulo: 'Semana da agência', updatedAt: new Date(), contexto: { escopo: 'agencia' }, identityId: EU },
  { id: 'c1', titulo: 'Funil da Dra', updatedAt: new Date(), contexto: {}, identityId: EU },
  { id: 'a2', titulo: 'Agência de outra pessoa', updatedAt: new Date(), contexto: { escopo: 'agencia' }, identityId: 'id-outro' },
];

function montar(o: { agencia?: boolean } = {}) {
  const usados: string[] = [];
  const tx = {
    nyroConversation: {
      findMany: jest.fn(async ({ where }: { where: { identityId: string } }) => conversas.filter((c) => c.identityId === where.identityId)),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const c = conversas.find((x) => x.id === where.id);
        return c ? { ...c, mensagens: [], acoes: [] } : null;
      }),
    },
  };
  const prisma = { withTenant: jest.fn(async (t: string, w: (x: unknown) => Promise<unknown>) => { usados.push(t); return w(tx); }) } as unknown as PrismaService;
  const agencia = {
    meuContexto: jest.fn(async () => (o.agencia === false ? null : { agencyId: 'ag', nome: 'KROMA' })),
    tenantBase: jest.fn(async () => ({ agencyId: 'ag', nome: 'KROMA', tenantId: 'tenant-base' })),
  } as unknown as AgencyService;
  const svc = new NyroService(prisma, {} as never, {} as never, {} as never, agencia);
  return { svc, usados };
}

describe('NICO: conversas da agência x do cliente (ADR-0060)', () => {
  it('no cliente, as conversas da agência não aparecem', async () => {
    const { svc } = montar();
    expect((await svc.listarConversas('tenant-dra', EU)).map((c) => c.id)).toEqual(['c1']);
  });
  it('no modo agência: só as da agência de QUEM pergunta, lidas da subconta-base', async () => {
    const m = montar();
    expect((await m.svc.listarConversas('tenant-dra', EU, 'agencia')).map((c) => c.id)).toEqual(['a1']);
    expect(m.usados).toEqual(['tenant-base']);
  });
  it('conversa da agência não abre pelo modo cliente, nem a de outra pessoa pelo modo agência', async () => {
    const { svc } = montar();
    await expect(svc.verConversa('tenant-base', 'a1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.verConversa('tenant-dra', 'a2', 'agencia', EU)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.verConversa('tenant-dra', 'a1', 'agencia', EU)).resolves.toMatchObject({ id: 'a1' });
  });
  it('quem não é de agência não usa o modo agência', async () => {
    await expect(montar({ agencia: false }).svc.listarConversas('t', EU, 'agencia')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
