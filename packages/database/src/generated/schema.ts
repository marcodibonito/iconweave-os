import { pgTable, uuid, text, timestamp, foreignKey, unique, uniqueIndex, check, char, boolean, numeric, date, integer, index, bigint, primaryKey, pgView } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"



export const organizations = pgTable("organizations", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	name: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
});

export const users = pgTable("users", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	email: text().notNull(),
	fullName: text("full_name").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "users_organization_id_fkey"
		}),
	unique("users_organization_id_id_uq").on(table.id, table.organizationId),
	unique("users_organization_id_email_key").on(table.organizationId, table.email),
]);

export const suppliers = pgTable("suppliers", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	kind: text().notNull(),
	name: text().notNull(),
	vatNumber: text("vat_number"),
	taxCode: text("tax_code"),
	email: text(),
	phone: text(),
	status: text().default('active').notNull(),
	ficSupplierId: text("fic_supplier_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("suppliers_fic_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.ficSupplierId.asc().nullsLast().op("text_ops")).where(sql`(fic_supplier_id IS NOT NULL)`),
	uniqueIndex("suppliers_vat_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.vatNumber.asc().nullsLast().op("text_ops")).where(sql`(vat_number IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "suppliers_organization_id_fkey"
		}),
	unique("suppliers_organization_id_id_uq").on(table.id, table.organizationId),
	check("suppliers_kind_check", sql`kind = ANY (ARRAY['supplier'::text, 'sales_agent'::text])`),
	check("suppliers_status_check", sql`status = ANY (ARRAY['active'::text, 'inactive'::text])`),
]);

export const clients = pgTable("clients", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	kind: text().notNull(),
	name: text().notNull(),
	vatNumber: text("vat_number"),
	taxCode: text("tax_code"),
	sdiCode: text("sdi_code"),
	pec: text(),
	email: text(),
	phone: text(),
	address: text(),
	city: text(),
	province: text(),
	postalCode: text("postal_code"),
	country: char({ length: 2 }).default('IT').notNull(),
	status: text().default('prospect').notNull(),
	ficClientId: text("fic_client_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("clients_fic_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.ficClientId.asc().nullsLast().op("uuid_ops")).where(sql`(fic_client_id IS NOT NULL)`),
	uniqueIndex("clients_vat_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.vatNumber.asc().nullsLast().op("uuid_ops")).where(sql`(vat_number IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "clients_organization_id_fkey"
		}),
	unique("clients_organization_id_id_uq").on(table.id, table.organizationId),
	check("clients_kind_check", sql`kind = ANY (ARRAY['company'::text, 'person'::text])`),
	check("clients_status_check", sql`status = ANY (ARRAY['prospect'::text, 'active'::text, 'inactive'::text])`),
]);

export const clientContacts = pgTable("client_contacts", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	clientId: uuid("client_id").notNull(),
	fullName: text("full_name").notNull(),
	role: text(),
	email: text(),
	phone: text(),
	isPrimary: boolean("is_primary").default(false).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("client_contacts_primary_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.clientId.asc().nullsLast().op("uuid_ops")).where(sql`is_primary`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "client_contacts_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId],
			foreignColumns: [clients.organizationId, clients.id],
			name: "client_contacts_client_id_fkey"
		}),
]);

