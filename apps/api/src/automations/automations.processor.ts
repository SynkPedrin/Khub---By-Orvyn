import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { DelayedError, type Job } from 'bullmq';
import { RunsService, FILA_PASSOS, type PassoJob } from './runs.service';
import { TriggersService } from './triggers.service';
import { FILA_GATILHOS, type GatilhoJob } from '../events/domain-events.service';
import { GatilhosTagAgenteService } from '../crm/messaging/gatilhos-tag-agente.service';

/** Worker dos PASSOS: um job = um nó. Retry/backoff vêm do BullMQ. */
@Processor(FILA_PASSOS, { concurrency: 8 })
export class PassosProcessor extends WorkerHost {
  private readonly log = new Logger('Automations');

  constructor(private readonly runs: RunsService) {
    super();
  }

  async process(job: Job<PassoJob>, token?: string): Promise<void> {
    const r = await this.runs.processarPasso(job.data, job.attemptsMade + 1);
    // Job chegou antes do `scheduledAt`: volta para a fila atrasada pelo tempo
    // que falta (mesmo job, mesmo jobId), nunca é descartado. DelayedError diz
    // ao BullMQ que não é falha nem conclusão — não conta tentativa nem vai à DLQ.
    if (r?.adiantadoMs && r.adiantadoMs > 0) {
      await job.moveToDelayed(Date.now() + r.adiantadoMs, token);
      throw new DelayedError();
    }
  }

  /** Última tentativa falhou → dead-letter (PRD §7.2), com o run marcado. */
  @OnWorkerEvent('failed')
  async aoFalhar(job: Job<PassoJob>, erro: Error): Promise<void> {
    const tentativas = job.attemptsMade;
    const maximo = job.opts.attempts ?? 1;
    if (tentativas < maximo && erro.name !== 'UnrecoverableError') {
      this.log.warn(`passo ${job.data.noId} falhou (${tentativas}/${maximo}), vai tentar de novo: ${erro.message}`);
      return;
    }
    await this.runs.paraDlq(job.data, erro.message, tentativas).catch((e) => this.log.error(`falha ao gravar DLQ: ${(e as Error).message}`));
  }
}

/** Worker dos GATILHOS: casa evento de domínio com workflow ativo. */
@Processor(FILA_GATILHOS, { concurrency: 8 })
export class GatilhosProcessor extends WorkerHost {
  private readonly log = new Logger('Automations');

  constructor(
    private readonly triggers: TriggersService,
    private readonly gatilhosTag: GatilhosTagAgenteService,
  ) {
    super();
  }

  async process(job: Job<GatilhoJob>): Promise<void> {
    await this.triggers.processar(job.data);
    // Tag entrou no contato: os agentes com "gatilho por tag" agem na hora
    // (passar para a equipe / ligar a IA + mensagem), sem esperar o contato escrever.
    if (job.data.evento === 'contact.tagged') {
      const d = job.data.dados as { id?: unknown; tag?: unknown };
      if (typeof d.id === 'string' && typeof d.tag === 'string') {
        await this.gatilhosTag.aoTag(job.data.tenantId, d.id, d.tag, job.data.dedupeKey).catch((e: Error) => this.log.warn(`gatilho de tag do agente falhou: ${e.message}`));
      }
    }
  }

  @OnWorkerEvent('failed')
  aoFalhar(job: Job<GatilhoJob>, erro: Error): void {
    this.log.error(`gatilho ${job.data?.evento} falhou: ${erro.message}`);
  }
}
