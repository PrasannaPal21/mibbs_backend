import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { QuestionnaireModule } from '../questionnaire/questionnaire.module';
import { MarketingPlansModule } from '../marketing-plans/marketing-plans.module';
import { SpendModule } from '../spend/spend.module';
import { ReportsModule } from '../reports/reports.module';
import { FeedbackModule } from '../feedback/feedback.module';
import { WhatsappModule } from '../../providers/whatsapp/whatsapp.module';
import { ConversationStateService } from './conversation-state.service';
import { EventDedupService } from './event-dedup.service';
import { LinkingService } from './linking.service';
import { HandoffService } from './handoff.service';
import { MessageRendererService } from './message-renderer.service';
import { WhatsappAiService } from './whatsapp-ai.service';
import { DomainActionsService } from './actions/domain-actions.service';
import { OrchestratorService } from './orchestrator.service';
import { MetaWebhookController } from './meta-webhook.controller';
import { HandoffController } from './handoff.controller';

@Module({
  imports: [
    WhatsappModule,
    AuthModule,
    UsersModule,
    QuestionnaireModule,
    MarketingPlansModule,
    SpendModule,
    ReportsModule,
    FeedbackModule,
  ],
  controllers: [MetaWebhookController, HandoffController],
  providers: [
    ConversationStateService,
    EventDedupService,
    LinkingService,
    HandoffService,
    MessageRendererService,
    WhatsappAiService,
    DomainActionsService,
    OrchestratorService,
  ],
  exports: [OrchestratorService, EventDedupService, ConversationStateService, HandoffService],
})
export class WhatsappBotModule {}