export const leads = pgTable("leads", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	source: text().notNull(),
	sourceRef: text("source_ref"),
	receivedAt: timestamp("received_at", { withTimezone: true, mode: 'string' }).notNull(),
	contactName: text("contact_name"),
	companyName: text("company_name"),
	email: text(),
	phone: text(),
	message: text(),
	legalBasis: text("legal_basis").notNull(),
	status: text().default('new').notNull(),
	discardedReason: text("discarded_reason"),
	clientId: uuid("client_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("leads_source_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.source.asc().nullsLast().op("uuid_ops"), table.sourceRef.asc().nullsLast().op("text_ops")).where(sql`(source_ref IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "leads_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId],
			foreignColumns: [clients.organizationId, clients.id],
			name: "leads_client_id_fkey"
		}),
	unique("leads_organization_id_id_uq").on(table.id, table.organizationId),
	check("leads_source_check", sql`source = ANY (ARRAY['site_form'::text, 'email'::text, 'referral'::text, 'manual'::text])`),
	check("leads_status_check", sql`status = ANY (ARRAY['new'::text, 'qualifying'::text, 'qualified'::text, 'discarded'::text, 'converted'::text])`),
	check("leads_converted_client_ck", sql`(status <> 'converted'::text) OR (client_id IS NOT NULL)`),
	check("leads_discarded_reason_ck", sql`(status <> 'discarded'::text) OR (btrim(COALESCE(discarded_reason, ''::text)) <> ''::text)`),
]);

export const opportunities = pgTable("opportunities", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	clientId: uuid("client_id").notNull(),
	leadId: uuid("lead_id"),
	salesAgentId: uuid("sales_agent_id"),
	title: text().notNull(),
	stage: text().default('open').notNull(),
	estimatedValue: numeric("estimated_value", { precision: 14, scale:  2 }),
	currency: char({ length: 3 }).default('EUR').notNull(),
	expectedCloseDate: date("expected_close_date"),
	lostReason: text("lost_reason"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "opportunities_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId],
			foreignColumns: [clients.organizationId, clients.id],
			name: "opportunities_client_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.leadId],
			foreignColumns: [leads.organizationId, leads.id],
			name: "opportunities_lead_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.salesAgentId],
			foreignColumns: [suppliers.organizationId, suppliers.id],
			name: "opportunities_sales_agent_id_fkey"
		}),
	unique("opportunities_organization_id_id_uq").on(table.id, table.organizationId),
	check("opportunities_stage_check", sql`stage = ANY (ARRAY['open'::text, 'proposal'::text, 'won'::text, 'lost'::text])`),
	check("opportunities_lost_reason_ck", sql`(stage <> 'lost'::text) OR (btrim(COALESCE(lost_reason, ''::text)) <> ''::text)`),
]);

export const proposals = pgTable("proposals", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	opportunityId: uuid("opportunity_id").notNull(),
	version: integer().notNull(),
	status: text().default('draft').notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	validUntil: date("valid_until"),
	payloadHash: text("payload_hash"),
	approvalRequestId: uuid("approval_request_id"),
	documentRef: text("document_ref"),
	sentAt: timestamp("sent_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "proposals_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.opportunityId],
			foreignColumns: [opportunities.organizationId, opportunities.id],
			name: "proposals_opportunity_id_fkey"
		}),
	unique("proposals_organization_id_id_uq").on(table.id, table.organizationId),
	unique("proposals_opportunity_id_version_key").on(table.opportunityId, table.version),
	check("proposals_status_check", sql`status = ANY (ARRAY['draft'::text, 'pending_approval'::text, 'approved'::text, 'sent'::text, 'accepted'::text, 'rejected'::text, 'expired'::text])`),
]);

export const contracts = pgTable("contracts", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	clientId: uuid("client_id").notNull(),
	proposalId: uuid("proposal_id"),
	code: text().notNull(),
	title: text().notNull(),
	kind: text().notNull(),
	status: text().default('draft').notNull(),
	signedOn: date("signed_on"),
	startsOn: date("starts_on"),
	endsOn: date("ends_on"),
	autoRenew: boolean("auto_renew").default(false).notNull(),
	renewalNoticeDays: integer("renewal_notice_days"),
	totalAmount: numeric("total_amount", { precision: 14, scale:  2 }),
	currency: char({ length: 3 }).default('EUR').notNull(),
	documentRef: text("document_ref"),
	documentChecksum: text("document_checksum"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "contracts_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId],
			foreignColumns: [clients.organizationId, clients.id],
			name: "contracts_client_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.proposalId],
			foreignColumns: [proposals.organizationId, proposals.id],
			name: "contracts_proposal_id_fkey"
		}),
	unique("contracts_organization_id_id_uq").on(table.id, table.organizationId),
	unique("contracts_organization_id_code_key").on(table.organizationId, table.code),
	check("contracts_kind_check", sql`kind = ANY (ARRAY['one_off'::text, 'recurring'::text])`),
	check("contracts_status_check", sql`status = ANY (ARRAY['draft'::text, 'active'::text, 'suspended'::text, 'terminated'::text, 'expired'::text])`),
]);

export const subscriptions = pgTable("subscriptions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	direction: text().notNull(),
	clientId: uuid("client_id"),
	supplierId: uuid("supplier_id"),
	contractId: uuid("contract_id"),
	serviceName: text("service_name").notNull(),
	period: text().notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	startsOn: date("starts_on").notNull(),
	nextRenewalOn: date("next_renewal_on").notNull(),
	autoRenew: boolean("auto_renew").default(true).notNull(),
	renewalNoticeDays: integer("renewal_notice_days"),
	status: text().default('active').notNull(),
	cancelledOn: date("cancelled_on"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("subscriptions_renewal_idx").using("btree", table.organizationId.asc().nullsLast().op("date_ops"), table.direction.asc().nullsLast().op("date_ops"), table.status.asc().nullsLast().op("date_ops"), table.nextRenewalOn.asc().nullsLast().op("date_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "subscriptions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId],
			foreignColumns: [clients.organizationId, clients.id],
			name: "subscriptions_client_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.supplierId],
			foreignColumns: [suppliers.organizationId, suppliers.id],
			name: "subscriptions_supplier_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.contractId],
			foreignColumns: [contracts.organizationId, contracts.id],
			name: "subscriptions_contract_id_fkey"
		}),
	unique("subscriptions_organization_id_id_uq").on(table.id, table.organizationId),
	check("subscriptions_direction_check", sql`direction = ANY (ARRAY['sold'::text, 'purchased'::text])`),
	check("subscriptions_period_check", sql`period = ANY (ARRAY['monthly'::text, 'quarterly'::text, 'semiannual'::text, 'yearly'::text])`),
	check("subscriptions_status_check", sql`status = ANY (ARRAY['active'::text, 'suspended'::text, 'cancelled'::text])`),
	check("subscriptions_check", sql`((direction = 'sold'::text) AND (client_id IS NOT NULL) AND (contract_id IS NOT NULL) AND (supplier_id IS NULL)) OR ((direction = 'purchased'::text) AND (supplier_id IS NOT NULL) AND (client_id IS NULL))`),
]);

export const invoices = pgTable("invoices", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	direction: text().notNull(),
	documentType: text("document_type").default('invoice').notNull(),
	ficDocumentId: text("fic_document_id").notNull(),
	number: text().notNull(),
	issueDate: date("issue_date").notNull(),
	clientId: uuid("client_id"),
	supplierId: uuid("supplier_id"),
	netAmount: numeric("net_amount", { precision: 14, scale:  2 }).notNull(),
	vatAmount: numeric("vat_amount", { precision: 14, scale:  2 }).notNull(),
	totalAmount: numeric("total_amount", { precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	dueDate: date("due_date"),
	contractId: uuid("contract_id"),
	subscriptionId: uuid("subscription_id"),
	sourceHash: text("source_hash").notNull(),
	importedAt: timestamp("imported_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("invoices_due_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.direction.asc().nullsLast().op("date_ops"), table.dueDate.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "invoices_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId],
			foreignColumns: [clients.organizationId, clients.id],
			name: "invoices_client_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.supplierId],
			foreignColumns: [suppliers.organizationId, suppliers.id],
			name: "invoices_supplier_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.contractId],
			foreignColumns: [contracts.organizationId, contracts.id],
			name: "invoices_contract_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.subscriptionId],
			foreignColumns: [subscriptions.organizationId, subscriptions.id],
			name: "invoices_subscription_id_fkey"
		}),
	unique("invoices_organization_id_id_uq").on(table.id, table.organizationId),
	unique("invoices_organization_id_fic_document_id_key").on(table.organizationId, table.ficDocumentId),
	check("invoices_direction_check", sql`direction = ANY (ARRAY['issued'::text, 'received'::text])`),
	check("invoices_document_type_check", sql`document_type = ANY (ARRAY['invoice'::text, 'credit_note'::text])`),
	check("invoices_check", sql`((direction = 'issued'::text) AND (client_id IS NOT NULL) AND (supplier_id IS NULL)) OR ((direction = 'received'::text) AND (supplier_id IS NOT NULL) AND (client_id IS NULL))`),
]);

export const invoicePayments = pgTable("invoice_payments", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	invoiceId: uuid("invoice_id").notNull(),
	ficPaymentId: text("fic_payment_id").notNull(),
	dueDate: date("due_date"),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	status: text().notNull(),
	paidOn: date("paid_on"),
	method: text(),
	sourceHash: text("source_hash").notNull(),
	importedAt: timestamp("imported_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	removedAt: timestamp("removed_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("invoice_payments_due_idx").using("btree", table.organizationId.asc().nullsLast().op("date_ops"), table.status.asc().nullsLast().op("uuid_ops"), table.dueDate.asc().nullsLast().op("uuid_ops")),
	index("invoice_payments_invoice_idx").using("btree", table.invoiceId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "invoice_payments_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.invoiceId],
			foreignColumns: [invoices.organizationId, invoices.id],
			name: "invoice_payments_invoice_id_fkey"
		}),
	unique("invoice_payments_organization_id_id_uq").on(table.id, table.organizationId),
	unique("invoice_payments_organization_id_fic_payment_id_key").on(table.organizationId, table.ficPaymentId),
	check("invoice_payments_status_check", sql`status = ANY (ARRAY['not_paid'::text, 'paid'::text, 'reversed'::text])`),
	check("invoice_payments_check", sql`(status <> 'paid'::text) OR (paid_on IS NOT NULL)`),
]);

export const commissionAgreements = pgTable("commission_agreements", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	supplierId: uuid("supplier_id").notNull(),
	scope: text().notNull(),
	contractId: uuid("contract_id"),
	subscriptionId: uuid("subscription_id"),
	clientId: uuid("client_id"),
	base: text().notNull(),
	ratePercent: numeric("rate_percent", { precision: 5, scale:  2 }),
	fixedAmount: numeric("fixed_amount", { precision: 14, scale:  2 }),
	currency: char({ length: 3 }).default('EUR').notNull(),
	validFrom: date("valid_from").notNull(),
	validTo: date("valid_to"),
	status: text().default('active').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "commission_agreements_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.supplierId],
			foreignColumns: [suppliers.organizationId, suppliers.id],
			name: "commission_agreements_supplier_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.contractId],
			foreignColumns: [contracts.organizationId, contracts.id],
			name: "commission_agreements_contract_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.subscriptionId],
			foreignColumns: [subscriptions.organizationId, subscriptions.id],
			name: "commission_agreements_subscription_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId],
			foreignColumns: [clients.organizationId, clients.id],
			name: "commission_agreements_client_id_fkey"
		}),
	unique("commission_agreements_organization_id_id_uq").on(table.id, table.organizationId),
	check("commission_agreements_scope_check", sql`scope = ANY (ARRAY['contract'::text, 'subscription'::text, 'client_invoices'::text])`),
	check("commission_agreements_base_check", sql`base = ANY (ARRAY['contract_value'::text, 'invoiced'::text, 'collected'::text])`),
	check("commission_agreements_status_check", sql`status = ANY (ARRAY['active'::text, 'ended'::text])`),
	check("commission_agreements_check", sql`(rate_percent IS NOT NULL) <> (fixed_amount IS NOT NULL)`),
	check("commission_agreements_check1", sql`((scope = 'contract'::text) AND (contract_id IS NOT NULL)) OR ((scope = 'subscription'::text) AND (subscription_id IS NOT NULL)) OR ((scope = 'client_invoices'::text) AND (client_id IS NOT NULL))`),
]);

export const commissions = pgTable("commissions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agreementId: uuid("agreement_id").notNull(),
	supplierId: uuid("supplier_id").notNull(),
	kind: text().notNull(),
	reversesId: uuid("reverses_id"),
	invoiceId: uuid("invoice_id"),
	invoicePaymentId: uuid("invoice_payment_id"),
	contractId: uuid("contract_id"),
	baseAmount: numeric("base_amount", { precision: 14, scale:  2 }).notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	accruedOn: date("accrued_on").notNull(),
	status: text().default('accrued').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("commissions_accrual_payment_uq").using("btree", table.agreementId.asc().nullsLast().op("uuid_ops"), table.invoicePaymentId.asc().nullsLast().op("uuid_ops")).where(sql`((kind = 'accrual'::text) AND (invoice_payment_id IS NOT NULL))`),
	uniqueIndex("commissions_accrual_uq").using("btree", table.agreementId.asc().nullsLast().op("uuid_ops"), table.invoiceId.asc().nullsLast().op("uuid_ops")).where(sql`((kind = 'accrual'::text) AND (invoice_id IS NOT NULL) AND (invoice_payment_id IS NULL))`),
	uniqueIndex("commissions_reversal_uq").using("btree", table.reversesId.asc().nullsLast().op("uuid_ops")).where(sql`(kind = 'reversal'::text)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "commissions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agreementId],
			foreignColumns: [commissionAgreements.organizationId, commissionAgreements.id],
			name: "commissions_agreement_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.supplierId],
			foreignColumns: [suppliers.organizationId, suppliers.id],
			name: "commissions_supplier_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.reversesId],
			foreignColumns: [table.organizationId, table.id],
			name: "commissions_reverses_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.invoiceId],
			foreignColumns: [invoices.organizationId, invoices.id],
			name: "commissions_invoice_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.invoicePaymentId],
			foreignColumns: [invoicePayments.organizationId, invoicePayments.id],
			name: "commissions_invoice_payment_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.contractId],
			foreignColumns: [contracts.organizationId, contracts.id],
			name: "commissions_contract_id_fkey"
		}),
	unique("commissions_organization_id_id_uq").on(table.id, table.organizationId),
	check("commissions_kind_check", sql`kind = ANY (ARRAY['accrual'::text, 'reversal'::text])`),
	check("commissions_status_check", sql`status = ANY (ARRAY['accrued'::text, 'payable'::text, 'paid'::text])`),
	check("commissions_check", sql`(kind = 'reversal'::text) = (reverses_id IS NOT NULL)`),
]);

