import { type DynamicModule, Module } from '@nestjs/common';
import { AgentReportsModule } from './agent-reports/agent-reports.module.js';
import { ModelComparisonsModule } from './model-comparisons/model-comparisons.module.js';
import { CommercialChainsModule } from './commercial-chains/commercial-chains.module.js';
import { ApprovalsModule } from './approvals/approvals.module.js';
import { BankModule } from './bank/bank.module.js';
import { PaymentMatchesModule } from './payment-matches/payment-matches.module.js';
import { FicPaymentsModule } from './fic-payments/fic-payments.module.js';
import { ExpensesModule } from './expenses/expenses.module.js';
import { ManagementAccountsModule } from './management-accounts/management-accounts.module.js';
import { ActionsModule } from './actions/actions.module.js';
import { BackupsModule } from './backups/backups.module.js';
import { RetentionModule } from './retention/retention.module.js';
import { InterruptedWorkModule } from './interrupted-work/interrupted-work.module.js';
import { AuthController } from './auth/auth.controller.js';
import { CalendarModule } from './calendar/calendar.module.js';
import { ClientsModule } from './clients/clients.module.js';
import { CommissionsModule } from './commissions/commissions.module.js';
import { ContractsModule } from './contracts/contracts.module.js';
import { CoreModule, type CoreOptions } from './core.module.js';
import { DeadlinesModule } from './deadlines/deadlines.module.js';
import { EventsModule } from './events/events.module.js';
import type { EventStreamSettings } from './events/event-stream-settings.js';
import { FinanceModule } from './finance/finance.module.js';
import { GatesModule } from './gates/gates.module.js';
import { GovernanceModule } from './governance/governance.module.js';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { ImportsModule } from './imports/imports.module.js';
import { InitiativesModule } from './initiatives/initiatives.module.js';
import { DelegationsModule } from './delegations/delegations.module.js';
import { ConnectionsModule } from './connections/connections.module.js';
import { WorkerStatusModule } from './worker-status/worker-status.module.js';
import { AgentOverviewModule } from './agent-overview/agent-overview.module.js';
import { AgentTasksModule } from './agent-tasks/agent-tasks.module.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { LeadsModule } from './leads/leads.module.js';
import { MailModule } from './mail/mail.module.js';
import { MeController } from './me/me.controller.js';
import { ModelsModule } from './models/models.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OpportunitiesModule } from './opportunities/opportunities.module.js';
import { OutboundEmailsModule } from './outbound-emails/outbound-emails.module.js';
import { SubscriptionsModule } from './subscriptions/subscriptions.module.js';
import { ServiceCatalogModule } from './service-catalog/service-catalog.module.js';
import { SuppliersModule } from './suppliers/suppliers.module.js';
import { TaxPaymentsModule } from './tax-payments/tax-payments.module.js';
import { ThemeModule } from './theme/theme.module.js';

export interface AppOptions extends CoreOptions {
  /** Tempi e tetto del flusso degli eventi (le prove li accorciano). */
  eventStream?: Partial<EventStreamSettings>;
}

@Module({})
export class AppModule {
  static register(options: AppOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.register(options),
        ClientsModule,
        SuppliersModule,
        ServiceCatalogModule,
        OpportunitiesModule,
        LeadsModule,
        DeadlinesModule,
        ContractsModule,
        SubscriptionsModule,
        TaxPaymentsModule,
        GovernanceModule,
        ApprovalsModule,
        ImportsModule,
        MailModule,
        OutboundEmailsModule,
        CalendarModule,
        InvoicesModule,
        CommissionsModule,
        FinanceModule,
        NotificationsModule,
        ThemeModule,
        ModelsModule,
        AgentReportsModule,
        ModelComparisonsModule,
        CommercialChainsModule,
        InitiativesModule,
        AgentTasksModule,
        DelegationsModule,
        AgentOverviewModule,
        ConnectionsModule,
        WorkerStatusModule,
        GatesModule,
        BankModule,
        PaymentMatchesModule,
        FicPaymentsModule,
        ExpensesModule,
        ManagementAccountsModule,
        ActionsModule,
        BackupsModule,
        RetentionModule,
        InterruptedWorkModule,
        EventsModule.register(options.eventStream),
      ],
      controllers: [HealthController, AuthController, MeController],
      providers: [HealthService],
    };
  }
}
