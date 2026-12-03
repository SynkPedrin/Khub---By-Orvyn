import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { CrmService } from './crm.service';
import { OrigemFotoController } from './origem-foto.controller';
import { AtribuicaoService } from './atribuicao.service';
import { AtribuicaoController } from './atribuicao.controller';
import { LinksRastreadosController } from './links-rastreados.controller';
import { LinksRastreadosService } from './links-rastreados.service';
import { CrmController } from './crm.controller';
import { ContatosController } from './contatos.controller';
import { ContatosMassaService } from './contatos-massa.service';
import { ContatosMesclaService } from './contatos-mescla.service';
import { ContatosViewsService } from './contatos-views.service';
import { CrmF2Controller } from './crm-f2.controller';
import { PipelinesController } from './pipelines.controller';
import { ComercialController } from './comercial.controller';
import { PipelinesService } from './pipelines.service';
import { ProposalsService } from './proposals.service';
import { CarteiraService } from './carteira.service';
import { ImportacaoService } from './importacao.service';
import { CompaniesService } from './companies.service';
import { CustomFieldsService } from './custom-fields.service';
import { CustomFieldsController } from './custom-fields.controller';
import { LostReasonsService } from './lost-reasons.service';
import { LostReasonsController } from './lost-reasons.controller';
import { NegociosMassaService } from './negocios-massa.service';
import { NegociosController } from './negocios.controller';
import { TasksService } from './tasks.service';
import { NotesService } from './notes.service';
import { LeadsService } from './leads.service';
import { AtendimentoService } from './messaging/atendimento.service';
import { StevoApiProvider } from './messaging/stevo-api.provider';
import { StevoApiEventosService } from './messaging/stevo-api-eventos.service';
import { StevoApiVinculoService } from './messaging/stevo-api-vinculo.service';
import { WhatsappSaudeService } from './messaging/whatsapp-saude.service';
import { GatilhosTagAgenteService } from './messaging/gatilhos-tag-agente.service';
import { StevoApiWebhookController } from './messaging/stevo-api-webhook.controller';
import { MessagesService } from './messaging/messages.service';
import { StevoProvider } from './messaging/stevo.provider';
import { StevoWebhookController } from './messaging/stevo-webhook.controller';
import { EvolutionProvider } from './messaging/evolution.provider';
import { EvolutionWebhookController } from './messaging/evolution-webhook.controller';
import { WhatsAppConnectionService } from './messaging/whatsapp-connection.service';
import { WhatsAppController } from './messaging/whatsapp.controller';
import { AvatarContatoService } from './messaging/avatar-contato.service';
import { CryptoService } from '../integrations/crypto.service';
import { InboxService } from './messaging/inbox.service';
import { InboxController } from './messaging/inbox.controller';
import { ConversasService } from './messaging/conversas.service';
import { SugestoesService } from './messaging/sugestoes.service';
import { CanaisController } from './messaging/canais/canais.controller';
import { CanaisService } from './messaging/canais/canais.service';
import { CanaisIngestaoService } from './messaging/canais/canais-ingestao.service';
import { MetaCanaisHttp, YoutubeHttp } from './messaging/canais/canais.http';
import { OpenWaProvider } from './messaging/openwa/openwa.provider';
import { OpenWaEventosService } from './messaging/openwa/openwa-eventos.service';
import { OpenWaHistoricoService } from './messaging/openwa/openwa-historico.service';
import { OpenWaConexaoService } from './messaging/openwa/openwa-conexao.service';
import { OpenWaController, OpenWaWebhookController, PublicOpenWaController } from './messaging/openwa/openwa.controllers';
import { PublicRateLimiter } from '../common/public-request';

@Module({
  imports: [RealtimeModule],
  // InboxController ANTES de CrmController: a rota literal
  // `conversations/contagens` precisa casar antes de `conversations/:id`
  // (o parâmetro comia 'contagens' e devolvia 400 'uuid is expected').
  controllers: [ContatosController, NegociosController, LostReasonsController, InboxController, CrmController, CrmF2Controller, CustomFieldsController, PipelinesController, ComercialController, OrigemFotoController, LinksRastreadosController, AtribuicaoController, StevoWebhookController, StevoApiWebhookController, EvolutionWebhookController, WhatsAppController, CanaisController, OpenWaWebhookController, OpenWaController, PublicOpenWaController],
  providers: [
    CrmService,
    AtribuicaoService,
    LinksRastreadosService,
    ContatosMassaService,
    ContatosMesclaService,
    ContatosViewsService,
    PipelinesService,
    ProposalsService,
    CarteiraService,
    ImportacaoService,
    CompaniesService,
    CustomFieldsService,
    LostReasonsService,
    NegociosMassaService,
    TasksService,
    NotesService,
    LeadsService,
    MessagesService,
    AtendimentoService,
    StevoApiProvider,
    StevoApiEventosService,
    StevoApiVinculoService,
    WhatsappSaudeService,
    GatilhosTagAgenteService,
    StevoProvider,
    EvolutionProvider,
    WhatsAppConnectionService,
    AvatarContatoService,
    InboxService,
    // Conversas omnichannel (db/063): filtros/contagens e canais conectados.
    ConversasService,
    SugestoesService,
    CanaisService,
    CanaisIngestaoService,
    MetaCanaisHttp,
    YoutubeHttp,
    // WhatsApp por QR Code próprio (open-wa na VPS, ADR-0058).
    OpenWaProvider,
    OpenWaEventosService,
    OpenWaHistoricoService,
    OpenWaConexaoService,
    PublicRateLimiter,
    // Instância própria (stateless, só depende de ConfigService) — evita
    // ciclo de import com IntegrationsModule, que é quem importa CrmModule.
    CryptoService,
  ],
  // superfície pública do CRM: quem age em nome do usuário (automations,
  // integrations, e a Nyro em F) entra por aqui — nunca no banco direto.
  exports: [CrmService, AtribuicaoService, AvatarContatoService, MessagesService, CanaisIngestaoService, AtendimentoService, StevoApiProvider, StevoApiEventosService, StevoApiVinculoService, WhatsappSaudeService, GatilhosTagAgenteService, OpenWaEventosService, LeadsService, TasksService, CompaniesService, NotesService, CustomFieldsService],
})
export class CrmModule {}