export const commissionPayments = pgTable("commission_payments", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	supplierId: uuid("supplier_id").notNull(),
	paidOn: date("paid_on").notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	supplierInvoiceId: uuid("supplier_invoice_id"),
	invoicePaymentId: uuid("invoice_payment_id"),
	proofRef: text("proof_ref").notNull(),
	confirmedBy: uuid("confirmed_by").notNull(),
	confirmedAt: timestamp("confirmed_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "commission_payments_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.supplierId],
			foreignColumns: [suppliers.organizationId, suppliers.id],
			name: "commission_payments_supplier_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.supplierInvoiceId],
			foreignColumns: [invoices.organizationId, invoices.id],
			name: "commission_payments_supplier_invoice_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.invoicePaymentId],
			foreignColumns: [invoicePayments.organizationId, invoicePayments.id],
			name: "commission_payments_invoice_payment_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.confirmedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "commission_payments_confirmed_by_fkey"
		}),
	unique("commission_payments_organization_id_id_uq").on(table.id, table.organizationId),
	unique("commission_payments_organization_id_proof_ref_key").on(table.organizationId, table.proofRef),
	check("commission_payments_amount_check", sql`amount > (0)::numeric`),
]);

export const taxPayments = pgTable("tax_payments", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	form: text().default('f24').notNull(),
	title: text().notNull(),
	referenceYear: integer("reference_year").notNull(),
	referencePeriod: text("reference_period"),
	dueOn: date("due_on").notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	documentRef: text("document_ref"),
	documentChecksum: text("document_checksum"),
	source: text().notNull(),
	sourceRef: text("source_ref"),
	status: text().default('draft').notNull(),
	paidOn: date("paid_on"),
	receiptRef: text("receipt_ref"),
	confirmedBy: uuid("confirmed_by"),
	note: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("tax_payments_due_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("uuid_ops"), table.dueOn.asc().nullsLast().op("text_ops")),
	uniqueIndex("tax_payments_source_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.sourceRef.asc().nullsLast().op("text_ops"), table.documentChecksum.asc().nullsLast().op("text_ops")).where(sql`(source_ref IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "tax_payments_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.confirmedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "tax_payments_confirmed_by_fkey"
		}),
	check("tax_payments_form_check", sql`form = 'f24'::text`),
	check("tax_payments_source_check", sql`source = ANY (ARRAY['manual'::text, 'email'::text])`),
	check("tax_payments_status_check", sql`status = ANY (ARRAY['draft'::text, 'to_pay'::text, 'paid'::text, 'cancelled'::text])`),
	check("tax_payments_check", sql`(status <> 'paid'::text) OR ((paid_on IS NOT NULL) AND (receipt_ref IS NOT NULL) AND (confirmed_by IS NOT NULL))`),
	check("tax_payments_check1", sql`(source <> 'email'::text) OR (source_ref IS NOT NULL)`),
]);

export const deadlines = pgTable("deadlines", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	kind: text().notNull(),
	title: text().notNull(),
	dueOn: date("due_on").notNull(),
	originTable: text("origin_table"),
	originId: uuid("origin_id"),
	ownerUserId: uuid("owner_user_id"),
	noticeDays: integer("notice_days").default(7).notNull(),
	status: text().default('open').notNull(),
	closedAt: timestamp("closed_at", { withTimezone: true, mode: 'string' }),
	closedBy: uuid("closed_by"),
	closureEvidence: text("closure_evidence"),
	calendarEventRef: text("calendar_event_ref"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("deadlines_due_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("uuid_ops"), table.dueOn.asc().nullsLast().op("text_ops")),
	uniqueIndex("deadlines_origin_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.kind.asc().nullsLast().op("date_ops"), table.originTable.asc().nullsLast().op("uuid_ops"), table.originId.asc().nullsLast().op("text_ops"), table.dueOn.asc().nullsLast().op("uuid_ops")).where(sql`((origin_id IS NOT NULL) AND (status <> 'cancelled'::text))`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "deadlines_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.ownerUserId],
			foreignColumns: [users.organizationId, users.id],
			name: "deadlines_owner_user_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.closedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "deadlines_closed_by_fkey"
		}),
	check("deadlines_kind_check", sql`kind = ANY (ARRAY['contract_renewal'::text, 'subscription_renewal'::text, 'invoice_collection'::text, 'supplier_payment'::text, 'commission_payment'::text, 'f24'::text, 'tax'::text, 'manual'::text])`),
	check("deadlines_status_check", sql`status = ANY (ARRAY['open'::text, 'closed'::text, 'cancelled'::text])`),
	check("deadlines_check", sql`(status <> 'closed'::text) OR ((closed_at IS NOT NULL) AND (closure_evidence IS NOT NULL))`),
	check("deadlines_origin_pair_ck", sql`(origin_table IS NULL) = (origin_id IS NULL)`),
	check("deadlines_manual_origin_ck", sql`(kind <> 'manual'::text) OR (origin_id IS NULL)`),
	check("deadlines_closure_evidence_ck", sql`(status <> 'closed'::text) OR (btrim(COALESCE(closure_evidence, ''::text)) <> ''::text)`),
]);

export const ownerSessions = pgTable("owner_sessions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	userId: uuid("user_id").notNull(),
	tokenHash: text("token_hash").notNull(),
	status: text().default('pending').notNull(),
	failedAttempts: integer("failed_attempts").default(0).notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	verifiedAt: timestamp("verified_at", { withTimezone: true, mode: 'string' }),
	revokedAt: timestamp("revoked_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("owner_sessions_user_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "owner_sessions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.userId],
			foreignColumns: [users.organizationId, users.id],
			name: "owner_sessions_user_id_fkey"
		}),
	unique("owner_sessions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("owner_sessions_token_hash_uq").on(table.tokenHash),
	check("owner_sessions_status_check", sql`status = ANY (ARRAY['pending'::text, 'active'::text, 'locked'::text, 'revoked'::text])`),
	check("owner_sessions_token_hash_ck", sql`token_hash ~ '^[0-9a-f]{64}$'::text`),
	check("owner_sessions_attempts_ck", sql`(failed_attempts >= 0) AND (failed_attempts <= 5)`),
	check("owner_sessions_locked_ck", sql`(status = 'revoked'::text) OR ((status = 'locked'::text) = (failed_attempts = 5))`),
	check("owner_sessions_active_ck", sql`(status <> 'active'::text) OR (verified_at IS NOT NULL)`),
	check("owner_sessions_revoked_ck", sql`(status = 'revoked'::text) = (revoked_at IS NOT NULL)`),
	check("owner_sessions_expiry_ck", sql`expires_at > created_at`),
]);

export const ownerTotpState = pgTable("owner_totp_state", {
	userId: uuid("user_id").primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	lastUsedStep: bigint("last_used_step", { mode: "number" }).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "owner_totp_state_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.userId, table.organizationId],
			foreignColumns: [users.id, users.organizationId],
			name: "owner_totp_state_user_id_fkey"
		}),
	check("owner_totp_state_last_used_step_check", sql`last_used_step >= 0`),
]);

export const ownerLoginFailures = pgTable("owner_login_failures", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	userId: uuid("user_id").notNull(),
	sessionId: uuid("session_id").notNull(),
	occurredAt: timestamp("occurred_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("owner_login_failures_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.occurredAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "owner_login_failures_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.userId],
			foreignColumns: [users.organizationId, users.id],
			name: "owner_login_failures_user_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.sessionId],
			foreignColumns: [ownerSessions.organizationId, ownerSessions.id],
			name: "owner_login_failures_session_id_fkey"
		}),
]);

export const commissionPaymentItems = pgTable("commission_payment_items", {
	paymentId: uuid("payment_id").notNull(),
	commissionId: uuid("commission_id").notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	organizationId: uuid("organization_id").notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "commission_payment_items_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.paymentId, table.organizationId],
			foreignColumns: [commissionPayments.id, commissionPayments.organizationId],
			name: "commission_payment_items_payment_id_fkey"
		}),
	foreignKey({
			columns: [table.commissionId, table.organizationId],
			foreignColumns: [commissions.id, commissions.organizationId],
			name: "commission_payment_items_commission_id_fkey"
		}),
	primaryKey({ columns: [table.paymentId, table.commissionId], name: "commission_payment_items_pkey"}),
	check("commission_payment_items_amount_check", sql`amount > (0)::numeric`),
]);
export const invoiceBalances = pgView("invoice_balances", {	invoiceId: uuid("invoice_id"),
	organizationId: uuid("organization_id"),
	direction: text(),
	totalAmount: numeric("total_amount", { precision: 14, scale:  2 }),
	paidAmount: numeric("paid_amount"),
	openAmount: numeric("open_amount"),
	lastPaidOn: date("last_paid_on"),
	nextDueDate: date("next_due_date"),
	paymentStatus: text("payment_status"),
}).as(sql`SELECT i.id AS invoice_id, i.organization_id, i.direction, i.total_amount, COALESCE(sum(p.amount) FILTER (WHERE p.status = 'paid'::text), 0::numeric) AS paid_amount, i.total_amount - COALESCE(sum(p.amount) FILTER (WHERE p.status = 'paid'::text), 0::numeric) AS open_amount, max(p.paid_on) FILTER (WHERE p.status = 'paid'::text) AS last_paid_on, min(p.due_date) FILTER (WHERE p.status = 'not_paid'::text) AS next_due_date, CASE WHEN COALESCE(sum(p.amount) FILTER (WHERE p.status = 'paid'::text), 0::numeric) = 0::numeric THEN 'unpaid'::text WHEN COALESCE(sum(p.amount) FILTER (WHERE p.status = 'paid'::text), 0::numeric) < i.total_amount THEN 'partial'::text ELSE 'paid'::text END AS payment_status FROM invoices i LEFT JOIN invoice_payments p ON p.invoice_id = i.id AND p.removed_at IS NULL GROUP BY i.id`);