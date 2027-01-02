import { bytea } from '../bytea.js';
import { pgTable, uuid, text, timestamp, foreignKey, unique, uniqueIndex, boolean, check, date, integer, numeric, char, index, bigint, jsonb, smallint, type AnyPgColumn, primaryKey, pgView } from "drizzle-orm/pg-core"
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
	unique("client_contacts_organization_id_client_id_id_uq").on(table.id, table.organizationId, table.clientId),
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
	index("invoice_payments_due_idx").using("btree", table.organizationId.asc().nullsLast().op("date_ops"), table.status.asc().nullsLast().op("text_ops"), table.dueDate.asc().nullsLast().op("uuid_ops")),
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
	unique("invoice_payments_organization_id_invoice_id_id_uq").on(table.id, table.organizationId, table.invoiceId),
	unique("invoice_payments_invoice_id_fic_payment_id_uq").on(table.organizationId, table.invoiceId, table.ficPaymentId),
	check("invoice_payments_status_check", sql`status = ANY (ARRAY['not_paid'::text, 'paid'::text, 'reversed'::text])`),
	check("invoice_payments_check", sql`(status <> 'paid'::text) OR (paid_on IS NOT NULL)`),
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
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("deadlines_due_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("text_ops"), table.dueOn.asc().nullsLast().op("text_ops")),
	uniqueIndex("deadlines_origin_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.kind.asc().nullsLast().op("date_ops"), table.originTable.asc().nullsLast().op("uuid_ops"), table.originId.asc().nullsLast().op("date_ops"), table.dueOn.asc().nullsLast().op("uuid_ops")).where(sql`((origin_id IS NOT NULL) AND (status <> 'cancelled'::text))`),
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
	unique("deadlines_organization_id_id_uq").on(table.id, table.organizationId),
	check("deadlines_kind_check", sql`kind = ANY (ARRAY['contract_renewal'::text, 'subscription_renewal'::text, 'invoice_collection'::text, 'supplier_payment'::text, 'commission_payment'::text, 'f24'::text, 'tax'::text, 'manual'::text])`),
	check("deadlines_status_check", sql`status = ANY (ARRAY['open'::text, 'closed'::text, 'cancelled'::text])`),
	check("deadlines_check", sql`(status <> 'closed'::text) OR ((closed_at IS NOT NULL) AND (closure_evidence IS NOT NULL))`),
	check("deadlines_origin_pair_ck", sql`(origin_table IS NULL) = (origin_id IS NULL)`),
	check("deadlines_manual_origin_ck", sql`(kind <> 'manual'::text) OR (origin_id IS NULL)`),
	check("deadlines_closure_evidence_ck", sql`(status <> 'closed'::text) OR (btrim(COALESCE(closure_evidence, ''::text)) <> ''::text)`),
]);

export const agents = pgTable("agents", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	key: text().notNull(),
	name: text().notNull(),
	active: boolean().default(true).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agents_organization_id_fkey"
		}),
	unique("agents_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agents_organization_id_key_uq").on(table.organizationId, table.key),
	check("agents_key_ck", sql`key ~ '^[a-z][a-z0-9_-]{1,39}$'::text`),
	check("agents_name_ck", sql`btrim(name) <> ''::text`),
]);

export const organizationControls = pgTable("organization_controls", {
	organizationId: uuid("organization_id").primaryKey().notNull(),
	emergencyStopActive: boolean("emergency_stop_active").notNull(),
	lastChangeReason: text("last_change_reason").notNull(),
	changedBy: uuid("changed_by").notNull(),
	changedAt: timestamp("changed_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "organization_controls_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.changedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "organization_controls_changed_by_fkey"
		}),
	check("organization_controls_reason_ck", sql`btrim(last_change_reason) <> ''::text`),
]);

export const workerInstances = pgTable("worker_instances", {
	id: uuid().primaryKey().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	stoppedAt: timestamp("stopped_at", { withTimezone: true, mode: 'string' }),
	codeVersion: text("code_version"),
	hostHash: text("host_hash"),
}, (table) => [
	index("worker_instances_alive_idx").using("btree", table.lastSeenAt.asc().nullsLast().op("timestamptz_ops")).where(sql`(stopped_at IS NULL)`),
	index("worker_instances_closed_idx").using("btree", table.lastSeenAt.asc().nullsLast().op("timestamptz_ops")),
	check("worker_instances_code_version_ck", sql`(code_version IS NULL) OR (code_version ~ '^[A-Za-z0-9._+-]{1,60}$'::text)`),
	check("worker_instances_host_hash_ck", sql`(host_hash IS NULL) OR (host_hash ~ '^[0-9a-f]{12}$'::text)`),
	check("worker_instances_times_ck", sql`(last_seen_at >= started_at) AND ((stopped_at IS NULL) OR (stopped_at >= started_at))`),
]);

export const importRuns = pgTable("import_runs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	source: text().notNull(),
	trigger: text().notNull(),
	requestedBy: uuid("requested_by"),
	status: text().default('queued').notNull(),
	outcomeCode: text("outcome_code"),
	ruleCode: text("rule_code"),
	message: text(),
	windowFrom: date("window_from"),
	windowTo: date("window_to"),
	requestedAt: timestamp("requested_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	heartbeatAt: timestamp("heartbeat_at", { withTimezone: true, mode: 'string' }),
	executor: text(),
	documentsRead: integer("documents_read").default(0).notNull(),
	documentsCreated: integer("documents_created").default(0).notNull(),
	documentsUpdated: integer("documents_updated").default(0).notNull(),
	documentsUnchanged: integer("documents_unchanged").default(0).notNull(),
	documentsSkipped: integer("documents_skipped").default(0).notNull(),
	documentsMissing: integer("documents_missing").default(0).notNull(),
	paymentsRemoved: integer("payments_removed").default(0).notNull(),
	entitiesCreated: integer("entities_created").default(0).notNull(),
	deadlinesCreated: integer("deadlines_created").default(0).notNull(),
	deadlinesClosed: integer("deadlines_closed").default(0).notNull(),
	deadlinesCancelled: integer("deadlines_cancelled").default(0).notNull(),
	warnings: jsonb().default([]).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	workerInstanceId: uuid("worker_instance_id"),
	emailsFilled: integer("emails_filled").default(0).notNull(),
	clientEmailsRead: boolean("client_emails_read").default(false).notNull(),
}, (table) => [
	index("import_runs_worker_instance_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	index("import_runs_worker_instance_ref_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(worker_instance_id IS NOT NULL)`),
	foreignKey({
			columns: [table.workerInstanceId],
			foreignColumns: [workerInstances.id],
			name: "import_runs_worker_instance_id_fkey"
		}),
	check("import_runs_worker_instance_ck", sql`(worker_instance_id IS NULL) OR (started_at IS NOT NULL)`),
	uniqueIndex("import_runs_one_running_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.source.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	index("import_runs_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.requestedAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "import_runs_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.requestedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "import_runs_requested_by_fkey"
		}),
	unique("import_runs_organization_id_id_uq").on(table.id, table.organizationId),
	check("import_runs_source_ck", sql`source = 'fatture_in_cloud'::text`),
	check("import_runs_trigger_ck", sql`trigger = ANY (ARRAY['manual'::text, 'schedule'::text])`),
	check("import_runs_status_ck", sql`status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text, 'skipped'::text])`),
	check("import_runs_outcome_code_ck", sql`(outcome_code IS NULL) OR (outcome_code = ANY (ARRAY['NOT_CONFIGURED'::text, 'DENIED'::text, 'UNAUTHORIZED'::text, 'FORBIDDEN'::text, 'RATE_LIMITED'::text, 'NETWORK'::text, 'TIMEOUT'::text, 'SERVER_ERROR'::text, 'RESPONSE_INVALID'::text, 'REQUEST_REJECTED'::text, 'ALREADY_RUNNING'::text, 'INTERNAL'::text, 'WORKER_STOPPED'::text, 'WORKER_LOST'::text, 'SYSTEM_SLEPT'::text, 'NOT_SENT'::text]))`),
	check("import_runs_requested_by_ck", sql`((trigger = 'manual'::text) AND (requested_by IS NOT NULL)) OR ((trigger = 'schedule'::text) AND (requested_by IS NULL))`),
	check("import_runs_finished_ck", sql`(status = ANY (ARRAY['completed'::text, 'failed'::text, 'skipped'::text])) = (finished_at IS NOT NULL)`),
	check("import_runs_started_ck", sql`(status <> ALL (ARRAY['running'::text, 'completed'::text])) OR ((started_at IS NOT NULL) AND (window_from IS NOT NULL))`),
	check("import_runs_outcome_ck", sql`((status = ANY (ARRAY['failed'::text, 'skipped'::text])) AND (outcome_code IS NOT NULL) AND (btrim(COALESCE(message, ''::text)) <> ''::text)) OR ((status <> ALL (ARRAY['failed'::text, 'skipped'::text])) AND (outcome_code IS NULL) AND (rule_code IS NULL))`),
	check("import_runs_counts_ck", sql`(documents_read >= 0) AND (documents_created >= 0) AND (documents_updated >= 0) AND (documents_unchanged >= 0) AND (documents_skipped >= 0) AND (documents_missing >= 0) AND (payments_removed >= 0) AND (entities_created >= 0) AND (deadlines_created >= 0) AND (deadlines_closed >= 0) AND (deadlines_cancelled >= 0)`),
	check("import_runs_warnings_ck", sql`jsonb_typeof(warnings) = 'array'::text`),
	check("import_runs_window_ck", sql`(window_to IS NULL) OR (window_from IS NULL) OR (window_from <= window_to)`),
	check("import_runs_emails_filled_ck", sql`emails_filled >= 0`),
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
	importRunId: uuid("import_run_id"),
	ficEmail: text("fic_email"),
	ficEmailState: text("fic_email_state"),
	ficEmailOptions: text("fic_email_options").array(),
}, (table) => [
	uniqueIndex("clients_fic_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.ficClientId.asc().nullsLast().op("uuid_ops")).where(sql`(fic_client_id IS NOT NULL)`),
	uniqueIndex("clients_vat_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.vatNumber.asc().nullsLast().op("uuid_ops")).where(sql`(vat_number IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "clients_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.importRunId],
			foreignColumns: [importRuns.organizationId, importRuns.id],
			name: "clients_import_run_id_fkey"
		}),
	unique("clients_organization_id_id_uq").on(table.id, table.organizationId),
	check("clients_kind_check", sql`kind = ANY (ARRAY['company'::text, 'person'::text])`),
	check("clients_status_check", sql`status = ANY (ARRAY['prospect'::text, 'active'::text, 'inactive'::text])`),
	check("clients_fic_email_ck", sql`(fic_email IS NULL) OR ((char_length(fic_email) <= 254) AND (fic_email = lower(fic_email)) AND (fic_email ~ '^[^[:space:][:cntrl:]@,;<>]+@[^[:space:][:cntrl:]@,;<>]+[.][^[:space:][:cntrl:]@,;<>.]+$'::text))`),
	check("clients_fic_email_state_ck", sql`fic_email_state = ANY (ARRAY['valid'::text, 'multiple'::text, 'invalid'::text, 'only_certified'::text, 'none'::text])`),
	check("clients_fic_email_options_ck", sql`((NOT (fic_email_state IS DISTINCT FROM 'multiple'::text)) = (fic_email_options IS NOT NULL)) AND ((fic_email_options IS NULL) OR fic_email_options_valid(fic_email_options))`),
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
	importRunId: uuid("import_run_id"),
	ficEmail: text("fic_email"),
	ficEmailState: text("fic_email_state"),
	ficEmailOptions: text("fic_email_options").array(),
}, (table) => [
	uniqueIndex("suppliers_fic_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.ficSupplierId.asc().nullsLast().op("text_ops")).where(sql`(fic_supplier_id IS NOT NULL)`),
	uniqueIndex("suppliers_vat_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.vatNumber.asc().nullsLast().op("text_ops")).where(sql`(vat_number IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "suppliers_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.importRunId],
			foreignColumns: [importRuns.organizationId, importRuns.id],
			name: "suppliers_import_run_id_fkey"
		}),
	unique("suppliers_organization_id_id_uq").on(table.id, table.organizationId),
	check("suppliers_kind_check", sql`kind = ANY (ARRAY['supplier'::text, 'sales_agent'::text])`),
	check("suppliers_status_check", sql`status = ANY (ARRAY['active'::text, 'inactive'::text])`),
	check("suppliers_fic_email_ck", sql`(fic_email IS NULL) OR ((char_length(fic_email) <= 254) AND (fic_email = lower(fic_email)) AND (fic_email ~ '^[^[:space:][:cntrl:]@,;<>]+@[^[:space:][:cntrl:]@,;<>]+[.][^[:space:][:cntrl:]@,;<>.]+$'::text))`),
	check("suppliers_fic_email_state_ck", sql`fic_email_state = ANY (ARRAY['valid'::text, 'multiple'::text, 'invalid'::text, 'only_certified'::text, 'none'::text])`),
	check("suppliers_fic_email_options_ck", sql`((NOT (fic_email_state IS DISTINCT FROM 'multiple'::text)) = (fic_email_options IS NOT NULL)) AND ((fic_email_options IS NULL) OR fic_email_options_valid(fic_email_options))`),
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
	check("commission_agreements_base_scope_ck", sql`(base <> 'contract_value'::text) OR (scope = 'contract'::text)`),
	check("commission_agreements_rate_ck", sql`(rate_percent IS NULL) OR ((rate_percent > (0)::numeric) AND (rate_percent <= (100)::numeric))`),
	check("commission_agreements_fixed_ck", sql`(fixed_amount IS NULL) OR (fixed_amount > (0)::numeric)`),
	check("commission_agreements_validity_ck", sql`(valid_to IS NULL) OR (valid_to >= valid_from)`),
	check("commission_agreements_ended_ck", sql`(status <> 'ended'::text) OR (valid_to IS NOT NULL)`),
]);

export const commissionCreditNoteReviews = pgTable("commission_credit_note_reviews", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	creditNoteId: uuid("credit_note_id").notNull(),
	clientId: uuid("client_id").notNull(),
	status: text().default('open').notNull(),
	openedAt: timestamp("opened_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	closedAt: timestamp("closed_at", { withTimezone: true, mode: 'string' }),
	closedBy: uuid("closed_by"),
	resolutionNote: text("resolution_note"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("commission_credit_note_reviews_status_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("uuid_ops"), table.openedAt.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "commission_credit_note_reviews_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.creditNoteId],
			foreignColumns: [invoices.organizationId, invoices.id],
			name: "commission_credit_note_reviews_credit_note_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId],
			foreignColumns: [clients.organizationId, clients.id],
			name: "commission_credit_note_reviews_client_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.closedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "commission_credit_note_reviews_closed_by_fkey"
		}),
	unique("commission_credit_note_reviews_organization_id_id_uq").on(table.id, table.organizationId),
	unique("commission_credit_note_reviews_credit_note_uq").on(table.organizationId, table.creditNoteId),
	check("commission_credit_note_reviews_status_ck", sql`status = ANY (ARRAY['open'::text, 'reversed'::text, 'no_effect'::text])`),
	check("commission_credit_note_reviews_closed_ck", sql`((status = 'open'::text) = (closed_at IS NULL)) AND ((status = 'open'::text) = (closed_by IS NULL))`),
	check("commission_credit_note_reviews_note_ck", sql`(status <> 'no_effect'::text) OR (btrim(COALESCE(resolution_note, ''::text)) <> ''::text)`),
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
	creditNoteReviewId: uuid("credit_note_review_id"),
	anomalyCode: text("anomaly_code"),
	anomalySince: timestamp("anomaly_since", { withTimezone: true, mode: 'string' }),
	payableDeclaredBy: uuid("payable_declared_by"),
	payableDeclaredAt: timestamp("payable_declared_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	uniqueIndex("commissions_accrual_contract_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.agreementId.asc().nullsLast().op("uuid_ops"), table.contractId.asc().nullsLast().op("uuid_ops")).where(sql`((kind = 'accrual'::text) AND (invoice_id IS NULL))`),
	uniqueIndex("commissions_accrual_payment_uq").using("btree", table.agreementId.asc().nullsLast().op("uuid_ops"), table.invoicePaymentId.asc().nullsLast().op("uuid_ops")).where(sql`((kind = 'accrual'::text) AND (invoice_payment_id IS NOT NULL))`),
	uniqueIndex("commissions_accrual_uq").using("btree", table.agreementId.asc().nullsLast().op("uuid_ops"), table.invoiceId.asc().nullsLast().op("uuid_ops")).where(sql`((kind = 'accrual'::text) AND (invoice_id IS NOT NULL) AND (invoice_payment_id IS NULL))`),
	uniqueIndex("commissions_reversal_review_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.creditNoteReviewId.asc().nullsLast().op("uuid_ops"), table.reversesId.asc().nullsLast().op("uuid_ops")).where(sql`(kind = 'reversal'::text)`),
	index("commissions_supplier_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.supplierId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("uuid_ops"), table.accruedOn.asc().nullsLast().op("text_ops")),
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
	foreignKey({
			columns: [table.organizationId, table.payableDeclaredBy],
			foreignColumns: [users.organizationId, users.id],
			name: "commissions_payable_declared_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.creditNoteReviewId],
			foreignColumns: [commissionCreditNoteReviews.organizationId, commissionCreditNoteReviews.id],
			name: "commissions_credit_note_review_id_fkey"
		}),
	unique("commissions_organization_id_id_uq").on(table.id, table.organizationId),
	check("commissions_kind_check", sql`kind = ANY (ARRAY['accrual'::text, 'reversal'::text])`),
	check("commissions_status_check", sql`status = ANY (ARRAY['accrued'::text, 'payable'::text, 'paid'::text])`),
	check("commissions_check", sql`(kind = 'reversal'::text) = (reverses_id IS NOT NULL)`),
	check("commissions_reversal_review_ck", sql`(kind = 'reversal'::text) = (credit_note_review_id IS NOT NULL)`),
	check("commissions_amount_sign_ck", sql`((kind = 'accrual'::text) AND (amount >= (0)::numeric) AND (base_amount >= (0)::numeric)) OR ((kind = 'reversal'::text) AND (amount < (0)::numeric))`),
	check("commissions_origin_ck", sql`((kind <> 'accrual'::text) OR (invoice_id IS NOT NULL) OR (contract_id IS NOT NULL)) AND ((invoice_payment_id IS NULL) OR (invoice_id IS NOT NULL))`),
	check("commissions_anomaly_ck", sql`((anomaly_code IS NULL) = (anomaly_since IS NULL)) AND ((anomaly_code IS NULL) OR ((kind = 'accrual'::text) AND (anomaly_code = ANY (ARRAY['INVOICE_MISSING'::text, 'OUT_OF_SCOPE'::text, 'INVOICE_NO_LONGER_PAID'::text, 'PAYMENT_NOT_VALID'::text, 'CONTRACT_NOT_ACTIVE'::text, 'BASE_CHANGED'::text]))))`),
	check("commissions_payable_declared_ck", sql`((payable_declared_by IS NULL) = (payable_declared_at IS NULL)) AND ((payable_declared_by IS NULL) OR ((kind = 'accrual'::text) AND (invoice_id IS NULL)))`),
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
	check("commission_payments_proof_ck", sql`btrim(proof_ref) <> ''::text`),
]);

export const mailRuns = pgTable("mail_runs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	purpose: text().notNull(),
	trigger: text().notNull(),
	requestedBy: uuid("requested_by"),
	status: text().default('queued').notNull(),
	outcomeCode: text("outcome_code"),
	ruleCode: text("rule_code"),
	message: text(),
	windowFrom: timestamp("window_from", { withTimezone: true, mode: 'string' }),
	windowTo: timestamp("window_to", { withTimezone: true, mode: 'string' }),
	scanBefore: timestamp("scan_before", { withTimezone: true, mode: 'string' }),
	cursorBefore: timestamp("cursor_before", { withTimezone: true, mode: 'string' }),
	requestedAt: timestamp("requested_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	heartbeatAt: timestamp("heartbeat_at", { withTimezone: true, mode: 'string' }),
	executor: text(),
	messagesRead: integer("messages_read").default(0).notNull(),
	messagesIgnored: integer("messages_ignored").default(0).notNull(),
	messagesAlreadySeen: integer("messages_already_seen").default(0).notNull(),
	candidatesCreated: integer("candidates_created").default(0).notNull(),
	attachmentsRead: integer("attachments_read").default(0).notNull(),
	draftsCreated: integer("drafts_created").default(0).notNull(),
	draftsIncomplete: integer("drafts_incomplete").default(0).notNull(),
	warnings: jsonb().default([]).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	workerInstanceId: uuid("worker_instance_id"),
}, (table) => [
	index("mail_runs_worker_instance_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	index("mail_runs_worker_instance_ref_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(worker_instance_id IS NOT NULL)`),
	foreignKey({
			columns: [table.workerInstanceId],
			foreignColumns: [workerInstances.id],
			name: "mail_runs_worker_instance_id_fkey"
		}),
	check("mail_runs_worker_instance_ck", sql`(worker_instance_id IS NULL) OR (started_at IS NOT NULL)`),
	uniqueIndex("mail_runs_one_running_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.purpose.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	index("mail_runs_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.requestedAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "mail_runs_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.requestedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "mail_runs_requested_by_fkey"
		}),
	unique("mail_runs_organization_id_id_uq").on(table.id, table.organizationId),
	check("mail_runs_purpose_ck", sql`purpose = ANY (ARRAY['leads'::text, 'f24'::text])`),
	check("mail_runs_trigger_ck", sql`trigger = ANY (ARRAY['manual'::text, 'schedule'::text])`),
	check("mail_runs_status_ck", sql`status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text, 'skipped'::text])`),
	check("mail_runs_outcome_code_ck", sql`(outcome_code IS NULL) OR (outcome_code = ANY (ARRAY['NOT_CONFIGURED'::text, 'DENIED'::text, 'UNAUTHORIZED'::text, 'FORBIDDEN'::text, 'MAILBOX_MISMATCH'::text, 'RATE_LIMITED'::text, 'NETWORK'::text, 'TIMEOUT'::text, 'SERVER_ERROR'::text, 'RESPONSE_INVALID'::text, 'REQUEST_REJECTED'::text, 'ALREADY_RUNNING'::text, 'INTERNAL'::text, 'WORKER_STOPPED'::text, 'WORKER_LOST'::text, 'SYSTEM_SLEPT'::text, 'NOT_SENT'::text]))`),
	check("mail_runs_requested_by_ck", sql`((trigger = 'manual'::text) AND (requested_by IS NOT NULL)) OR ((trigger = 'schedule'::text) AND (requested_by IS NULL))`),
	check("mail_runs_finished_ck", sql`(status = ANY (ARRAY['completed'::text, 'failed'::text, 'skipped'::text])) = (finished_at IS NOT NULL)`),
	check("mail_runs_started_ck", sql`(status <> ALL (ARRAY['running'::text, 'completed'::text])) OR ((started_at IS NOT NULL) AND (window_from IS NOT NULL) AND (window_to IS NOT NULL) AND (scan_before IS NOT NULL))`),
	check("mail_runs_outcome_ck", sql`((status = ANY (ARRAY['failed'::text, 'skipped'::text])) AND (outcome_code IS NOT NULL) AND (btrim(COALESCE(message, ''::text)) <> ''::text)) OR ((status <> ALL (ARRAY['failed'::text, 'skipped'::text])) AND (outcome_code IS NULL) AND (rule_code IS NULL))`),
	check("mail_runs_counts_ck", sql`(messages_read >= 0) AND (messages_ignored >= 0) AND (messages_already_seen >= 0) AND (candidates_created >= 0) AND (attachments_read >= 0) AND (drafts_created >= 0) AND (drafts_incomplete >= 0)`),
	check("mail_runs_warnings_ck", sql`jsonb_typeof(warnings) = 'array'::text`),
	check("mail_runs_window_ck", sql`((window_from IS NULL) OR (window_to IS NULL) OR (window_from <= window_to)) AND ((scan_before IS NULL) OR ((window_from IS NOT NULL) AND (window_to IS NOT NULL) AND (scan_before > window_from) AND (scan_before <= window_to))) AND ((cursor_before IS NULL) OR ((window_from IS NOT NULL) AND (scan_before IS NOT NULL) AND (cursor_before >= window_from) AND (cursor_before <= scan_before)))`),
]);

export const mailLeadCandidates = pgTable("mail_lead_candidates", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	runId: uuid("run_id").notNull(),
	messageId: text("message_id").notNull(),
	threadId: text("thread_id").notNull(),
	senderName: text("sender_name"),
	senderAddress: text("sender_address").notNull(),
	subject: text(),
	receivedAt: timestamp("received_at", { withTimezone: true, mode: 'string' }).notNull(),
	excerpt: text(),
	status: text().default('pending').notNull(),
	discardedReason: text("discarded_reason"),
	decidedBy: uuid("decided_by"),
	decidedAt: timestamp("decided_at", { withTimezone: true, mode: 'string' }),
	leadId: uuid("lead_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("mail_lead_candidates_lead_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.leadId.asc().nullsLast().op("uuid_ops")).where(sql`(lead_id IS NOT NULL)`),
	index("mail_lead_candidates_status_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("uuid_ops"), table.receivedAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.organizationId, table.leadId],
			foreignColumns: [leads.organizationId, leads.id],
			name: "mail_lead_candidates_lead_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "mail_lead_candidates_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.runId],
			foreignColumns: [mailRuns.organizationId, mailRuns.id],
			name: "mail_lead_candidates_run_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.decidedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "mail_lead_candidates_decided_by_fkey"
		}),
	unique("mail_lead_candidates_organization_id_id_uq").on(table.id, table.organizationId),
	unique("mail_lead_candidates_message_uq").on(table.organizationId, table.messageId),
	check("mail_lead_candidates_status_ck", sql`status = ANY (ARRAY['pending'::text, 'accepted'::text, 'discarded'::text])`),
	check("mail_lead_candidates_ids_ck", sql`(message_id ~ '^[A-Za-z0-9_-]{1,64}$'::text) AND (thread_id ~ '^[A-Za-z0-9_-]{1,64}$'::text)`),
	check("mail_lead_candidates_text_ck", sql`((char_length(sender_address) >= 3) AND (char_length(sender_address) <= 320)) AND (sender_address !~ '[[:cntrl:][:space:]]'::text) AND ((sender_name IS NULL) OR ((char_length(sender_name) <= 200) AND (sender_name !~ '[[:cntrl:]]'::text))) AND ((subject IS NULL) OR ((char_length(subject) <= 300) AND (subject !~ '[[:cntrl:]]'::text))) AND ((excerpt IS NULL) OR ((char_length(excerpt) <= 200) AND (excerpt !~ '[[:cntrl:]]'::text))) AND ((discarded_reason IS NULL) OR (char_length(discarded_reason) <= 500))`),
	check("mail_lead_candidates_decision_ck", sql`((status = 'pending'::text) AND (decided_by IS NULL) AND (decided_at IS NULL) AND (lead_id IS NULL) AND (discarded_reason IS NULL)) OR ((status = 'accepted'::text) AND (decided_by IS NOT NULL) AND (decided_at IS NOT NULL) AND (lead_id IS NOT NULL) AND (discarded_reason IS NULL)) OR ((status = 'discarded'::text) AND (decided_by IS NOT NULL) AND (decided_at IS NOT NULL) AND (lead_id IS NULL))`),
]);

export const taxPayments = pgTable("tax_payments", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	form: text().default('f24').notNull(),
	title: text().notNull(),
	referenceYear: integer("reference_year").notNull(),
	referencePeriod: text("reference_period"),
	dueOn: date("due_on"),
	amount: numeric({ precision: 14, scale:  2 }),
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
	uniqueIndex("tax_payments_email_document_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.sourceRef.asc().nullsLast().op("uuid_ops"), table.documentRef.asc().nullsLast().op("text_ops")).where(sql`((source = 'email'::text) AND (document_checksum IS NULL))`),
	uniqueIndex("tax_payments_source_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.sourceRef.asc().nullsLast().op("uuid_ops"), table.documentChecksum.asc().nullsLast().op("uuid_ops")).where(sql`(source_ref IS NOT NULL)`),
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
	check("tax_payments_complete_ck", sql`(status = 'draft'::text) OR ((due_on IS NOT NULL) AND (amount IS NOT NULL))`),
]);

export const calendarSyncRuns = pgTable("calendar_sync_runs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	trigger: text().notNull(),
	requestedBy: uuid("requested_by"),
	status: text().default('queued').notNull(),
	outcomeCode: text("outcome_code"),
	ruleCode: text("rule_code"),
	message: text(),
	requestedAt: timestamp("requested_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	heartbeatAt: timestamp("heartbeat_at", { withTimezone: true, mode: 'string' }),
	executor: text(),
	deadlinesExamined: integer("deadlines_examined").default(0).notNull(),
	eventsCreated: integer("events_created").default(0).notNull(),
	eventsUpdated: integer("events_updated").default(0).notNull(),
	eventsCancelled: integer("events_cancelled").default(0).notNull(),
	eventsUnchanged: integer("events_unchanged").default(0).notNull(),
	manualChangesRestored: integer("manual_changes_restored").default(0).notNull(),
	actionsReconciled: integer("actions_reconciled").default(0).notNull(),
	actionsUncertain: integer("actions_uncertain").default(0).notNull(),
	writeErrors: integer("write_errors").default(0).notNull(),
	writesDeferred: integer("writes_deferred").default(0).notNull(),
	warnings: jsonb().default([]).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	workerInstanceId: uuid("worker_instance_id"),
}, (table) => [
	index("calendar_sync_runs_worker_instance_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	index("calendar_sync_runs_worker_instance_ref_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(worker_instance_id IS NOT NULL)`),
	foreignKey({
			columns: [table.workerInstanceId],
			foreignColumns: [workerInstances.id],
			name: "calendar_sync_runs_worker_instance_id_fkey"
		}),
	check("calendar_sync_runs_worker_instance_ck", sql`(worker_instance_id IS NULL) OR (started_at IS NOT NULL)`),
	uniqueIndex("calendar_sync_runs_one_running_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	index("calendar_sync_runs_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.requestedAt.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "calendar_sync_runs_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.requestedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "calendar_sync_runs_requested_by_fkey"
		}),
	unique("calendar_sync_runs_organization_id_id_uq").on(table.id, table.organizationId),
	check("calendar_sync_runs_trigger_ck", sql`trigger = ANY (ARRAY['manual'::text, 'schedule'::text, 'import'::text, 'resume'::text])`),
	check("calendar_sync_runs_status_ck", sql`status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text, 'skipped'::text])`),
	check("calendar_sync_runs_outcome_code_ck", sql`(outcome_code IS NULL) OR (outcome_code = ANY (ARRAY['NOT_CONFIGURED'::text, 'DENIED'::text, 'UNAUTHORIZED'::text, 'FORBIDDEN'::text, 'CALENDAR_NOT_FOUND'::text, 'RATE_LIMITED'::text, 'NETWORK'::text, 'TIMEOUT'::text, 'SERVER_ERROR'::text, 'RESPONSE_INVALID'::text, 'REQUEST_REJECTED'::text, 'UNCERTAIN'::text, 'ALREADY_RUNNING'::text, 'INTERNAL'::text, 'WORKER_STOPPED'::text, 'WORKER_LOST'::text, 'SYSTEM_SLEPT'::text, 'NOT_SENT'::text]))`),
	check("calendar_sync_runs_requested_by_ck", sql`((trigger = 'manual'::text) AND (requested_by IS NOT NULL)) OR ((trigger <> 'manual'::text) AND (requested_by IS NULL))`),
	check("calendar_sync_runs_finished_ck", sql`(status = ANY (ARRAY['completed'::text, 'failed'::text, 'skipped'::text])) = (finished_at IS NOT NULL)`),
	check("calendar_sync_runs_started_ck", sql`(status <> ALL (ARRAY['running'::text, 'completed'::text])) OR (started_at IS NOT NULL)`),
	check("calendar_sync_runs_outcome_ck", sql`((status = ANY (ARRAY['failed'::text, 'skipped'::text])) AND (outcome_code IS NOT NULL) AND (btrim(COALESCE(message, ''::text)) <> ''::text)) OR ((status <> ALL (ARRAY['failed'::text, 'skipped'::text])) AND (outcome_code IS NULL) AND (rule_code IS NULL))`),
	check("calendar_sync_runs_counts_ck", sql`(deadlines_examined >= 0) AND (events_created >= 0) AND (events_updated >= 0) AND (events_cancelled >= 0) AND (events_unchanged >= 0) AND (manual_changes_restored >= 0) AND (actions_reconciled >= 0) AND (actions_uncertain >= 0) AND (write_errors >= 0) AND (writes_deferred >= 0)`),
	check("calendar_sync_runs_warnings_ck", sql`jsonb_typeof(warnings) = 'array'::text`),
]);

export const calendarEventLinks = pgTable("calendar_event_links", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	deadlineId: uuid("deadline_id").notNull(),
	eventId: text("event_id").notNull(),
	status: text().default('pending').notNull(),
	eventState: text("event_state"),
	writtenFingerprint: text("written_fingerprint"),
	writtenAt: timestamp("written_at", { withTimezone: true, mode: 'string' }),
	actionSeq: integer("action_seq").default(0).notNull(),
	pendingActionId: text("pending_action_id"),
	pendingSince: timestamp("pending_since", { withTimezone: true, mode: 'string' }),
	lastLedgerId: uuid("last_ledger_id"),
	lastRunId: uuid("last_run_id"),
	manualChangeKind: text("manual_change_kind"),
	manualChangeAt: timestamp("manual_change_at", { withTimezone: true, mode: 'string' }),
	errorCode: text("error_code"),
	errorMessage: text("error_message"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("calendar_event_links_status_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "calendar_event_links_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.deadlineId],
			foreignColumns: [deadlines.organizationId, deadlines.id],
			name: "calendar_event_links_deadline_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.lastLedgerId],
			foreignColumns: [externalActionLedger.organizationId, externalActionLedger.id],
			name: "calendar_event_links_last_ledger_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.lastRunId],
			foreignColumns: [calendarSyncRuns.organizationId, calendarSyncRuns.id],
			name: "calendar_event_links_last_run_id_fkey"
		}),
	unique("calendar_event_links_organization_id_id_uq").on(table.id, table.organizationId),
	unique("calendar_event_links_deadline_uq").on(table.organizationId, table.deadlineId),
	unique("calendar_event_links_event_uq").on(table.organizationId, table.eventId),
	check("calendar_event_links_event_id_ck", sql`(event_id ~ '^[a-v0-9]+$'::text) AND ((char_length(event_id) >= 5) AND (char_length(event_id) <= 1024))`),
	check("calendar_event_links_status_ck", sql`status = ANY (ARRAY['pending'::text, 'synced'::text, 'restored'::text, 'uncertain'::text, 'error'::text])`),
	check("calendar_event_links_event_state_ck", sql`(event_state IS NULL) OR (event_state = ANY (ARRAY['present'::text, 'absent'::text]))`),
	check("calendar_event_links_written_ck", sql`((event_state IS NULL) = (written_fingerprint IS NULL)) AND ((event_state IS NULL) = (written_at IS NULL))`),
	check("calendar_event_links_fingerprint_ck", sql`(written_fingerprint IS NULL) OR (written_fingerprint ~ '^[0-9a-f]{64}$'::text)`),
	check("calendar_event_links_seq_ck", sql`action_seq >= 0`),
	check("calendar_event_links_pending_ck", sql`((pending_action_id IS NULL) = (pending_since IS NULL)) AND ((pending_action_id IS NULL) OR (pending_action_id ~ '^[A-Za-z0-9._:-]{1,200}$'::text))`),
	check("calendar_event_links_synced_ck", sql`(status <> ALL (ARRAY['synced'::text, 'restored'::text])) OR ((event_state IS NOT NULL) AND (pending_action_id IS NULL))`),
	check("calendar_event_links_uncertain_ck", sql`(status <> 'uncertain'::text) OR (pending_action_id IS NOT NULL)`),
	check("calendar_event_links_error_ck", sql`(status = 'error'::text) = (error_code IS NOT NULL)`),
	check("calendar_event_links_error_text_ck", sql`((error_code IS NULL) OR (error_code ~ '^[A-Z_]{1,40}$'::text)) AND ((error_message IS NULL) OR (char_length(error_message) <= 500))`),
	check("calendar_event_links_manual_ck", sql`((manual_change_kind IS NULL) = (manual_change_at IS NULL)) AND ((manual_change_kind IS NULL) OR (manual_change_kind = ANY (ARRAY['moved'::text, 'modified'::text, 'deleted'::text, 'reappeared'::text])))`),
	check("calendar_event_links_restored_ck", sql`(status <> 'restored'::text) OR (manual_change_kind IS NOT NULL)`),
]);

export const externalActionLedger = pgTable("external_action_ledger", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	logicalActionId: text("logical_action_id").notNull(),
	idempotencyKey: text("idempotency_key").notNull(),
	operationType: text("operation_type").notNull(),
	provider: text().notNull(),
	agentId: uuid("agent_id").notNull(),
	taskId: text("task_id"),
	payload: jsonb().notNull(),
	payloadHash: text("payload_hash").notNull(),
	riskLevel: text("risk_level").notNull(),
	policyVersion: integer("policy_version").notNull(),
	approvalId: uuid("approval_id"),
	status: text().default('PENDING').notNull(),
	attemptCount: integer("attempt_count").default(0).notNull(),
	leaseOwner: text("lease_owner"),
	leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true, mode: 'string' }),
	remoteOperationId: text("remote_operation_id"),
	result: jsonb(),
	costCents: integer("cost_cents"),
	lastError: text("last_error"),
	reconciliationEvidence: jsonb("reconciliation_evidence"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	reconciledBy: uuid("reconciled_by"),
	claimedAt: timestamp("claimed_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("external_action_ledger_connection_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.operationType.asc().nullsLast().op("uuid_ops")).where(sql`(operation_type = ANY (ARRAY['mail.message.send'::text, 'fic.issued_invoice.payment.update'::text, 'fic.received_invoice.payment.update'::text]))`),
	index("external_action_ledger_created_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops"), table.id.asc().nullsLast().op("uuid_ops")),
	index("external_action_ledger_status_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "external_action_ledger_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentId],
			foreignColumns: [agents.organizationId, agents.id],
			name: "external_action_ledger_agent_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.approvalId],
			foreignColumns: [approvals.organizationId, approvals.id],
			name: "external_action_ledger_approval_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.reconciledBy],
			foreignColumns: [users.organizationId, users.id],
			name: "external_action_ledger_reconciled_by_fkey"
		}),
	unique("external_action_ledger_organization_id_id_uq").on(table.id, table.organizationId),
	unique("external_action_ledger_idempotency_key_uq").on(table.organizationId, table.idempotencyKey),
	unique("external_action_ledger_logical_action_uq").on(table.organizationId, table.logicalActionId),
	unique("external_action_ledger_approval_id_uq").on(table.organizationId, table.approvalId),
	check("external_action_ledger_logical_action_id_ck", sql`logical_action_id ~ '^[A-Za-z0-9._:-]{1,200}$'::text`),
	check("external_action_ledger_idempotency_key_ck", sql`idempotency_key ~ '^[0-9a-f]{64}$'::text`),
	check("external_action_ledger_payload_hash_ck", sql`payload_hash ~ '^[0-9a-f]{64}$'::text`),
	check("external_action_ledger_status_ck", sql`status = ANY (ARRAY['PENDING'::text, 'EXECUTING'::text, 'COMPLETED'::text, 'FAILED'::text, 'UNKNOWN'::text, 'RECONCILING'::text, 'CANCELLED'::text])`),
	check("external_action_ledger_level_ck", sql`risk_level = ANY (ARRAY['L0'::text, 'L1'::text, 'L2'::text])`),
	check("external_action_ledger_l2_approval_ck", sql`(risk_level <> 'L2'::text) OR (approval_id IS NOT NULL)`),
	check("external_action_ledger_policy_version_ck", sql`policy_version >= 1`),
	check("external_action_ledger_attempts_ck", sql`attempt_count >= 0`),
	check("external_action_ledger_cost_ck", sql`(cost_cents IS NULL) OR (cost_cents >= 0)`),
	check("external_action_ledger_executing_ck", sql`(status <> 'EXECUTING'::text) OR ((lease_owner IS NOT NULL) AND (lease_expires_at IS NOT NULL))`),
	check("external_action_ledger_failed_ck", sql`(status <> 'FAILED'::text) OR (btrim(COALESCE(last_error, ''::text)) <> ''::text)`),
	check("external_action_ledger_approval_level_ck", sql`(approval_id IS NULL) OR (risk_level = 'L2'::text)`),
	check("external_action_ledger_manual_ck", sql`(reconciled_by IS NOT NULL) = COALESCE(((reconciliation_evidence ->> 'manual'::text) = 'true'::text), false)`),
	check("external_action_ledger_manual_evidence_ck", sql`(reconciled_by IS NULL) OR ((btrim(COALESCE((reconciliation_evidence ->> 'checked'::text), ''::text)) <> ''::text) AND ((reconciliation_evidence ->> 'decidedBy'::text) = (reconciled_by)::text) AND (btrim(COALESCE((reconciliation_evidence ->> 'decidedAt'::text), ''::text)) <> ''::text) AND (((status = 'COMPLETED'::text) AND ((reconciliation_evidence ->> 'outcome'::text) = 'occurred'::text) AND (btrim(COALESCE((reconciliation_evidence ->> 'remoteReference'::text), ''::text)) <> ''::text) AND (btrim(COALESCE(remote_operation_id, ''::text)) <> ''::text)) OR ((status = 'FAILED'::text) AND ((reconciliation_evidence ->> 'outcome'::text) = 'not_occurred'::text) AND (btrim(COALESCE((reconciliation_evidence ->> 'duplicatePrevention'::text), ''::text)) <> ''::text))))`),
	check("external_action_ledger_completed_ck", sql`(status <> 'COMPLETED'::text) OR (result IS NOT NULL) OR (reconciled_by IS NOT NULL)`),
	check("external_action_ledger_claimed_at_ck", sql`(claimed_at IS NULL) OR ((attempt_count >= 1) AND (claimed_at >= created_at))`),
]);

export const emailTemplates = pgTable("email_templates", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	kind: text().notNull(),
	version: integer().notNull(),
	subject: text().notNull(),
	body: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	confirmedBy: uuid("confirmed_by"),
	confirmedAt: timestamp("confirmed_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "email_templates_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "email_templates_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.confirmedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "email_templates_confirmed_by_fkey"
		}),
	unique("email_templates_organization_id_id_uq").on(table.id, table.organizationId),
	unique("email_templates_version_uq").on(table.organizationId, table.kind, table.version),
	check("email_templates_confirmed_ck", sql`(confirmed_by IS NULL) = (confirmed_at IS NULL)`),
	check("email_templates_kind_ck", sql`kind = 'payment_reminder'::text`),
	check("email_templates_version_ck", sql`version >= 1`),
	check("email_templates_subject_ck", sql`(btrim(subject) <> ''::text) AND (char_length(subject) <= 250) AND (subject !~ '[\r\n]'::text)`),
	check("email_templates_body_ck", sql`(btrim(body) <> ''::text) AND (char_length(body) <= 20000)`),
	check("email_templates_confirmed_after_ck", sql`(confirmed_at IS NULL) OR (confirmed_at >= created_at)`),
]);

export const outboundEmailItems = pgTable("outbound_email_items", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	outboundEmailId: uuid("outbound_email_id").notNull(),
	position: integer().notNull(),
	invoiceId: uuid("invoice_id").notNull(),
	invoicePaymentId: uuid("invoice_payment_id").notNull(),
	dueDate: date("due_date").notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	daysOverdue: integer("days_overdue").notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "outbound_email_items_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.outboundEmailId],
			foreignColumns: [outboundEmails.organizationId, outboundEmails.id],
			name: "outbound_email_items_email_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.invoiceId],
			foreignColumns: [invoices.organizationId, invoices.id],
			name: "outbound_email_items_invoice_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.invoiceId, table.invoicePaymentId],
			foreignColumns: [invoicePayments.organizationId, invoicePayments.invoiceId, invoicePayments.id],
			name: "outbound_email_items_payment_fkey"
		}),
	unique("outbound_email_items_position_uq").on(table.outboundEmailId, table.position),
	unique("outbound_email_items_payment_uq").on(table.outboundEmailId, table.invoicePaymentId),
	check("outbound_email_items_position_ck", sql`"position" >= 1`),
	check("outbound_email_items_amount_ck", sql`amount > (0)::numeric`),
	check("outbound_email_items_days_ck", sql`days_overdue >= 1`),
]);

export const notificationChannel = pgTable("notification_channel", {
	organizationId: uuid("organization_id").primaryKey().notNull(),
	configured: boolean().notNull(),
	linkConfigured: boolean("link_configured").notNull(),
	declaredAt: timestamp("declared_at", { withTimezone: true, mode: 'string' }).notNull(),
	activeSince: timestamp("active_since", { withTimezone: true, mode: 'string' }),
	reconfigureCode: text("reconfigure_code"),
	reconfigureAt: timestamp("reconfigure_at", { withTimezone: true, mode: 'string' }),
	lastSentAt: timestamp("last_sent_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "notification_channel_organization_id_fkey"
		}),
	check("notification_channel_active_ck", sql`(NOT configured) OR (active_since IS NOT NULL)`),
	check("notification_channel_reconfigure_ck", sql`(reconfigure_code IS NULL) = (reconfigure_at IS NULL)`),
	check("notification_channel_code_ck", sql`(reconfigure_code IS NULL) OR (reconfigure_code ~ '^[A-Z][A-Z0-9_]{0,59}$'::text)`),
]);

export const notificationMessages = pgTable("notification_messages", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	logicalActionId: text("logical_action_id").notNull(),
	status: text().default('sending').notNull(),
	linkBase: text("link_base"),
	ledgerId: uuid("ledger_id"),
	errorCode: text("error_code"),
	ruleCode: text("rule_code"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("notification_messages_status_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "notification_messages_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.ledgerId],
			foreignColumns: [externalActionLedger.organizationId, externalActionLedger.id],
			name: "notification_messages_ledger_id_fkey"
		}),
	unique("notification_messages_organization_id_id_uq").on(table.id, table.organizationId),
	unique("notification_messages_logical_action_uq").on(table.organizationId, table.logicalActionId),
	check("notification_messages_logical_action_ck", sql`logical_action_id = ('notification:'::text || (id)::text)`),
	check("notification_messages_status_ck", sql`status = ANY (ARRAY['sending'::text, 'sent'::text, 'uncertain'::text, 'failed'::text, 'not_sent'::text])`),
	check("notification_messages_finished_ck", sql`(status = 'sending'::text) = (finished_at IS NULL)`),
	check("notification_messages_ledger_ck", sql`(status <> ALL (ARRAY['sent'::text, 'uncertain'::text])) OR (ledger_id IS NOT NULL)`),
	check("notification_messages_link_ck", sql`(link_base IS NULL) OR ((char_length(link_base) <= 200) AND (link_base ~ '^(https://[a-z0-9.-]+(:[0-9]{1,5})?|http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?)(/[A-Za-z0-9/_.-]*)?$'::text))`),
	check("notification_messages_codes_ck", sql`((error_code IS NULL) OR (error_code ~ '^[A-Z][A-Z0-9_]{0,59}$'::text)) AND ((rule_code IS NULL) OR (rule_code ~ '^[A-Z][A-Z0-9_]{0,59}$'::text))`),
]);

export const modelAssignments = pgTable("model_assignments", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agentId: uuid("agent_id").notNull(),
	version: integer().notNull(),
	primaryEntryId: uuid("primary_entry_id").notNull(),
	fallbackEntryId: uuid("fallback_entry_id"),
	effort: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("model_assignments_current_idx").using("btree", table.organizationId.asc().nullsLast().op("int4_ops"), table.agentId.asc().nullsLast().op("uuid_ops"), table.version.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "model_assignments_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentId],
			foreignColumns: [agents.organizationId, agents.id],
			name: "model_assignments_agent_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.primaryEntryId],
			foreignColumns: [modelCatalogEntries.organizationId, modelCatalogEntries.id],
			name: "model_assignments_primary_entry_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.fallbackEntryId],
			foreignColumns: [modelCatalogEntries.organizationId, modelCatalogEntries.id],
			name: "model_assignments_fallback_entry_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "model_assignments_created_by_fkey"
		}),
	unique("model_assignments_organization_id_id_uq").on(table.id, table.organizationId),
	unique("model_assignments_agent_version_uq").on(table.organizationId, table.agentId, table.version),
	check("model_assignments_fallback_ck", sql`(fallback_entry_id IS NULL) OR (fallback_entry_id <> primary_entry_id)`),
	check("model_assignments_effort_ck", sql`effort = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'xhigh'::text, 'max'::text])`),
	check("model_assignments_version_ck", sql`version >= 1`),
]);

export const modelDataClassOverrides = pgTable("model_data_class_overrides", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agentId: uuid("agent_id").notNull(),
	taskKey: text("task_key").notNull(),
	entryId: uuid("entry_id").notNull(),
	assignmentId: uuid("assignment_id").notNull(),
	reason: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	revokedAt: timestamp("revoked_at", { withTimezone: true, mode: 'string' }),
	revokedBy: uuid("revoked_by"),
	revokeNote: text("revoke_note"),
}, (table) => [
	index("model_data_class_overrides_active_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.agentId.asc().nullsLast().op("uuid_ops"), table.taskKey.asc().nullsLast().op("uuid_ops"), table.entryId.asc().nullsLast().op("uuid_ops")).where(sql`(revoked_at IS NULL)`),
	foreignKey({
			columns: [table.organizationId, table.revokedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "model_data_class_overrides_revoked_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "model_data_class_overrides_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentId],
			foreignColumns: [agents.organizationId, agents.id],
			name: "model_data_class_overrides_agent_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.entryId],
			foreignColumns: [modelCatalogEntries.organizationId, modelCatalogEntries.id],
			name: "model_data_class_overrides_entry_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.assignmentId],
			foreignColumns: [modelAssignments.organizationId, modelAssignments.id],
			name: "model_data_class_overrides_assignment_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "model_data_class_overrides_created_by_fkey"
		}),
	unique("model_data_class_overrides_organization_id_id_uq").on(table.id, table.organizationId),
	check("model_data_class_overrides_task_key_ck", sql`task_key ~ '^[a-z][a-z0-9_]{0,29}\.[a-z][a-z0-9_]{0,39}$'::text`),
	check("model_data_class_overrides_reason_ck", sql`(btrim(reason) <> ''::text) AND (char_length(reason) <= 2000)`),
	check("model_data_class_overrides_expires_ck", sql`expires_at = (created_at + '720:00:00'::interval)`),
	check("model_data_class_overrides_revoked_ck", sql`(revoked_at IS NULL) = (revoked_by IS NULL)`),
	check("model_data_class_overrides_revoked_at_ck", sql`(revoked_at IS NULL) OR (revoked_at >= created_at)`),
	check("model_data_class_overrides_note_ck", sql`(revoke_note IS NULL) OR ((revoked_at IS NOT NULL) AND (btrim(revoke_note) <> ''::text) AND (char_length(revoke_note) <= 500))`),
]);

export const modelCatalogEntries = pgTable("model_catalog_entries", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	key: text().notNull(),
	label: text().notNull(),
	route: text().notNull(),
	modelId: text("model_id").notNull(),
	routeConfig: jsonb("route_config").default({}).notNull(),
	retention: text().notNull(),
	dpa: boolean().notNull(),
	inputPricePerMtok: numeric("input_price_per_mtok", { precision: 12, scale:  6 }).notNull(),
	outputPricePerMtok: numeric("output_price_per_mtok", { precision: 12, scale:  6 }).notNull(),
	priceCurrency: text("price_currency").notNull(),
	pricesAsOf: date("prices_as_of").notNull(),
	capabilities: jsonb().notNull(),
	active: boolean().default(true).notNull(),
	version: integer().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "model_catalog_entries_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "model_catalog_entries_created_by_fkey"
		}),
	unique("model_catalog_entries_organization_id_id_uq").on(table.id, table.organizationId),
	unique("model_catalog_entries_organization_id_key_uq").on(table.organizationId, table.key),
	check("model_catalog_entries_key_ck", sql`key ~ '^[a-z][a-z0-9-]{1,59}$'::text`),
	check("model_catalog_entries_label_ck", sql`(btrim(label) <> ''::text) AND (char_length(label) <= 200)`),
	check("model_catalog_entries_model_id_ck", sql`model_id ~ '^[A-Za-z0-9._:/@-]{1,200}$'::text`),
	check("model_catalog_entries_route_config_ck", sql`CHECK (model_route_config_valid(route, route_config`),
	check("model_catalog_entries_retention_ck", sql`retention = ANY (ARRAY['standard'::text, 'zero'::text])`),
	check("model_catalog_entries_prices_ck", sql`(input_price_per_mtok >= (0)::numeric) AND (output_price_per_mtok >= (0)::numeric)`),
	check("model_catalog_entries_currency_ck", sql`price_currency = ANY (ARRAY['USD'::text, 'EUR'::text])`),
	check("model_catalog_entries_capabilities_ck", sql`CHECK (model_capabilities_valid(capabilities`),
	check("model_catalog_entries_version_ck", sql`version >= 1`),
	check("model_catalog_entries_route_ck", sql`route = ANY (ARRAY['anthropic_api'::text, 'anthropic_bedrock'::text, 'openai'::text, 'openrouter'::text, 'lmstudio'::text, 'openai_chatgpt'::text])`),
]);

export const modelBudgetVersions = pgTable("model_budget_versions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	version: integer().notNull(),
	monthlyLimitEur: numeric("monthly_limit_eur", { precision: 12, scale:  2 }).notNull(),
	dailyLimitEur: numeric("daily_limit_eur", { precision: 12, scale:  2 }).notNull(),
	perCallLimitEur: numeric("per_call_limit_eur", { precision: 12, scale:  2 }).notNull(),
	alertThresholds: smallint("alert_thresholds").array().notNull(),
	usdEurRate: numeric("usd_eur_rate", { precision: 9, scale:  6 }).notNull(),
	reason: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "model_budget_versions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "model_budget_versions_created_by_fkey"
		}),
	unique("model_budget_versions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("model_budget_versions_version_uq").on(table.organizationId, table.version),
	check("model_budget_versions_version_ck", sql`version >= 1`),
	check("model_budget_versions_limits_ck", sql`(monthly_limit_eur > (0)::numeric) AND (daily_limit_eur > (0)::numeric) AND (per_call_limit_eur > (0)::numeric) AND (monthly_limit_eur <= (1000000)::numeric) AND (daily_limit_eur <= monthly_limit_eur) AND (per_call_limit_eur <= daily_limit_eur)`),
	check("model_budget_versions_rate_ck", sql`usd_eur_rate > (0)::numeric`),
	check("model_budget_versions_thresholds_ck", sql`CHECK (model_budget_thresholds_valid(alert_thresholds`),
	check("model_budget_versions_reason_ck", sql`(btrim(reason) <> ''::text) AND (char_length(reason) <= 2000)`),
]);

export const modelComparisons = pgTable("model_comparisons", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	status: text().default('queued').notNull(),
	caseKeys: text("case_keys").array().notNull(),
	capEur: numeric("cap_eur", { precision: 12, scale:  2 }).notNull(),
	maxCostEur: numeric("max_cost_eur", { precision: 14, scale:  4 }).notNull(),
	suiteVersion: text("suite_version").notNull(),
	suiteHash: text("suite_hash").notNull(),
	effort: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	cancelledBy: uuid("cancelled_by"),
	revealedAt: timestamp("revealed_at", { withTimezone: true, mode: 'string' }),
	revealedBy: uuid("revealed_by"),
	revealedEarly: boolean("revealed_early"),
}, (table) => [
	index("model_comparisons_open_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops")).where(sql`(status = ANY (ARRAY['queued'::text, 'running'::text]))`),
	index("model_comparisons_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "model_comparisons_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "model_comparisons_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.cancelledBy],
			foreignColumns: [users.organizationId, users.id],
			name: "model_comparisons_cancelled_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.revealedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "model_comparisons_revealed_by_fkey"
		}),
	unique("model_comparisons_organization_id_id_uq").on(table.id, table.organizationId),
	check("model_comparisons_case_keys_ck", sql`CHECK (model_comparison_case_keys_valid(case_keys`),
	check("model_comparisons_status_ck", sql`status = ANY (ARRAY['queued'::text, 'running'::text, 'finished'::text, 'cancelled'::text])`),
	check("model_comparisons_cap_ck", sql`(cap_eur > (0)::numeric) AND (cap_eur <= (10000)::numeric)`),
	check("model_comparisons_max_cost_ck", sql`max_cost_eur >= (0)::numeric`),
	check("model_comparisons_suite_ck", sql`(suite_version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[0-9]{1,3}$'::text) AND (suite_hash ~ '^[0-9a-f]{64}$'::text)`),
	check("model_comparisons_effort_ck", sql`effort = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'xhigh'::text, 'max'::text])`),
	check("model_comparisons_started_ck", sql`((status = 'queued'::text) = (started_at IS NULL)) OR (status = ANY (ARRAY['finished'::text, 'cancelled'::text]))`),
	check("model_comparisons_finished_ck", sql`(status = ANY (ARRAY['finished'::text, 'cancelled'::text])) = (finished_at IS NOT NULL)`),
	check("model_comparisons_cancelled_ck", sql`(status = 'cancelled'::text) = (cancelled_by IS NOT NULL)`),
	check("model_comparisons_revealed_ck", sql`((revealed_at IS NULL) = (revealed_by IS NULL)) AND ((revealed_at IS NULL) = (revealed_early IS NULL))`),
	check("model_comparisons_times_ck", sql`((started_at IS NULL) OR (started_at >= created_at)) AND ((finished_at IS NULL) OR (finished_at >= COALESCE(started_at, created_at))) AND ((revealed_at IS NULL) OR (revealed_at >= created_at))`),
]);

export const modelComparisonEntries = pgTable("model_comparison_entries", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	comparisonId: uuid("comparison_id").notNull(),
	entryId: uuid("entry_id").notNull(),
	label: text().notNull(),
	entryVersion: integer("entry_version").notNull(),
	maxCostEur: numeric("max_cost_eur", { precision: 14, scale:  4 }).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId, table.entryId],
			foreignColumns: [modelCatalogEntries.organizationId, modelCatalogEntries.id],
			name: "model_comparison_entries_entry_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "model_comparison_entries_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.comparisonId],
			foreignColumns: [modelComparisons.organizationId, modelComparisons.id],
			name: "model_comparison_entries_comparison_id_fkey"
		}),
	unique("model_comparison_entries_organization_id_id_uq").on(table.id, table.organizationId),
	unique("model_comparison_entries_comparison_id_uq").on(table.id, table.organizationId, table.comparisonId),
	unique("model_comparison_entries_label_uq").on(table.comparisonId, table.label),
	unique("model_comparison_entries_entry_uq").on(table.comparisonId, table.entryId),
	check("model_comparison_entries_label_ck", sql`label = ANY (ARRAY['A'::text, 'B'::text, 'C'::text, 'D'::text])`),
	check("model_comparison_entries_version_ck", sql`entry_version >= 1`),
	check("model_comparison_entries_max_cost_ck", sql`max_cost_eur >= (0)::numeric`),
]);

export const modelComparisonItems = pgTable("model_comparison_items", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	comparisonId: uuid("comparison_id").notNull(),
	comparisonEntryId: uuid("comparison_entry_id").notNull(),
	caseKey: text("case_key").notNull(),
	inputKey: text("input_key").notNull(),
	position: integer().notNull(),
	status: text().default('pending').notNull(),
	outcomeCode: text("outcome_code"),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	leaseUntil: timestamp("lease_until", { withTimezone: true, mode: 'string' }),
	output: jsonb(),
	workerInstanceId: uuid("worker_instance_id"),
}, (table) => [
	index("model_comparison_items_worker_instance_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	index("model_comparison_items_worker_instance_ref_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(worker_instance_id IS NOT NULL)`),
	foreignKey({
			columns: [table.workerInstanceId],
			foreignColumns: [workerInstances.id],
			name: "model_comparison_items_worker_instance_id_fkey"
		}),
	check("model_comparison_items_worker_instance_ck", sql`(worker_instance_id IS NULL) OR (started_at IS NOT NULL)`),
	index("model_comparison_items_lease_idx").using("btree", table.leaseUntil.asc().nullsLast().op("timestamptz_ops")).where(sql`(status = 'running'::text)`),
	index("model_comparison_items_pending_idx").using("btree", table.comparisonId.asc().nullsLast().op("int4_ops"), table.position.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'pending'::text)`),
	uniqueIndex("model_comparison_items_running_uq").using("btree", table.comparisonId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "model_comparison_items_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.comparisonId],
			foreignColumns: [modelComparisons.organizationId, modelComparisons.id],
			name: "model_comparison_items_comparison_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.comparisonId, table.comparisonEntryId],
			foreignColumns: [modelComparisonEntries.organizationId, modelComparisonEntries.comparisonId, modelComparisonEntries.id],
			name: "model_comparison_items_entry_fkey"
		}),
	unique("model_comparison_items_organization_id_id_uq").on(table.id, table.organizationId),
	unique("model_comparison_items_run_uq").on(table.comparisonId, table.comparisonEntryId, table.caseKey, table.inputKey),
	unique("model_comparison_items_position_uq").on(table.comparisonId, table.position),
	check("model_comparison_items_case_ck", sql`case_key = ANY (ARRAY['lead_qualification'::text, 'offer_draft'::text, 'mail_triage'::text, 'source_synthesis'::text, 'financial_review'::text])`),
	check("model_comparison_items_input_ck", sql`input_key = ANY (ARRAY['a'::text, 'b'::text])`),
	check("model_comparison_items_position_ck", sql`"position" >= 0`),
	check("model_comparison_items_status_ck", sql`status = ANY (ARRAY['pending'::text, 'running'::text, 'completed'::text, 'failed'::text, 'denied'::text, 'refused'::text, 'skipped'::text, 'cancelled'::text])`),
	check("model_comparison_items_outcome_ck", sql`((status = ANY (ARRAY['failed'::text, 'denied'::text, 'refused'::text, 'skipped'::text, 'cancelled'::text])) = (outcome_code IS NOT NULL)) AND ((outcome_code IS NULL) OR (outcome_code ~ '^[A-Z][A-Z0-9_]{0,59}$'::text))`),
	check("model_comparison_items_started_ck", sql`(status = ANY (ARRAY['pending'::text, 'cancelled'::text])) = (started_at IS NULL)`),
	check("model_comparison_items_finished_ck", sql`(status = ANY (ARRAY['pending'::text, 'running'::text])) = (finished_at IS NULL)`),
	check("model_comparison_items_lease_ck", sql`(status = 'running'::text) = (lease_until IS NOT NULL)`),
	check("model_comparison_items_times_ck", sql`((finished_at IS NULL) OR (started_at IS NULL) OR (finished_at >= started_at)) AND ((lease_until IS NULL) OR (lease_until > started_at))`),
	check("model_comparison_items_output_ck", sql`((status = 'completed'::text) = (output IS NOT NULL)) AND ((output IS NULL) OR ((jsonb_typeof(output) = 'object'::text) AND (octet_length((output)::text) <= 65536)))`),
]);

export const modelComparisonVotes = pgTable("model_comparison_votes", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	itemId: uuid("item_id").notNull(),
	scores: jsonb().notNull(),
	note: text(),
	version: integer().notNull(),
	afterReveal: boolean("after_reveal").default(false).notNull(),
	votedBy: uuid("voted_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "model_comparison_votes_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.itemId],
			foreignColumns: [modelComparisonItems.organizationId, modelComparisonItems.id],
			name: "model_comparison_votes_item_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.votedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "model_comparison_votes_voted_by_fkey"
		}),
	unique("model_comparison_votes_organization_id_id_uq").on(table.id, table.organizationId),
	unique("model_comparison_votes_item_uq").on(table.organizationId, table.itemId),
	check("model_comparison_votes_scores_ck", sql`CHECK (model_comparison_scores_valid(scores`),
	check("model_comparison_votes_note_ck", sql`(note IS NULL) OR ((btrim(note) <> ''::text) AND (char_length(note) <= 2000))`),
	check("model_comparison_votes_version_ck", sql`version >= 1`),
	check("model_comparison_votes_times_ck", sql`updated_at >= created_at`),
]);

export const modelCalls = pgTable("model_calls", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agentKey: text("agent_key").notNull(),
	agentId: uuid("agent_id"),
	taskKey: text("task_key").notNull(),
	dataClass: text("data_class"),
	assignmentId: uuid("assignment_id"),
	entryId: uuid("entry_id"),
	route: text(),
	modelId: text("model_id"),
	region: text(),
	overrideId: uuid("override_id"),
	attempt: smallint(),
	status: text().notNull(),
	denyCode: text("deny_code"),
	errorCode: text("error_code"),
	refusalCategory: text("refusal_category"),
	inputTokens: integer("input_tokens"),
	outputTokens: integer("output_tokens"),
	cacheReadTokens: integer("cache_read_tokens"),
	cacheWriteTokens: integer("cache_write_tokens"),
	estimatedCost: numeric("estimated_cost", { precision: 14, scale:  4 }),
	currency: text(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }).notNull(),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	durationMs: integer("duration_ms"),
	budgetVersionId: uuid("budget_version_id"),
	reservedEur: numeric("reserved_eur", { precision: 14, scale:  4 }),
	costEur: numeric("cost_eur", { precision: 14, scale:  4 }),
	comparisonItemId: uuid("comparison_item_id"),
	agentReportId: uuid("agent_report_id"),
}, (table) => [
	index("model_calls_agent_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.agentId.asc().nullsLast().op("uuid_ops"), table.startedAt.desc().nullsFirst().op("timestamptz_ops")).where(sql`(agent_id IS NOT NULL)`),
	index("model_calls_agent_month_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.agentKey.asc().nullsLast().op("timestamptz_ops"), table.startedAt.asc().nullsLast().op("uuid_ops")),
	index("model_calls_agent_report_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.agentReportId.asc().nullsLast().op("uuid_ops"), table.startedAt.asc().nullsLast().op("timestamptz_ops")).where(sql`(agent_report_id IS NOT NULL)`),
	index("model_calls_budget_open_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.startedAt.asc().nullsLast().op("timestamptz_ops")).where(sql`(status = 'started'::text)`),
	uniqueIndex("model_calls_comparison_item_uq").using("btree", table.comparisonItemId.asc().nullsLast().op("uuid_ops")).where(sql`(comparison_item_id IS NOT NULL)`),
	index("model_calls_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.startedAt.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "model_calls_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentId],
			foreignColumns: [agents.organizationId, agents.id],
			name: "model_calls_agent_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentReportId],
			foreignColumns: [agentReports.organizationId, agentReports.id],
			name: "model_calls_agent_report_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.assignmentId],
			foreignColumns: [modelAssignments.organizationId, modelAssignments.id],
			name: "model_calls_assignment_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.entryId],
			foreignColumns: [modelCatalogEntries.organizationId, modelCatalogEntries.id],
			name: "model_calls_entry_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.overrideId],
			foreignColumns: [modelDataClassOverrides.organizationId, modelDataClassOverrides.id],
			name: "model_calls_override_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.budgetVersionId],
			foreignColumns: [modelBudgetVersions.organizationId, modelBudgetVersions.id],
			name: "model_calls_budget_version_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.comparisonItemId],
			foreignColumns: [modelComparisonItems.organizationId, modelComparisonItems.id],
			name: "model_calls_comparison_item_id_fkey"
		}),
	unique("model_calls_organization_id_id_uq").on(table.id, table.organizationId),
	check("model_calls_agent_key_ck", sql`(char_length(agent_key) >= 1) AND (char_length(agent_key) <= 100)`),
	check("model_calls_task_key_ck", sql`(char_length(task_key) >= 1) AND (char_length(task_key) <= 100)`),
	check("model_calls_data_class_ck", sql`(data_class IS NULL) OR (data_class = ANY (ARRAY['public'::text, 'internal'::text, 'confidential'::text, 'personal'::text]))`),
	check("model_calls_region_ck", sql`(region IS NULL) OR (region = ANY (ARRAY['local'::text, 'eu'::text, 'us'::text]))`),
	check("model_calls_attempt_ck", sql`(attempt IS NULL) OR (attempt = ANY (ARRAY[1, 2]))`),
	check("model_calls_attribution_ck", sql`(agent_report_id IS NULL) OR (comparison_item_id IS NULL)`),
	check("model_calls_status_ck", sql`status = ANY (ARRAY['started'::text, 'completed'::text, 'refused'::text, 'failed'::text, 'denied'::text])`),
	check("model_calls_deny_code_ck", sql`((status = 'denied'::text) = (deny_code IS NOT NULL)) AND ((deny_code IS NULL) OR (deny_code ~ '^[A-Z][A-Z0-9_]{0,59}$'::text))`),
	check("model_calls_error_code_ck", sql`((status = 'failed'::text) = (error_code IS NOT NULL)) AND ((error_code IS NULL) OR (error_code ~ '^[A-Z][A-Z0-9_]{0,59}$'::text))`),
	check("model_calls_refusal_ck", sql`(refusal_category IS NULL) OR ((status = 'refused'::text) AND (refusal_category ~ '^[a-z][a-z0-9_]{0,59}$'::text))`),
	check("model_calls_tokens_ck", sql`(COALESCE(input_tokens, 0) >= 0) AND (COALESCE(output_tokens, 0) >= 0) AND (COALESCE(cache_read_tokens, 0) >= 0) AND (COALESCE(cache_write_tokens, 0) >= 0)`),
	check("model_calls_usage_ck", sql`((input_tokens IS NULL) = (output_tokens IS NULL)) AND ((input_tokens IS NULL) = (cache_read_tokens IS NULL)) AND ((input_tokens IS NULL) = (cache_write_tokens IS NULL))`),
	check("model_calls_cost_ck", sql`((estimated_cost IS NULL) = (currency IS NULL)) AND (COALESCE(estimated_cost, (0)::numeric) >= (0)::numeric) AND ((currency IS NULL) OR (currency = ANY (ARRAY['USD'::text, 'EUR'::text]))) AND ((estimated_cost IS NULL) OR (input_tokens IS NOT NULL))`),
	check("model_calls_completed_ck", sql`(status <> 'completed'::text) OR ((input_tokens IS NOT NULL) AND (estimated_cost IS NOT NULL))`),
	check("model_calls_finished_ck", sql`((status = 'started'::text) = (finished_at IS NULL)) AND ((finished_at IS NULL) = (duration_ms IS NULL)) AND ((finished_at IS NULL) OR (finished_at >= started_at)) AND (COALESCE(duration_ms, 0) >= 0)`),
	check("model_calls_route_ck", sql`(route IS NULL) OR (route = ANY (ARRAY['anthropic_api'::text, 'anthropic_bedrock'::text, 'openai'::text, 'openrouter'::text, 'lmstudio'::text, 'openai_chatgpt'::text]))`),
	check("model_calls_reserved_ck", sql`((reserved_eur IS NULL) OR ((budget_version_id IS NOT NULL) AND (reserved_eur >= (0)::numeric) AND (reserved_eur = round(reserved_eur, 2)))) AND ((status <> 'denied'::text) OR (reserved_eur IS NULL))`),
	check("model_calls_cost_eur_ck", sql`((cost_eur IS NOT NULL) = ((status = ANY (ARRAY['completed'::text, 'refused'::text, 'failed'::text])) AND (reserved_eur IS NOT NULL))) AND (COALESCE(cost_eur, (0)::numeric) >= (0)::numeric)`),
	check("model_calls_target_ck", sql`(status = 'denied'::text) OR ((data_class IS NOT NULL) AND (entry_id IS NOT NULL) AND (route IS NOT NULL) AND (model_id IS NOT NULL) AND (region IS NOT NULL) AND (attempt IS NOT NULL) AND (((agent_id IS NOT NULL) AND (assignment_id IS NOT NULL)) OR ((comparison_item_id IS NOT NULL) AND (agent_id IS NULL) AND (assignment_id IS NULL))))`),
	check("model_calls_benchmark_ck", sql`((comparison_item_id IS NOT NULL) = (agent_key = 'benchmark'::text)) AND ((comparison_item_id IS NOT NULL) = (task_key ~~ 'benchmark.%'::text)) AND ((comparison_item_id IS NULL) OR ((task_key ~ '^benchmark\.[a-z][a-z0-9_]{0,39}$'::text) AND (agent_id IS NULL) AND (assignment_id IS NULL) AND (override_id IS NULL) AND ((data_class IS NULL) OR (data_class = 'public'::text)) AND ((attempt IS NULL) OR (attempt = 1))))`),
]);

export const outboundEmails = pgTable("outbound_emails", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	origin: text().notNull(),
	agentKey: text("agent_key").notNull(),
	counterpartyKind: text("counterparty_kind").notNull(),
	clientId: uuid("client_id"),
	clientContactId: uuid("client_contact_id"),
	leadId: uuid("lead_id"),
	supplierId: uuid("supplier_id"),
	recipient: text().notNull(),
	subject: text().notNull(),
	body: text().notNull(),
	templateId: uuid("template_id"),
	itemCount: integer("item_count"),
	totalAmount: numeric("total_amount", { precision: 14, scale:  2 }),
	logicalActionId: text("logical_action_id").notNull(),
	approvalId: uuid("approval_id").notNull(),
	payloadHash: text("payload_hash").notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	proposalId: uuid("proposal_id"),
	proposalContentHash: text("proposal_content_hash"),
	agentTaskId: uuid("agent_task_id"),
}, (table) => [
	index("outbound_emails_agent_task_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.agentTaskId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")).where(sql`(agent_task_id IS NOT NULL)`),
	index("outbound_emails_client_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.clientId.asc().nullsLast().op("uuid_ops"), table.origin.asc().nullsLast().op("uuid_ops")),
	index("outbound_emails_created_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	index("outbound_emails_proposal_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.proposalId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")).where(sql`(proposal_id IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "outbound_emails_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.approvalId],
			foreignColumns: [approvals.organizationId, approvals.id],
			name: "outbound_emails_approval_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId],
			foreignColumns: [clients.organizationId, clients.id],
			name: "outbound_emails_client_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId, table.clientContactId],
			foreignColumns: [clientContacts.organizationId, clientContacts.clientId, clientContacts.id],
			name: "outbound_emails_client_contact_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.leadId],
			foreignColumns: [leads.organizationId, leads.id],
			name: "outbound_emails_lead_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.supplierId],
			foreignColumns: [suppliers.organizationId, suppliers.id],
			name: "outbound_emails_supplier_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.templateId],
			foreignColumns: [emailTemplates.organizationId, emailTemplates.id],
			name: "outbound_emails_template_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "outbound_emails_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.proposalId],
			foreignColumns: [proposals.organizationId, proposals.id],
			name: "outbound_emails_proposal_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "outbound_emails_agent_task_id_fkey"
		}),
	unique("outbound_emails_organization_id_id_uq").on(table.id, table.organizationId),
	unique("outbound_emails_logical_action_uq").on(table.organizationId, table.logicalActionId),
	unique("outbound_emails_approval_uq").on(table.approvalId),
	check("outbound_emails_counterparty_ck", sql`((counterparty_kind = 'client'::text) AND (client_id IS NOT NULL) AND (client_contact_id IS NULL) AND (lead_id IS NULL) AND (supplier_id IS NULL)) OR ((counterparty_kind = 'client_contact'::text) AND (client_id IS NOT NULL) AND (client_contact_id IS NOT NULL) AND (lead_id IS NULL) AND (supplier_id IS NULL)) OR ((counterparty_kind = 'lead'::text) AND (lead_id IS NOT NULL) AND (client_id IS NULL) AND (client_contact_id IS NULL) AND (supplier_id IS NULL)) OR ((counterparty_kind = 'supplier'::text) AND (supplier_id IS NOT NULL) AND (client_id IS NULL) AND (client_contact_id IS NULL) AND (lead_id IS NULL))`),
	check("outbound_emails_recipient_ck", sql`(recipient = lower(btrim(recipient))) AND (char_length(recipient) <= 320) AND (recipient ~ '^[^@\s,;<>"()]+@[^@\s,;<>"()]+\.[^@\s,;<>"()]+$'::text)`),
	check("outbound_emails_subject_ck", sql`(btrim(subject) <> ''::text) AND (char_length(subject) <= 250) AND (subject !~ '[\r\n]'::text)`),
	check("outbound_emails_body_ck", sql`(btrim(body) <> ''::text) AND (char_length(body) <= 20000) AND (body !~ '\r'::text)`),
	check("outbound_emails_logical_action_id_ck", sql`logical_action_id ~ '^[A-Za-z0-9._:-]{1,200}$'::text`),
	check("outbound_emails_payload_hash_ck", sql`payload_hash ~ '^[0-9a-f]{64}$'::text`),
	check("outbound_emails_origin_ck", sql`origin = ANY (ARRAY['manual'::text, 'payment_reminder'::text, 'proposal'::text, 'agent_task'::text])`),
	check("outbound_emails_agent_ck", sql`((origin = 'manual'::text) AND (agent_key = 'cmo'::text)) OR ((origin = 'payment_reminder'::text) AND (agent_key = 'cfo'::text)) OR ((origin = 'proposal'::text) AND (agent_key = 'cmo'::text)) OR ((origin = 'agent_task'::text) AND (agent_key = ANY (ARRAY['ceo'::text, 'cfo'::text, 'cmo'::text, 'cto'::text, 'rnd'::text])))`),
	check("outbound_emails_reminder_ck", sql`((origin = ANY (ARRAY['manual'::text, 'proposal'::text, 'agent_task'::text])) AND (template_id IS NULL) AND (item_count IS NULL) AND (total_amount IS NULL)) OR ((origin = 'payment_reminder'::text) AND (counterparty_kind = ANY (ARRAY['client'::text, 'client_contact'::text])) AND (template_id IS NOT NULL) AND (item_count >= 1) AND (total_amount > (0)::numeric))`),
	check("outbound_emails_proposal_ck", sql`((origin = 'proposal'::text) = (proposal_id IS NOT NULL)) AND ((origin = 'proposal'::text) = (proposal_content_hash IS NOT NULL)) AND ((proposal_content_hash IS NULL) OR (proposal_content_hash ~ '^[0-9a-f]{64}$'::text)) AND ((origin <> 'proposal'::text) OR (counterparty_kind = ANY (ARRAY['client'::text, 'client_contact'::text, 'lead'::text])))`),
	check("outbound_emails_agent_task_ck", sql`((origin = 'agent_task'::text) = (agent_task_id IS NOT NULL)) AND ((origin <> 'agent_task'::text) OR (counterparty_kind = ANY (ARRAY['client'::text, 'client_contact'::text, 'lead'::text])))`),
]);

export const internalCostVersions = pgTable("internal_cost_versions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	version: integer().notNull(),
	dailyCost: numeric("daily_cost", { precision: 10, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	marginThresholdPercent: numeric("margin_threshold_percent", { precision: 5, scale:  2 }).notNull(),
	reason: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "internal_cost_versions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "internal_cost_versions_created_by_fkey"
		}),
	unique("internal_cost_versions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("internal_cost_versions_version_uq").on(table.organizationId, table.version),
	check("internal_cost_versions_currency_ck", sql`currency = 'EUR'::bpchar`),
	check("internal_cost_versions_daily_cost_ck", sql`daily_cost > (0)::numeric`),
	check("internal_cost_versions_version_ck", sql`version >= 1`),
	check("internal_cost_versions_threshold_ck", sql`(margin_threshold_percent >= (0)::numeric) AND (margin_threshold_percent <= (100)::numeric)`),
	check("internal_cost_versions_reason_ck", sql`(btrim(reason) <> ''::text) AND (char_length(reason) <= 500)`),
]);

export const outboundEmailAttachments = pgTable("outbound_email_attachments", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	outboundEmailId: uuid("outbound_email_id").notNull(),
	filename: text().notNull(),
	contentType: text("content_type").notNull(),
	sizeBytes: integer("size_bytes").notNull(),
	sha256: text().notNull(),
	content: bytea("content").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "outbound_email_attachments_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.outboundEmailId],
			foreignColumns: [outboundEmails.organizationId, outboundEmails.id],
			name: "outbound_email_attachments_email_fkey"
		}),
	unique("outbound_email_attachments_organization_id_id_uq").on(table.id, table.organizationId),
	unique("outbound_email_attachments_email_uq").on(table.outboundEmailId),
	check("outbound_email_attachments_content_type_ck", sql`content_type = 'application/pdf'::text`),
	check("outbound_email_attachments_filename_ck", sql`(char_length(filename) <= 80) AND (filename ~ '^[a-z0-9]+(-[a-z0-9]+)*\.pdf$'::text)`),
	check("outbound_email_attachments_size_ck", sql`((size_bytes >= 1) AND (size_bytes <= 2097152)) AND (size_bytes = octet_length(content))`),
	check("outbound_email_attachments_sha256_ck", sql`(sha256 ~ '^[0-9a-f]{64}$'::text) AND (sha256 = encode(sha256(content), 'hex'::text))`),
	check("outbound_email_attachments_pdf_ck", sql`SUBSTRING(content FROM 1 FOR 5) = '\x255044462d'::bytea`),
]);

export const serviceCatalogItems = pgTable("service_catalog_items", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	code: text().notNull(),
	description: text().notNull(),
	unitAmount: numeric("unit_amount", { precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	unit: text().notNull(),
	active: boolean().default(true).notNull(),
	notes: text(),
	createdBy: uuid("created_by").notNull(),
	updatedBy: uuid("updated_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	kind: text(),
	vatRate: numeric("vat_rate", { precision: 4, scale:  2 }),
	vatNature: text("vat_nature"),
}, (table) => [
	index("service_catalog_items_active_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.active.asc().nullsLast().op("uuid_ops"), table.code.asc().nullsLast().op("uuid_ops")),
	index("service_catalog_items_kind_missing_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops")).where(sql`(kind IS NULL)`),
	index("service_catalog_items_vat_missing_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops")).where(sql`(vat_rate IS NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "service_catalog_items_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "service_catalog_items_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.updatedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "service_catalog_items_updated_by_fkey"
		}),
	unique("service_catalog_items_organization_id_id_uq").on(table.id, table.organizationId),
	unique("service_catalog_items_code_uq").on(table.organizationId, table.code),
	check("service_catalog_items_code_ck", sql`code ~ '^[A-Z0-9][A-Z0-9-]{0,39}$'::text`),
	check("service_catalog_items_description_ck", sql`(btrim(description) <> ''::text) AND (char_length(description) <= 200) AND (description !~ '[\r\n]'::text)`),
	check("service_catalog_items_unit_amount_ck", sql`unit_amount >= (0)::numeric`),
	check("service_catalog_items_currency_ck", sql`currency ~ '^[A-Z]{3}$'::text`),
	check("service_catalog_items_unit_ck", sql`unit = ANY (ARRAY['forfait'::text, 'ora'::text, 'giorno'::text, 'mese'::text, 'anno'::text, 'pezzo'::text])`),
	check("service_catalog_items_notes_ck", sql`(notes IS NULL) OR ((btrim(notes) <> ''::text) AND (char_length(notes) <= 1000))`),
	check("service_catalog_items_kind_ck", sql`(kind IS NULL) OR (kind = ANY (ARRAY['product'::text, 'work'::text]))`),
	check("service_catalog_items_vat_rate_ck", sql`(vat_rate IS NULL) OR (vat_rate = ANY (ARRAY[(22)::numeric, (10)::numeric, (5)::numeric, (4)::numeric, (0)::numeric]))`),
	check("service_catalog_items_vat_nature_ck", sql`((vat_rate IS NULL) AND (vat_nature IS NULL)) OR ((vat_rate = (0)::numeric) AND (vat_nature IS NOT NULL) AND (vat_nature = ANY (ARRAY['N1'::text, 'N2.1'::text, 'N2.2'::text, 'N3.1'::text, 'N3.2'::text, 'N3.3'::text, 'N3.4'::text, 'N3.5'::text, 'N3.6'::text, 'N4'::text, 'N5'::text, 'N6.1'::text, 'N6.2'::text, 'N6.3'::text, 'N6.4'::text, 'N6.5'::text, 'N6.6'::text, 'N6.7'::text, 'N6.8'::text, 'N6.9'::text, 'N7'::text]))) OR ((vat_rate <> (0)::numeric) AND (vat_nature IS NULL))`),
]);

export const proposalItems = pgTable("proposal_items", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	proposalId: uuid("proposal_id").notNull(),
	position: integer().notNull(),
	catalogItemId: uuid("catalog_item_id"),
	code: text(),
	description: text().notNull(),
	quantity: numeric({ precision: 10, scale:  2 }).notNull(),
	unit: text().notNull(),
	unitAmount: numeric("unit_amount", { precision: 14, scale:  2 }).notNull(),
	lineAmount: numeric("line_amount", { precision: 14, scale:  2 }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	kind: text(),
	discountPercent: numeric("discount_percent", { precision: 5, scale:  2 }).default('0').notNull(),
	vatRate: numeric("vat_rate", { precision: 4, scale:  2 }),
	vatNature: text("vat_nature"),
	lineNetAmount: numeric("line_net_amount", { precision: 14, scale:  2 }).notNull(),
}, (table) => [
	index("proposal_items_catalog_item_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.catalogItemId.asc().nullsLast().op("uuid_ops")).where(sql`(catalog_item_id IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "proposal_items_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.proposalId],
			foreignColumns: [proposals.organizationId, proposals.id],
			name: "proposal_items_proposal_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.catalogItemId],
			foreignColumns: [serviceCatalogItems.organizationId, serviceCatalogItems.id],
			name: "proposal_items_catalog_item_id_fkey"
		}),
	unique("proposal_items_organization_id_id_uq").on(table.id, table.organizationId),
	unique("proposal_items_position_uq").on(table.proposalId, table.position),
	check("proposal_items_quantity_ck", sql`quantity > (0)::numeric`),
	check("proposal_items_position_ck", sql`("position" >= 1) AND ("position" <= 100)`),
	check("proposal_items_code_ck", sql`(code IS NULL) OR (code ~ '^[A-Z0-9][A-Z0-9-]{0,39}$'::text)`),
	check("proposal_items_catalog_code_ck", sql`(catalog_item_id IS NULL) OR (code IS NOT NULL)`),
	check("proposal_items_description_ck", sql`(btrim(description) <> ''::text) AND (char_length(description) <= 200) AND (description !~ '[\r\n]'::text)`),
	check("proposal_items_unit_ck", sql`unit = ANY (ARRAY['forfait'::text, 'ora'::text, 'giorno'::text, 'mese'::text, 'anno'::text, 'pezzo'::text])`),
	check("proposal_items_unit_amount_ck", sql`unit_amount >= (0)::numeric`),
	check("proposal_items_line_amount_ck", sql`line_amount = round((quantity * unit_amount), 2)`),
	check("proposal_items_kind_ck", sql`(kind IS NULL) OR (kind = ANY (ARRAY['product'::text, 'work'::text]))`),
	check("proposal_items_discount_percent_ck", sql`(discount_percent >= (0)::numeric) AND (discount_percent <= (100)::numeric)`),
	check("proposal_items_line_net_amount_ck", sql`line_net_amount = round(((line_amount * ((100)::numeric - discount_percent)) / (100)::numeric), 2)`),
	check("proposal_items_vat_rate_ck", sql`(vat_rate IS NULL) OR (vat_rate = ANY (ARRAY[(22)::numeric, (10)::numeric, (5)::numeric, (4)::numeric, (0)::numeric]))`),
	check("proposal_items_vat_nature_ck", sql`((vat_rate IS NULL) AND (vat_nature IS NULL)) OR ((vat_rate = (0)::numeric) AND (vat_nature IS NOT NULL) AND (vat_nature = ANY (ARRAY['N1'::text, 'N2.1'::text, 'N2.2'::text, 'N3.1'::text, 'N3.2'::text, 'N3.3'::text, 'N3.4'::text, 'N3.5'::text, 'N3.6'::text, 'N4'::text, 'N5'::text, 'N6.1'::text, 'N6.2'::text, 'N6.3'::text, 'N6.4'::text, 'N6.5'::text, 'N6.6'::text, 'N6.7'::text, 'N6.8'::text, 'N6.9'::text, 'N7'::text]))) OR ((vat_rate <> (0)::numeric) AND (vat_nature IS NULL))`),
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
	subject: text(),
	body: text(),
	vatAmount: numeric("vat_amount", { precision: 14, scale:  2 }),
	grossAmount: numeric("gross_amount", { precision: 14, scale:  2 }),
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
	foreignKey({
			columns: [table.organizationId, table.approvalRequestId],
			foreignColumns: [approvals.organizationId, approvals.id],
			name: "proposals_approval_request_id_fkey"
		}),
	unique("proposals_organization_id_id_uq").on(table.id, table.organizationId),
	unique("proposals_opportunity_id_version_key").on(table.opportunityId, table.version),
	check("proposals_status_check", sql`status = ANY (ARRAY['draft'::text, 'pending_approval'::text, 'approved'::text, 'sent'::text, 'accepted'::text, 'rejected'::text, 'expired'::text])`),
	check("proposals_subject_ck", sql`(subject IS NULL) OR ((btrim(subject) <> ''::text) AND (char_length(subject) <= 250) AND (subject !~ '[\r\n]'::text))`),
	check("proposals_body_ck", sql`(body IS NULL) OR ((btrim(body) <> ''::text) AND (char_length(body) <= 20000))`),
	check("proposals_pending_ck", sql`(status <> 'pending_approval'::text) OR ((approval_request_id IS NOT NULL) AND (payload_hash IS NOT NULL))`),
	check("proposals_payload_hash_ck", sql`(payload_hash IS NULL) OR (payload_hash ~ '^[0-9a-f]{64}$'::text)`),
	check("proposals_vat_ck", sql`((vat_amount IS NULL) AND (gross_amount IS NULL)) OR ((vat_amount >= (0)::numeric) AND (gross_amount = (amount + vat_amount)))`),
]);

export const notificationSettings = pgTable("notification_settings", {
	organizationId: uuid("organization_id").primaryKey().notNull(),
	approvalsEnabled: boolean("approvals_enabled").notNull(),
	uncertainEnabled: boolean("uncertain_enabled").notNull(),
	failuresEnabled: boolean("failures_enabled").notNull(),
	digestEnabled: boolean("digest_enabled").notNull(),
	quietStartMinute: smallint("quiet_start_minute").notNull(),
	quietEndMinute: smallint("quiet_end_minute").notNull(),
	digestMinute: smallint("digest_minute").notNull(),
	version: integer().notNull(),
	updatedBy: uuid("updated_by").notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	modelBudgetEnabled: boolean("model_budget_enabled").default(true).notNull(),
	agentReportsEnabled: boolean("agent_reports_enabled").default(true).notNull(),
	modelOverridesEnabled: boolean("model_overrides_enabled").default(true).notNull(),
	backupsEnabled: boolean("backups_enabled").default(true).notNull(),
	agentTasksEnabled: boolean("agent_tasks_enabled").default(true).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "notification_settings_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.updatedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "notification_settings_updated_by_fkey"
		}),
	check("notification_settings_minutes_ck", sql`((quiet_start_minute >= 0) AND (quiet_start_minute <= 1439)) AND ((quiet_end_minute >= 0) AND (quiet_end_minute <= 1439)) AND ((digest_minute >= 0) AND (digest_minute <= 1439))`),
	check("notification_settings_digest_ck", sql`(quiet_start_minute = quiet_end_minute) OR ((quiet_start_minute < quiet_end_minute) AND (NOT ((digest_minute >= quiet_start_minute) AND (digest_minute < quiet_end_minute)))) OR ((quiet_start_minute > quiet_end_minute) AND (NOT ((digest_minute >= quiet_start_minute) OR (digest_minute < quiet_end_minute))))`),
	check("notification_settings_version_ck", sql`version >= 1`),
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
	closedAt: timestamp("closed_at", { withTimezone: true, mode: 'string' }),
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
	check("opportunities_closed_at_ck", sql`(closed_at IS NULL) OR (stage = ANY (ARRAY['won'::text, 'lost'::text]))`),
]);

export const agentReportVerdicts = pgTable("agent_report_verdicts", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	reportId: uuid("report_id").notNull(),
	version: integer().notNull(),
	verdict: text().notNull(),
	note: text(),
	decidedBy: uuid("decided_by").notNull(),
	decidedAt: timestamp("decided_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_report_verdicts_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.reportId],
			foreignColumns: [agentReports.organizationId, agentReports.id],
			name: "agent_report_verdicts_report_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.decidedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "agent_report_verdicts_decided_by_fkey"
		}),
	unique("agent_report_verdicts_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_report_verdicts_version_uq").on(table.organizationId, table.reportId, table.version),
	check("agent_report_verdicts_version_ck", sql`version >= 1`),
	check("agent_report_verdicts_verdict_ck", sql`verdict = ANY (ARRAY['accepted'::text, 'rework'::text, 'rejected'::text])`),
	check("agent_report_verdicts_note_ck", sql`(note IS NULL) OR ((btrim(note) <> ''::text) AND (char_length(note) <= 500))`),
]);

export const approvals = pgTable("approvals", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	logicalActionId: text("logical_action_id").notNull(),
	idempotencyKey: text("idempotency_key").notNull(),
	operationType: text("operation_type").notNull(),
	provider: text().notNull(),
	agentId: uuid("agent_id").notNull(),
	taskId: text("task_id"),
	payload: jsonb().notNull(),
	payloadHash: text("payload_hash").notNull(),
	riskLevel: text("risk_level").notNull(),
	policyVersion: integer("policy_version").notNull(),
	maxCostCents: integer("max_cost_cents").notNull(),
	resource: text(),
	recipients: jsonb().default([]).notNull(),
	requestedAt: timestamp("requested_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	status: text().default('PENDING').notNull(),
	version: integer().default(1).notNull(),
	decidedBy: uuid("decided_by"),
	decidedAt: timestamp("decided_at", { withTimezone: true, mode: 'string' }),
	decisionReason: text("decision_reason"),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }),
	revokedBy: uuid("revoked_by"),
	revokedAt: timestamp("revoked_at", { withTimezone: true, mode: 'string' }),
	revocationReason: text("revocation_reason"),
	consumedAt: timestamp("consumed_at", { withTimezone: true, mode: 'string' }),
	expiredAt: timestamp("expired_at", { withTimezone: true, mode: 'string' }),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	presentedAt: timestamp("presented_at", { withTimezone: true, mode: 'string' }),
	presentation: text(),
}, (table) => [
	index("approvals_presented_cap_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.presentedAt.asc().nullsLast().op("uuid_ops")).where(sql`(presentation = 'cap'::text)`),
	index("approvals_queue_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.requestedAt.asc().nullsLast().op("timestamptz_ops"), table.id.asc().nullsLast().op("timestamptz_ops")).where(sql`((status = 'PENDING'::text) AND (presented_at IS NULL))`),
	index("approvals_status_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.status.asc().nullsLast().op("uuid_ops"), table.requestedAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "approvals_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentId],
			foreignColumns: [agents.organizationId, agents.id],
			name: "approvals_agent_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.decidedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "approvals_decided_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.revokedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "approvals_revoked_by_fkey"
		}),
	unique("approvals_organization_id_id_uq").on(table.id, table.organizationId),
	unique("approvals_logical_action_uq").on(table.organizationId, table.logicalActionId),
	unique("approvals_idempotency_key_uq").on(table.organizationId, table.idempotencyKey),
	check("approvals_logical_action_id_ck", sql`logical_action_id ~ '^[A-Za-z0-9._:-]{1,200}$'::text`),
	check("approvals_idempotency_key_ck", sql`idempotency_key ~ '^[0-9a-f]{64}$'::text`),
	check("approvals_payload_hash_ck", sql`payload_hash ~ '^[0-9a-f]{64}$'::text`),
	check("approvals_payload_ck", sql`jsonb_typeof(payload) = 'object'::text`),
	check("approvals_level_ck", sql`risk_level = 'L2'::text`),
	check("approvals_policy_version_ck", sql`policy_version >= 1`),
	check("approvals_cost_ck", sql`max_cost_cents >= 0`),
	check("approvals_recipients_ck", sql`jsonb_typeof(recipients) = 'array'::text`),
	check("approvals_version_ck", sql`version >= 1`),
	check("approvals_status_ck", sql`status = ANY (ARRAY['PENDING'::text, 'APPROVED'::text, 'REJECTED'::text, 'EXPIRED'::text, 'REVOKED'::text, 'CONSUMED'::text])`),
	check("approvals_pending_ck", sql`(status <> 'PENDING'::text) OR ((decided_by IS NULL) AND (decided_at IS NULL) AND (decision_reason IS NULL) AND (expires_at IS NULL) AND (revoked_by IS NULL) AND (revoked_at IS NULL) AND (revocation_reason IS NULL) AND (consumed_at IS NULL) AND (expired_at IS NULL))`),
	check("approvals_rejected_ck", sql`(status <> 'REJECTED'::text) OR ((decided_by IS NOT NULL) AND (decided_at IS NOT NULL) AND (btrim(COALESCE(decision_reason, ''::text)) <> ''::text) AND (expires_at IS NULL) AND (revoked_by IS NULL) AND (revoked_at IS NULL) AND (revocation_reason IS NULL) AND (consumed_at IS NULL) AND (expired_at IS NULL))`),
	check("approvals_approved_ck", sql`(status <> ALL (ARRAY['APPROVED'::text, 'EXPIRED'::text, 'REVOKED'::text, 'CONSUMED'::text])) OR ((decided_by IS NOT NULL) AND (decided_at IS NOT NULL) AND (expires_at IS NOT NULL) AND (expires_at > decided_at) AND (expires_at <= (decided_at + '48:00:00'::interval)))`),
	check("approvals_revoked_ck", sql`(status = 'REVOKED'::text) = ((revoked_by IS NOT NULL) AND (revoked_at IS NOT NULL) AND (btrim(COALESCE(revocation_reason, ''::text)) <> ''::text))`),
	check("approvals_revoked_fields_ck", sql`(status = 'REVOKED'::text) OR ((revoked_by IS NULL) AND (revoked_at IS NULL) AND (revocation_reason IS NULL))`),
	check("approvals_consumed_ck", sql`(status = 'CONSUMED'::text) = (consumed_at IS NOT NULL)`),
	check("approvals_expired_ck", sql`(status = 'EXPIRED'::text) = (expired_at IS NOT NULL)`),
	check("approvals_consumed_in_time_ck", sql`(consumed_at IS NULL) OR (consumed_at < expires_at)`),
	check("approvals_revoked_in_time_ck", sql`(revoked_at IS NULL) OR (revoked_at < expires_at)`),
	check("approvals_expired_after_ck", sql`(expired_at IS NULL) OR (expired_at >= expires_at)`),
	check("approvals_decided_after_request_ck", sql`(decided_at IS NULL) OR (decided_at >= requested_at)`),
	check("approvals_presentation_ck", sql`(presentation IS NULL) OR (presentation = ANY (ARRAY['cap'::text, 'urgent'::text, 'owner_early'::text]))`),
	check("approvals_presented_pair_ck", sql`(presented_at IS NULL) = (presentation IS NULL)`),
	check("approvals_presented_after_request_ck", sql`(presented_at IS NULL) OR (presented_at >= requested_at)`),
	check("approvals_decided_presented_ck", sql`(status = 'PENDING'::text) OR (presented_at IS NOT NULL)`),
]);

export const initiatives = pgTable("initiatives", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	origin: text().notNull(),
	kind: text().notNull(),
	title: text().notNull(),
	objective: text().notNull(),
	responsibleAgentKey: text("responsible_agent_key").notNull(),
	evidence: jsonb().default([]).notNull(),
	risks: jsonb().default([]).notNull(),
	alternatives: jsonb().default([]).notNull(),
	maxCostEur: numeric("max_cost_eur", { precision: 12, scale:  2 }),
	deadline: date(),
	environment: text(),
	completionCriterion: text("completion_criterion"),
	stopRule: text("stop_rule"),
	leadId: uuid("lead_id"),
	opportunityId: uuid("opportunity_id"),
	status: text().default('DRAFT').notNull(),
	outcome: text(),
	actualCostEur: numeric("actual_cost_eur", { precision: 12, scale:  2 }),
	decision: text(),
	report: text(),
	reviewedBy: uuid("reviewed_by"),
	completedAt: timestamp("completed_at", { withTimezone: true, mode: 'string' }),
	version: integer().default(1).notNull(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("initiatives_autonomous_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")).where(sql`(origin <> 'owner'::text)`),
	index("initiatives_research_active_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops")).where(sql`((kind = 'research'::text) AND (status = ANY (ARRAY['AUTHORIZED'::text, 'IN_PROGRESS'::text, 'UNDER_REVIEW'::text, 'BLOCKED'::text])))`),
	index("initiatives_status_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("text_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "initiatives_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.responsibleAgentKey],
			foreignColumns: [agents.organizationId, agents.key],
			name: "initiatives_responsible_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.leadId],
			foreignColumns: [leads.organizationId, leads.id],
			name: "initiatives_lead_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.opportunityId],
			foreignColumns: [opportunities.organizationId, opportunities.id],
			name: "initiatives_opportunity_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.reviewedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "initiatives_reviewed_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "initiatives_created_by_fkey"
		}),
	unique("initiatives_organization_id_id_uq").on(table.id, table.organizationId),
	check("initiatives_evidence_ck", sql`CHECK (initiative_evidence_valid(evidence`),
	check("initiatives_risks_ck", sql`CHECK (initiative_text_list_valid(risks, 10, 500`),
	check("initiatives_alternatives_ck", sql`CHECK (initiative_text_list_valid(alternatives, 10, 500`),
	check("initiatives_origin_ck", sql`origin = ANY (ARRAY['owner'::text, 'ceo'::text, 'rnd'::text])`),
	check("initiatives_kind_ck", sql`kind = ANY (ARRAY['strategic'::text, 'research'::text])`),
	check("initiatives_created_by_ck", sql`(origin = 'owner'::text) = (created_by IS NOT NULL)`),
	check("initiatives_title_ck", sql`(btrim(title) <> ''::text) AND (char_length(title) <= 200)`),
	check("initiatives_objective_ck", sql`(btrim(objective) <> ''::text) AND (char_length(objective) <= 1000)`),
	check("initiatives_max_cost_ck", sql`(max_cost_eur IS NULL) OR (max_cost_eur > (0)::numeric)`),
	check("initiatives_environment_ck", sql`(environment IS NULL) OR ((btrim(environment) <> ''::text) AND (char_length(environment) <= 1000))`),
	check("initiatives_completion_criterion_ck", sql`(completion_criterion IS NULL) OR ((btrim(completion_criterion) <> ''::text) AND (char_length(completion_criterion) <= 1000))`),
	check("initiatives_stop_rule_ck", sql`(stop_rule IS NULL) OR ((btrim(stop_rule) <> ''::text) AND (char_length(stop_rule) <= 1000))`),
	check("initiatives_status_ck", sql`status = ANY (ARRAY['DRAFT'::text, 'PROPOSED'::text, 'EVALUATING'::text, 'AUTHORIZED'::text, 'IN_PROGRESS'::text, 'UNDER_REVIEW'::text, 'BLOCKED'::text, 'COMPLETED'::text, 'REJECTED'::text, 'CANCELLED'::text])`),
	check("initiatives_outcome_ck", sql`(outcome IS NULL) OR (outcome = ANY (ARRAY['goal_met'::text, 'goal_not_met'::text, 'stopped'::text]))`),
	check("initiatives_decision_ck", sql`(decision IS NULL) OR (decision = ANY (ARRAY['continue_with_new_decision'::text, 'stop'::text]))`),
	check("initiatives_actual_cost_ck", sql`(actual_cost_eur IS NULL) OR (actual_cost_eur >= (0)::numeric)`),
	check("initiatives_report_ck", sql`(report IS NULL) OR ((btrim(report) <> ''::text) AND (char_length(report) <= 2000))`),
	check("initiatives_completion_ck", sql`((status = 'COMPLETED'::text) AND (outcome IS NOT NULL) AND (actual_cost_eur IS NOT NULL) AND (decision IS NOT NULL) AND (report IS NOT NULL) AND (reviewed_by IS NOT NULL) AND (completed_at IS NOT NULL)) OR ((status <> 'COMPLETED'::text) AND (outcome IS NULL) AND (actual_cost_eur IS NULL) AND (decision IS NULL) AND (report IS NULL) AND (reviewed_by IS NULL) AND (completed_at IS NULL))`),
	check("initiatives_version_ck", sql`version >= 1`),
]);

export const initiativeTransitions = pgTable("initiative_transitions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	initiativeId: uuid("initiative_id").notNull(),
	version: integer().notNull(),
	fromStatus: text("from_status"),
	toStatus: text("to_status").notNull(),
	reason: text(),
	actorUserId: uuid("actor_user_id"),
	actorAgentKey: text("actor_agent_key"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("initiative_transitions_initiative_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.initiativeId.asc().nullsLast().op("int4_ops"), table.version.asc().nullsLast().op("int4_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "initiative_transitions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.initiativeId],
			foreignColumns: [initiatives.organizationId, initiatives.id],
			name: "initiative_transitions_initiative_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.actorUserId],
			foreignColumns: [users.organizationId, users.id],
			name: "initiative_transitions_actor_user_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.actorAgentKey],
			foreignColumns: [agents.organizationId, agents.key],
			name: "initiative_transitions_actor_agent_fkey"
		}),
	unique("initiative_transitions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("initiative_transitions_version_uq").on(table.organizationId, table.initiativeId, table.version),
	check("initiative_transitions_actor_ck", sql`(actor_user_id IS NULL) <> (actor_agent_key IS NULL)`),
	check("initiative_transitions_status_ck", sql`((from_status IS NULL) OR (from_status = ANY (ARRAY['DRAFT'::text, 'PROPOSED'::text, 'EVALUATING'::text, 'AUTHORIZED'::text, 'IN_PROGRESS'::text, 'UNDER_REVIEW'::text, 'BLOCKED'::text, 'COMPLETED'::text, 'REJECTED'::text, 'CANCELLED'::text]))) AND (to_status = ANY (ARRAY['DRAFT'::text, 'PROPOSED'::text, 'EVALUATING'::text, 'AUTHORIZED'::text, 'IN_PROGRESS'::text, 'UNDER_REVIEW'::text, 'BLOCKED'::text, 'COMPLETED'::text, 'REJECTED'::text, 'CANCELLED'::text]))`),
	check("initiative_transitions_creation_ck", sql`(from_status IS NULL) = ((to_status = 'DRAFT'::text) AND (version = 1))`),
	check("initiative_transitions_reason_ck", sql`(reason IS NULL) OR ((btrim(reason) <> ''::text) AND (char_length(reason) <= 500))`),
	check("initiative_transitions_reason_required_ck", sql`(reason IS NOT NULL) OR (NOT ((to_status = ANY (ARRAY['REJECTED'::text, 'BLOCKED'::text, 'CANCELLED'::text])) OR ((from_status = 'UNDER_REVIEW'::text) AND (to_status = 'IN_PROGRESS'::text))))`),
	check("initiative_transitions_version_ck", sql`version >= 1`),
]);

export const initiativeJournalEntries = pgTable("initiative_journal_entries", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	initiativeId: uuid("initiative_id").notNull(),
	kind: text().notNull(),
	text: text().notNull(),
	source: text(),
	certainty: text(),
	amountEur: numeric("amount_eur", { precision: 12, scale:  2 }),
	spentOn: date("spent_on"),
	reversesId: uuid("reverses_id"),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("initiative_journal_entries_initiative_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.initiativeId.asc().nullsLast().op("uuid_ops"), table.createdAt.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("initiative_journal_entries_reversal_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.reversesId.asc().nullsLast().op("uuid_ops")).where(sql`(reverses_id IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "initiative_journal_entries_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.initiativeId],
			foreignColumns: [initiatives.organizationId, initiatives.id],
			name: "initiative_journal_entries_initiative_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.initiativeId, table.reversesId],
			foreignColumns: [table.organizationId, table.initiativeId, table.id],
			name: "initiative_journal_entries_reverses_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "initiative_journal_entries_created_by_fkey"
		}),
	unique("initiative_journal_entries_organization_id_id_uq").on(table.id, table.organizationId),
	unique("initiative_journal_entries_initiative_entry_uq").on(table.id, table.organizationId, table.initiativeId),
	check("initiative_journal_entries_kind_ck", sql`kind = ANY (ARRAY['note'::text, 'finding'::text, 'expense'::text, 'expense_reversal'::text])`),
	check("initiative_journal_entries_text_ck", sql`(btrim(text) <> ''::text) AND (char_length(text) <= 2000)`),
	check("initiative_journal_entries_finding_ck", sql`((kind = 'finding'::text) AND (source IS NOT NULL) AND (certainty IS NOT NULL)) OR ((kind <> 'finding'::text) AND (source IS NULL) AND (certainty IS NULL))`),
	check("initiative_journal_entries_source_ck", sql`(source IS NULL) OR ((btrim(source) <> ''::text) AND (char_length(source) <= 500))`),
	check("initiative_journal_entries_certainty_ck", sql`(certainty IS NULL) OR (certainty = ANY (ARRAY['fact'::text, 'inference'::text, 'hypothesis'::text]))`),
	check("initiative_journal_entries_amount_ck", sql`((kind = ANY (ARRAY['expense'::text, 'expense_reversal'::text])) AND (amount_eur IS NOT NULL) AND (amount_eur > (0)::numeric) AND (spent_on IS NOT NULL)) OR ((kind = ANY (ARRAY['note'::text, 'finding'::text])) AND (amount_eur IS NULL) AND (spent_on IS NULL))`),
	check("initiative_journal_entries_reverses_ck", sql`(kind = 'expense_reversal'::text) = (reverses_id IS NOT NULL)`),
	check("initiative_journal_entries_reverses_self_ck", sql`(reverses_id IS NULL) OR (reverses_id <> id)`),
]);

export const agentReportScheduleTurns = pgTable("agent_report_schedule_turns", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	taskKey: text("task_key").notNull(),
	scheduledFor: date("scheduled_for").notNull(),
	scheduleId: uuid("schedule_id").notNull(),
	status: text().notNull(),
	skipCode: text("skip_code"),
	reportId: uuid("report_id"),
	firstAt: timestamp("first_at", { withTimezone: true, mode: 'string' }).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	index("agent_report_schedule_turns_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.taskKey.asc().nullsLast().op("text_ops"), table.scheduledFor.desc().nullsFirst().op("date_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_report_schedule_turns_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.scheduleId],
			foreignColumns: [agentReportSchedules.organizationId, agentReportSchedules.id],
			name: "agent_report_schedule_turns_schedule_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.reportId],
			foreignColumns: [agentReports.organizationId, agentReports.id],
			name: "agent_report_schedule_turns_report_id_fkey"
		}),
	unique("agent_report_schedule_turns_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_report_schedule_turns_day_uq").on(table.organizationId, table.taskKey, table.scheduledFor),
	check("agent_report_schedule_turns_status_ck", sql`status = ANY (ARRAY['created'::text, 'skipped'::text])`),
	check("agent_report_schedule_turns_outcome_ck", sql`((status = 'created'::text) = (report_id IS NOT NULL)) AND ((status = 'skipped'::text) = (skip_code IS NOT NULL))`),
	check("agent_report_schedule_turns_times_ck", sql`updated_at >= first_at`),
	check("agent_report_schedule_turns_skip_ck", sql`(skip_code IS NULL) OR (skip_code = ANY (ARRAY['BUDGET_NOT_SET'::text, 'EMERGENCY_STOP'::text, 'REPORT_PENDING'::text, 'AGENT_MISSING'::text, 'NOTHING_TO_REVIEW'::text, 'AGENT_BUDGET_REACHED'::text, 'COST_NOT_COMPUTABLE'::text, 'CALL_BUDGET_EXCEEDED'::text, 'BUDGET_EXHAUSTED'::text, 'AGENT_BUDGET_TOO_LOW'::text]))`),
]);

export const gateDecisions = pgTable("gate_decisions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	gateKey: text("gate_key").notNull(),
	version: integer().notNull(),
	decision: text().notNull(),
	releasedVersion: text("released_version").notNull(),
	attested: jsonb().default([]).notNull(),
	acknowledgedUnmet: jsonb("acknowledged_unmet").default([]).notNull(),
	residualDefects: text("residual_defects"),
	allowedCapabilities: text("allowed_capabilities"),
	approvedBudgetEur: numeric("approved_budget_eur", { precision: 10, scale:  2 }),
	delegationUntil: date("delegation_until"),
	ownerName: text("owner_name").notNull(),
	revocationConditions: text("revocation_conditions"),
	reviewOn: date("review_on").notNull(),
	resubmitConditions: text("resubmit_conditions"),
	reason: text().notNull(),
	evidenceSnapshot: jsonb("evidence_snapshot").notNull(),
	evidenceHash: text("evidence_hash").notNull(),
	decidedBy: uuid("decided_by").notNull(),
	decidedAt: timestamp("decided_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "gate_decisions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.decidedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "gate_decisions_decided_by_fkey"
		}),
	unique("gate_decisions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("gate_decisions_version_uq").on(table.organizationId, table.gateKey, table.version),
	check("gate_decisions_decision_ck", sql`decision = ANY (ARRAY['go'::text, 'go_limited'::text, 'no_go'::text])`),
	check("gate_decisions_gate_key_ck", sql`gate_key = ANY (ARRAY['G1'::text, 'G2'::text, 'G3'::text, 'G4'::text, 'G5'::text])`),
	check("gate_decisions_version_ck", sql`version >= 1`),
	check("gate_decisions_released_version_ck", sql`(btrim(released_version) <> ''::text) AND (char_length(released_version) <= 100)`),
	check("gate_decisions_owner_name_ck", sql`(btrim(owner_name) <> ''::text) AND (char_length(owner_name) <= 200)`),
	check("gate_decisions_reason_ck", sql`(btrim(reason) <> ''::text) AND (char_length(reason) <= 2000)`),
	check("gate_decisions_residual_defects_ck", sql`(residual_defects IS NULL) OR ((btrim(residual_defects) <> ''::text) AND (char_length(residual_defects) <= 2000))`),
	check("gate_decisions_allowed_capabilities_ck", sql`(allowed_capabilities IS NULL) OR ((btrim(allowed_capabilities) <> ''::text) AND (char_length(allowed_capabilities) <= 2000))`),
	check("gate_decisions_revocation_conditions_ck", sql`(revocation_conditions IS NULL) OR ((btrim(revocation_conditions) <> ''::text) AND (char_length(revocation_conditions) <= 2000))`),
	check("gate_decisions_resubmit_ck", sql`((decision = 'no_go'::text) = (resubmit_conditions IS NOT NULL)) AND ((resubmit_conditions IS NULL) OR ((btrim(resubmit_conditions) <> ''::text) AND (char_length(resubmit_conditions) <= 2000)))`),
	check("gate_decisions_budget_ck", sql`(approved_budget_eur IS NULL) OR (approved_budget_eur > (0)::numeric)`),
	check("gate_decisions_attested_ck", sql`CHECK (gate_attested_valid(attested`),
	check("gate_decisions_acknowledged_ck", sql`gate_codes_valid(acknowledged_unmet) AND ((decision <> 'no_go'::text) OR (acknowledged_unmet = '[]'::jsonb))`),
	check("gate_decisions_snapshot_ck", sql`CHECK (COALESCE(((jsonb_typeof(evidence_snapshot) = 'object'::text) AND ((evidence_snapshot ->> 'gateKey'::text) = gate_key) AND (jsonb_typeof((evidence_snapshot -> 'facts'::text)) = 'object'::text) AND (jsonb_typeof((evidence_snapshot -> 'evidence'::text)) = 'array'::text)), false`),
	check("gate_decisions_hash_ck", sql`evidence_hash ~ '^[0-9a-f]{64}$'::text`),
]);

export const auditEvents = pgTable("audit_events", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	kind: text().notNull(),
	actorKind: text("actor_kind").notNull(),
	actorUserId: uuid("actor_user_id"),
	agentKey: text("agent_key"),
	operationType: text("operation_type"),
	riskLevel: text("risk_level"),
	outcome: text(),
	ruleCode: text("rule_code"),
	payloadHash: text("payload_hash"),
	policyVersion: integer("policy_version"),
	logicalActionId: text("logical_action_id"),
	ledgerId: uuid("ledger_id"),
	reason: text(),
	details: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`clock_timestamp()`).notNull(),
	approvalId: uuid("approval_id"),
}, (table) => [
	index("audit_events_approval_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.approvalId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("uuid_ops")).where(sql`(approval_id IS NOT NULL)`),
	index("audit_events_kind_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.kind.asc().nullsLast().op("uuid_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	index("audit_events_ledger_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.ledgerId.asc().nullsLast().op("uuid_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")).where(sql`(ledger_id IS NOT NULL)`),
	index("audit_events_logical_action_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.logicalActionId.asc().nullsLast().op("uuid_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")).where(sql`(logical_action_id IS NOT NULL)`),
	index("audit_events_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId, table.actorUserId],
			foreignColumns: [users.organizationId, users.id],
			name: "audit_events_actor_user_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.approvalId],
			foreignColumns: [approvals.organizationId, approvals.id],
			name: "audit_events_approval_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.ledgerId],
			foreignColumns: [externalActionLedger.organizationId, externalActionLedger.id],
			name: "audit_events_ledger_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "audit_events_organization_id_fkey"
		}),
	check("audit_events_actor_kind_ck", sql`actor_kind = ANY (ARRAY['owner'::text, 'agent'::text, 'system'::text])`),
	check("audit_events_agent_report_schedule_ck", sql`(kind <> 'agent_report_schedule_changed'::text) OR (actor_kind = 'owner'::text)`),
	check("audit_events_agent_report_verdict_ck", sql`(kind <> 'agent_report_verdict'::text) OR (actor_kind = 'owner'::text)`),
	check("audit_events_approval_ck", sql`(kind !~~ 'approval\_%'::text) OR (approval_id IS NOT NULL)`),
	check("audit_events_approval_owner_ck", sql`(kind <> ALL (ARRAY['approval_approved'::text, 'approval_rejected'::text, 'approval_revoked'::text, 'approval_requeued'::text])) OR (actor_kind = 'owner'::text)`),
	check("audit_events_approval_presented_ck", sql`(kind <> 'approval_presented'::text) OR (((details ->> 'presentation'::text) = ANY (ARRAY['cap'::text, 'urgent'::text, 'owner_early'::text])) AND ((actor_kind = 'owner'::text) = ((details ->> 'presentation'::text) = 'owner_early'::text)) AND (actor_kind = ANY (ARRAY['owner'::text, 'system'::text])))`),
	check("audit_events_approval_reason_ck", sql`(kind <> ALL (ARRAY['approval_rejected'::text, 'approval_revoked'::text])) OR (btrim(COALESCE(reason, ''::text)) <> ''::text)`),
	check("audit_events_approval_requested_ck", sql`(kind <> 'approval_requested'::text) OR ((actor_kind = 'agent'::text) AND (agent_key IS NOT NULL))`),
	check("audit_events_approval_system_ck", sql`(kind <> ALL (ARRAY['approval_consumed'::text, 'approval_expired'::text])) OR (actor_kind = 'system'::text)`),
	check("audit_events_backup_settings_ck", sql`(kind <> 'backup_settings_changed'::text) OR ((actor_kind = 'owner'::text) AND (actor_user_id IS NOT NULL))`),
	check("audit_events_commercial_chain_ck", sql`(kind <> ALL (ARRAY['commercial_chain_started'::text, 'commercial_chain_cancelled'::text])) OR ((actor_kind = 'owner'::text) AND (actor_user_id IS NOT NULL))`),
	check("audit_events_agent_action_ck", sql`(kind <> 'agent_action_proposed'::text) OR ((actor_kind = 'agent'::text) AND (agent_key IS NOT NULL) AND (rule_code IS NOT NULL))`),
	check("audit_events_decision_ck", sql`(kind <> 'governor_decision'::text) OR ((outcome IS NOT NULL) AND (rule_code IS NOT NULL) AND (policy_version IS NOT NULL) AND (agent_key IS NOT NULL))`),
	check("audit_events_delegation_ck", sql`(kind <> 'delegation_evaluated'::text) OR ((actor_kind = 'agent'::text) AND (agent_key IS NOT NULL) AND (outcome IS NOT NULL) AND (outcome = ANY (ARRAY['ALLOW'::text, 'DENY'::text])) AND (rule_code IS NOT NULL) AND (policy_version IS NOT NULL))`),
	check("audit_events_gate_decision_ck", sql`(kind <> 'gate_decision_recorded'::text) OR ((actor_kind = 'owner'::text) AND (actor_user_id IS NOT NULL) AND COALESCE(((details ->> 'gateKey'::text) = ANY (ARRAY['G1'::text, 'G2'::text, 'G3'::text, 'G4'::text, 'G5'::text])), false) AND (btrim(COALESCE(reason, ''::text)) <> ''::text))`),
	check("audit_events_internal_cost_ck", sql`(kind <> 'internal_cost_changed'::text) OR ((actor_kind = 'owner'::text) AND (btrim(COALESCE(reason, ''::text)) <> ''::text))`),
	check("audit_events_agent_budget_ck", sql`(kind <> 'agent_budget_changed'::text) OR ((actor_kind = 'owner'::text) AND (actor_user_id IS NOT NULL) AND (btrim(COALESCE(reason, ''::text)) <> ''::text))`),
	check("audit_events_kind_ck", sql`kind = ANY (ARRAY['governor_decision'::text, 'action_result'::text, 'reconciliation'::text, 'policy_changed'::text, 'policy_change_rejected'::text, 'emergency_stop_activated'::text, 'emergency_stop_released'::text, 'approval_requested'::text, 'approval_approved'::text, 'approval_rejected'::text, 'approval_revoked'::text, 'approval_consumed'::text, 'approval_expired'::text, 'approval_requeued'::text, 'approval_presented'::text, 'reconciliation_requested'::text, 'reconciliation_manual'::text, 'model_catalog_changed'::text, 'model_assignment_changed'::text, 'model_override_created'::text, 'model_override_revoked'::text, 'model_budget_changed'::text, 'agent_report_schedule_changed'::text, 'model_comparison_created'::text, 'model_comparison_revealed'::text, 'model_comparison_cancelled'::text, 'internal_cost_changed'::text, 'agent_report_verdict'::text, 'manual_baseline_changed'::text, 'gate_decision_recorded'::text, 'backup_settings_changed'::text, 'retention_settings_changed'::text, 'delegation_evaluated'::text, 'agent_task_taken_over'::text, 'commercial_chain_started'::text, 'commercial_chain_cancelled'::text, 'agent_action_proposed'::text, 'agent_budget_changed'::text])`),
	check("audit_events_manual_baseline_ck", sql`(kind <> 'manual_baseline_changed'::text) OR ((actor_kind = 'owner'::text) AND (btrim(COALESCE(reason, ''::text)) <> ''::text))`),
	check("audit_events_model_budget_ck", sql`(kind <> 'model_budget_changed'::text) OR ((actor_kind = 'owner'::text) AND (btrim(COALESCE(reason, ''::text)) <> ''::text))`),
	check("audit_events_model_comparison_ck", sql`(kind <> ALL (ARRAY['model_comparison_created'::text, 'model_comparison_revealed'::text, 'model_comparison_cancelled'::text])) OR (actor_kind = 'owner'::text)`),
	check("audit_events_model_override_reason_ck", sql`(kind <> 'model_override_created'::text) OR (btrim(COALESCE(reason, ''::text)) <> ''::text)`),
	check("audit_events_model_owner_ck", sql`(kind <> ALL (ARRAY['model_catalog_changed'::text, 'model_assignment_changed'::text, 'model_override_created'::text, 'model_override_revoked'::text])) OR (actor_kind = 'owner'::text)`),
	check("audit_events_outcome_ck", sql`(outcome IS NULL) OR (outcome = ANY (ARRAY['ALLOW'::text, 'REQUIRE_APPROVAL'::text, 'DENY'::text]))`),
	check("audit_events_owner_ck", sql`(actor_kind <> 'owner'::text) OR (actor_user_id IS NOT NULL)`),
	check("audit_events_payload_hash_ck", sql`(payload_hash IS NULL) OR (payload_hash ~ '^[0-9a-f]{64}$'::text)`),
	check("audit_events_policy_version_ck", sql`(policy_version IS NULL) OR (policy_version >= 0)`),
	check("audit_events_reconciliation_ledger_ck", sql`(kind <> ALL (ARRAY['reconciliation'::text, 'reconciliation_requested'::text, 'reconciliation_manual'::text])) OR (ledger_id IS NOT NULL)`),
	check("audit_events_reconciliation_manual_ck", sql`(kind <> 'reconciliation_manual'::text) OR (btrim(COALESCE(reason, ''::text)) <> ''::text)`),
	check("audit_events_reconciliation_owner_ck", sql`(kind <> ALL (ARRAY['reconciliation_requested'::text, 'reconciliation_manual'::text])) OR (actor_kind = 'owner'::text)`),
	check("audit_events_reconciliation_system_ck", sql`(kind <> 'reconciliation'::text) OR (actor_kind = 'system'::text)`),
	check("audit_events_retention_settings_ck", sql`(kind <> 'retention_settings_changed'::text) OR ((actor_kind = 'owner'::text) AND (actor_user_id IS NOT NULL))`),
	check("audit_events_risk_level_ck", sql`(risk_level IS NULL) OR (risk_level = ANY (ARRAY['L0'::text, 'L1'::text, 'L2'::text, 'L3'::text]))`),
	check("audit_events_stop_ck", sql`(kind <> ALL (ARRAY['emergency_stop_activated'::text, 'emergency_stop_released'::text])) OR ((actor_kind = 'owner'::text) AND (btrim(COALESCE(reason, ''::text)) <> ''::text))`),
	check("audit_events_task_takeover_ck", sql`(kind <> 'agent_task_taken_over'::text) OR ((actor_kind = 'owner'::text) AND (actor_user_id IS NOT NULL))`),
]);

export const internalTransfers = pgTable("internal_transfers", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	outgoingTransactionId: uuid("outgoing_transaction_id").notNull(),
	outgoingAccountId: uuid("outgoing_account_id").notNull(),
	incomingTransactionId: uuid("incoming_transaction_id").notNull(),
	incomingAccountId: uuid("incoming_account_id").notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	status: text().notNull(),
	discardReason: text("discard_reason"),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	cancelledBy: uuid("cancelled_by"),
	cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: 'string' }),
	cancelReason: text("cancel_reason"),
}, (table) => [
	index("internal_transfers_created_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops"), table.id.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("internal_transfers_discarded_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.outgoingTransactionId.asc().nullsLast().op("uuid_ops"), table.incomingTransactionId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'discarded'::text)`),
	uniqueIndex("internal_transfers_incoming_confirmed_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.incomingTransactionId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'confirmed'::text)`),
	uniqueIndex("internal_transfers_outgoing_confirmed_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.outgoingTransactionId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'confirmed'::text)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "internal_transfers_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.outgoingTransactionId, table.outgoingAccountId],
			foreignColumns: [bankTransactions.organizationId, bankTransactions.id, bankTransactions.accountId],
			name: "internal_transfers_outgoing_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.incomingTransactionId, table.incomingAccountId],
			foreignColumns: [bankTransactions.organizationId, bankTransactions.id, bankTransactions.accountId],
			name: "internal_transfers_incoming_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "internal_transfers_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.cancelledBy],
			foreignColumns: [users.organizationId, users.id],
			name: "internal_transfers_cancelled_by_fkey"
		}),
	unique("internal_transfers_organization_id_id_uq").on(table.id, table.organizationId),
	check("internal_transfers_accounts_ck", sql`outgoing_account_id <> incoming_account_id`),
	check("internal_transfers_amount_ck", sql`amount > (0)::numeric`),
	check("internal_transfers_currency_ck", sql`currency = 'EUR'::bpchar`),
	check("internal_transfers_status_ck", sql`CHECK (COALESCE((((status = ANY (ARRAY['confirmed'::text, 'discarded'::text])) AND (cancelled_by IS NULL) AND (cancelled_at IS NULL) AND (cancel_reason IS NULL)) OR ((status = 'cancelled'::text) AND (cancelled_by IS NOT NULL) AND (cancelled_at IS NOT NULL) AND (cancel_reason IS NOT NULL))), false`),
	check("internal_transfers_discard_reason_ck", sql`(discard_reason IS NULL) OR ((status = 'discarded'::text) AND (btrim(discard_reason) <> ''::text) AND (char_length(discard_reason) <= 500))`),
	check("internal_transfers_cancel_reason_ck", sql`(cancel_reason IS NULL) OR ((btrim(cancel_reason) <> ''::text) AND (char_length(cancel_reason) <= 500))`),
]);

export const paymentMatches = pgTable("payment_matches", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	status: text().default('confirmed').notNull(),
	note: text(),
	confirmedBy: uuid("confirmed_by").notNull(),
	confirmedAt: timestamp("confirmed_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	cancelledBy: uuid("cancelled_by"),
	cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: 'string' }),
	cancelReason: text("cancel_reason"),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	insertedXact: bigint("inserted_xact", { mode: "number" }).default(0).notNull(),
}, (table) => [
	index("payment_matches_confirmed_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.confirmedAt.desc().nullsFirst().op("timestamptz_ops"), table.id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "payment_matches_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.confirmedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "payment_matches_confirmed_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.cancelledBy],
			foreignColumns: [users.organizationId, users.id],
			name: "payment_matches_cancelled_by_fkey"
		}),
	unique("payment_matches_organization_id_id_uq").on(table.id, table.organizationId),
	check("payment_matches_status_ck", sql`CHECK (COALESCE((((status = 'confirmed'::text) AND (cancelled_by IS NULL) AND (cancelled_at IS NULL) AND (cancel_reason IS NULL)) OR ((status = 'cancelled'::text) AND (cancelled_by IS NOT NULL) AND (cancelled_at IS NOT NULL) AND (cancel_reason IS NOT NULL))), false`),
	check("payment_matches_note_ck", sql`(note IS NULL) OR ((btrim(note) <> ''::text) AND (char_length(note) <= 500))`),
	check("payment_matches_cancel_reason_ck", sql`(cancel_reason IS NULL) OR ((btrim(cancel_reason) <> ''::text) AND (char_length(cancel_reason) <= 500))`),
]);

export const paymentMatchAllocations = pgTable("payment_match_allocations", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	matchId: uuid("match_id").notNull(),
	bankTransactionId: uuid("bank_transaction_id").notNull(),
	invoicePaymentId: uuid("invoice_payment_id").notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("payment_match_allocations_payment_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.invoicePaymentId.asc().nullsLast().op("uuid_ops")),
	index("payment_match_allocations_transaction_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.bankTransactionId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "payment_match_allocations_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.matchId],
			foreignColumns: [paymentMatches.organizationId, paymentMatches.id],
			name: "payment_match_allocations_match_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.bankTransactionId],
			foreignColumns: [bankTransactions.organizationId, bankTransactions.id],
			name: "payment_match_allocations_transaction_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.invoicePaymentId],
			foreignColumns: [invoicePayments.organizationId, invoicePayments.id],
			name: "payment_match_allocations_payment_fkey"
		}),
	unique("payment_match_allocations_organization_id_id_uq").on(table.id, table.organizationId),
	unique("payment_match_allocations_pair_uq").on(table.organizationId, table.matchId, table.bankTransactionId, table.invoicePaymentId),
	check("payment_match_allocations_amount_ck", sql`amount > (0)::numeric`),
	check("payment_match_allocations_currency_ck", sql`currency ~ '^[A-Z]{3}$'::text`),
]);

export const paymentMatchDiscards = pgTable("payment_match_discards", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	bankTransactionId: uuid("bank_transaction_id").notNull(),
	invoicePaymentIds: uuid("invoice_payment_ids").array().notNull(),
	reason: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("payment_match_discards_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.bankTransactionId.asc().nullsLast().op("array_ops"), table.invoicePaymentIds.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "payment_match_discards_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.bankTransactionId],
			foreignColumns: [bankTransactions.organizationId, bankTransactions.id],
			name: "payment_match_discards_transaction_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "payment_match_discards_created_by_fkey"
		}),
	unique("payment_match_discards_organization_id_id_uq").on(table.id, table.organizationId),
	check("payment_match_discards_ids_ck", sql`((cardinality(invoice_payment_ids) >= 1) AND (cardinality(invoice_payment_ids) <= 5)) AND (array_position(invoice_payment_ids, NULL::uuid) IS NULL)`),
	check("payment_match_discards_reason_ck", sql`(btrim(reason) <> ''::text) AND (char_length(reason) <= 500)`),
]);

export const bankTransactions = pgTable("bank_transactions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	accountId: uuid("account_id").notNull(),
	importId: uuid("import_id").notNull(),
	bookingDate: date("booking_date").notNull(),
	valueDate: date("value_date"),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	direction: text().notNull(),
	reversal: boolean().default(false).notNull(),
	batchCount: integer("batch_count").default(1).notNull(),
	counterpartyName: text("counterparty_name"),
	counterpartyIban: text("counterparty_iban"),
	remittance: text(),
	creditorReference: text("creditor_reference"),
	accountServicerRef: text("account_servicer_ref"),
	endToEndId: text("end_to_end_id"),
	transactionId: text("transaction_id"),
	bankTransactionCode: text("bank_transaction_code"),
	dedupKey: text("dedup_key").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	entryKind: text("entry_kind").default('transaction').notNull(),
	parentTransactionId: uuid("parent_transaction_id"),
	originalAmount: numeric("original_amount", { precision: 14, scale:  2 }),
	originalCurrency: char("original_currency", { length: 3 }),
	providerTransactionId: text("provider_transaction_id"),
	providerReferenceId: text("provider_reference_id"),
	providerType: text("provider_type"),
	details: text(),
	detailsImportId: uuid("details_import_id"),
}, (table) => [
	index("bank_transactions_account_booking_idx").using("btree", table.organizationId.asc().nullsLast().op("date_ops"), table.accountId.asc().nullsLast().op("uuid_ops"), table.bookingDate.desc().nullsFirst().op("uuid_ops"), table.id.asc().nullsLast().op("date_ops")),
	index("bank_transactions_details_import_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.detailsImportId.asc().nullsLast().op("uuid_ops")).where(sql`(details_import_id IS NOT NULL)`),
	index("bank_transactions_import_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.importId.asc().nullsLast().op("uuid_ops")),
	index("bank_transactions_parent_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.parentTransactionId.asc().nullsLast().op("uuid_ops")).where(sql`(parent_transaction_id IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "bank_transactions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.accountId],
			foreignColumns: [bankAccounts.organizationId, bankAccounts.id],
			name: "bank_transactions_account_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.accountId, table.importId],
			foreignColumns: [bankStatementImports.organizationId, bankStatementImports.accountId, bankStatementImports.id],
			name: "bank_transactions_import_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.accountId, table.parentTransactionId],
			foreignColumns: [table.organizationId, table.accountId, table.id],
			name: "bank_transactions_parent_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.accountId, table.detailsImportId],
			foreignColumns: [bankStatementImports.organizationId, bankStatementImports.accountId, bankStatementImports.id],
			name: "bank_transactions_details_import_fkey"
		}),
	unique("bank_transactions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("bank_transactions_account_uq").on(table.id, table.organizationId, table.accountId),
	unique("bank_transactions_dedup_uq").on(table.organizationId, table.accountId, table.dedupKey),
	check("bank_transactions_amount_ck", sql`amount <> (0)::numeric`),
	check("bank_transactions_direction_ck", sql`(direction = ANY (ARRAY['incoming'::text, 'outgoing'::text])) AND ((direction = 'incoming'::text) = (amount > (0)::numeric))`),
	check("bank_transactions_currency_ck", sql`currency = 'EUR'::bpchar`),
	check("bank_transactions_batch_ck", sql`batch_count >= 0`),
	check("bank_transactions_counterparty_iban_ck", sql`(counterparty_iban IS NULL) OR (counterparty_iban ~ '^[A-Z]{2}[0-9]{2}[0-9A-Z]{11,30}$'::text)`),
	check("bank_transactions_texts_ck", sql`((counterparty_name IS NULL) OR ((btrim(counterparty_name) <> ''::text) AND (char_length(counterparty_name) <= 200))) AND ((remittance IS NULL) OR ((btrim(remittance) <> ''::text) AND (char_length(remittance) <= 2000))) AND ((creditor_reference IS NULL) OR ((btrim(creditor_reference) <> ''::text) AND (char_length(creditor_reference) <= 140))) AND ((account_servicer_ref IS NULL) OR ((btrim(account_servicer_ref) <> ''::text) AND (char_length(account_servicer_ref) <= 140))) AND ((end_to_end_id IS NULL) OR ((btrim(end_to_end_id) <> ''::text) AND (char_length(end_to_end_id) <= 140))) AND ((transaction_id IS NULL) OR ((btrim(transaction_id) <> ''::text) AND (char_length(transaction_id) <= 140))) AND ((bank_transaction_code IS NULL) OR ((btrim(bank_transaction_code) <> ''::text) AND (char_length(bank_transaction_code) <= 70)))`),
	check("bank_transactions_entry_kind_ck", sql`CHECK (COALESCE((((entry_kind = 'transaction'::text) AND (parent_transaction_id IS NULL)) OR ((entry_kind = 'fee'::text) AND (parent_transaction_id IS NOT NULL) AND (parent_transaction_id <> id))), false`),
	check("bank_transactions_original_ck", sql`CHECK (COALESCE((((original_amount IS NULL) AND (original_currency IS NULL)) OR ((original_amount IS NOT NULL) AND (original_amount <> (0)::numeric) AND (original_currency ~ '^[A-Z]{3}$'::text) AND (original_currency <> 'EUR'::bpchar))), false`),
	check("bank_transactions_provider_ck", sql`((provider_transaction_id IS NULL) OR (provider_transaction_id ~ '^[^[:space:]:]{1,120}$'::text)) AND ((provider_reference_id IS NULL) OR (provider_reference_id ~ '^[^[:space:]:]{1,120}$'::text)) AND ((provider_type IS NULL) OR ((btrim(provider_type) <> ''::text) AND (char_length(provider_type) <= 120)))`),
	check("bank_transactions_dedup_key_ck", sql`dedup_key ~ '^(svcr:[^[:space:]].{0,139}|hash:[0-9a-f]{64}|txid:[^[:space:]:]{1,120}(:fee)?)$'::text`),
	check("bank_transactions_details_ck", sql`(details IS NULL) OR ((btrim(details) <> ''::text) AND (char_length(details) <= 2000))`),
	check("bank_transactions_details_import_ck", sql`(details_import_id IS NULL) OR ((details IS NOT NULL) AND (details_import_id <> import_id))`),
]);

export const bankStatementImports = pgTable("bank_statement_imports", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	accountId: uuid("account_id").notNull(),
	fileName: text("file_name").notNull(),
	fileSha256: text("file_sha256").notNull(),
	statementIndex: smallint("statement_index").notNull(),
	statementCount: smallint("statement_count").notNull(),
	camtVersion: text("camt_version"),
	messageId: text("message_id"),
	statementRef: text("statement_ref"),
	periodFrom: date("period_from").notNull(),
	periodTo: date("period_to").notNull(),
	openingBalance: numeric("opening_balance", { precision: 14, scale:  2 }),
	closingBalance: numeric("closing_balance", { precision: 14, scale:  2 }),
	currency: char({ length: 3 }).default('EUR').notNull(),
	entriesRead: integer("entries_read").notNull(),
	entriesNew: integer("entries_new").notNull(),
	entriesExisting: integer("entries_existing").notNull(),
	pendingSkipped: integer("pending_skipped").notNull(),
	uploadedBy: uuid("uploaded_by").notNull(),
	uploadedAt: timestamp("uploaded_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	insertedXact: bigint("inserted_xact", { mode: "number" }).default(0).notNull(),
	format: text().default('camt053').notNull(),
	profileId: uuid("profile_id"),
	declaredBalances: text("declared_balances"),
	skippedRows: jsonb("skipped_rows").default({}).notNull(),
	skippedStatuses: jsonb("skipped_statuses").default({}).notNull(),
	entriesEnriched: integer("entries_enriched").default(0).notNull(),
}, (table) => [
	index("bank_statement_imports_account_idx").using("btree", table.organizationId.asc().nullsLast().op("date_ops"), table.accountId.asc().nullsLast().op("date_ops"), table.periodTo.desc().nullsFirst().op("timestamptz_ops"), table.uploadedAt.desc().nullsFirst().op("timestamptz_ops")),
	uniqueIndex("bank_statement_imports_file_profile_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.fileSha256.asc().nullsLast().op("uuid_ops"), table.statementIndex.asc().nullsLast().op("int2_ops"), table.profileId.asc().nullsLast().op("text_ops")).where(sql`(profile_id IS NOT NULL)`),
	uniqueIndex("bank_statement_imports_file_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.fileSha256.asc().nullsLast().op("int2_ops"), table.statementIndex.asc().nullsLast().op("text_ops")).where(sql`(profile_id IS NULL)`),
	index("bank_statement_imports_profile_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.profileId.asc().nullsLast().op("uuid_ops")).where(sql`(profile_id IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId, table.accountId, table.format, table.profileId],
			foreignColumns: [bankImportProfiles.organizationId, bankImportProfiles.accountId, bankImportProfiles.format, bankImportProfiles.id],
			name: "bank_statement_imports_profile_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "bank_statement_imports_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.accountId],
			foreignColumns: [bankAccounts.organizationId, bankAccounts.id],
			name: "bank_statement_imports_account_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.uploadedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "bank_statement_imports_uploaded_by_fkey"
		}),
	unique("bank_statement_imports_organization_id_id_uq").on(table.id, table.organizationId),
	unique("bank_statement_imports_account_uq").on(table.id, table.organizationId, table.accountId),
	check("bank_statement_imports_sha_ck", sql`file_sha256 ~ '^[0-9a-f]{64}$'::text`),
	check("bank_statement_imports_file_name_ck", sql`(btrim(file_name) <> ''::text) AND (char_length(file_name) <= 255) AND (file_name !~ '[/\\[:cntrl:]]'::text)`),
	check("bank_statement_imports_index_ck", sql`((statement_count >= 1) AND (statement_count <= 1000)) AND (statement_index >= 0) AND (statement_index < statement_count)`),
	check("bank_statement_imports_refs_ck", sql`((message_id IS NULL) OR ((btrim(message_id) <> ''::text) AND (char_length(message_id) <= 140))) AND ((statement_ref IS NULL) OR ((btrim(statement_ref) <> ''::text) AND (char_length(statement_ref) <= 140)))`),
	check("bank_statement_imports_period_ck", sql`period_from <= period_to`),
	check("bank_statement_imports_currency_ck", sql`currency = 'EUR'::bpchar`),
	check("bank_statement_imports_counts_ck", sql`(entries_read >= 0) AND (entries_new >= 0) AND (entries_existing >= 0) AND (pending_skipped >= 0) AND ((entries_new + entries_existing) = entries_read)`),
	check("bank_statement_imports_skipped_ck", sql`CHECK (COALESCE((bank_counts_valid(skipped_rows, '^[A-Z][A-Z_]{0,59}$'::text) AND bank_counts_valid(skipped_statuses, '^[^[:cntrl:]]*[^[:space:][:cntrl:]][^[:cntrl:]]*$'::text) AND ((format <> 'camt053'::text) OR ((skipped_rows = '{}'::jsonb) AND (skipped_statuses = '{}'::jsonb)))), false`),
	check("bank_statement_imports_format_ck", sql`CHECK (COALESCE((((format = 'camt053'::text) AND (camt_version = ANY (ARRAY['001.02'::text, '001.03'::text, '001.04'::text, '001.05'::text, '001.06'::text, '001.07'::text, '001.08'::text])) AND (profile_id IS NULL) AND (declared_balances IS NULL) AND (opening_balance IS NOT NULL) AND (closing_balance IS NOT NULL)) OR ((format = ANY (ARRAY['csv'::text, 'xlsx'::text])) AND (camt_version IS NULL) AND (profile_id IS NOT NULL) AND (statement_index = 0) AND (statement_count = 1) AND (message_id IS NULL) AND (statement_ref IS NULL) AND (pending_skipped = 0) AND (((opening_balance IS NULL) AND (closing_balance IS NULL) AND (declared_balances IS NULL)) OR ((opening_balance IS NOT NULL) AND (closing_balance IS NOT NULL) AND (declared_balances = ANY (ARRAY['opening'::text, 'closing'::text, 'both'::text, 'file'::text])))))), false`),
	check("bank_statement_imports_enriched_ck", sql`(entries_enriched >= 0) AND (entries_enriched <= entries_existing)`),
]);

export const bankImportProfiles = pgTable("bank_import_profiles", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	accountId: uuid("account_id").notNull(),
	format: text().notNull(),
	version: integer().notNull(),
	config: jsonb().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "bank_import_profiles_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.accountId],
			foreignColumns: [bankAccounts.organizationId, bankAccounts.id],
			name: "bank_import_profiles_account_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "bank_import_profiles_created_by_fkey"
		}),
	unique("bank_import_profiles_organization_id_id_uq").on(table.id, table.organizationId),
	unique("bank_import_profiles_account_format_uq").on(table.id, table.organizationId, table.accountId, table.format),
	unique("bank_import_profiles_version_uq").on(table.organizationId, table.accountId, table.format, table.version),
	check("bank_import_profiles_version_ck", sql`version >= 1`),
	check("bank_import_profiles_config_ck", sql`CHECK (COALESCE(((jsonb_typeof(config) = 'object'::text) AND (octet_length((config)::text) <= 16384) AND ((config ->> 'format'::text) = format) AND (jsonb_typeof((config -> 'columns'::text)) = 'object'::text) AND (jsonb_typeof(((config -> 'columns'::text) -> 'bookingDate'::text)) = 'object'::text) AND (jsonb_typeof(((config -> 'columns'::text) -> 'amount'::text)) = 'object'::text) AND ((((config -> 'columns'::text) -> 'amount'::text) ->> 'mode'::text) = ANY (ARRAY['single'::text, 'debit_credit'::text])) AND (jsonb_typeof((config -> 'headerRow'::text)) = ANY (ARRAY['null'::text, 'number'::text])) AND (jsonb_typeof((config -> 'skipTop'::text)) = 'number'::text) AND (jsonb_typeof((config -> 'skipBottom'::text)) = 'number'::text) AND ((config ->> 'dateFormat'::text) = ANY (ARRAY['dd/mm/yyyy'::text, 'dd-mm-yyyy'::text, 'dd.mm.yyyy'::text, 'yyyy-mm-dd'::text, 'dd/mm/yy'::text, 'excel_serial'::text])) AND ((config ->> 'decimalSeparator'::text) = ANY (ARRAY[','::text, '.'::text])) AND ((config ->> 'thousandsSeparator'::text) = ANY (ARRAY['none'::text, '.'::text, ','::text, ' '::text, ''''::text])) AND ((format <> 'csv'::text) OR (((config ->> 'delimiter'::text) = ANY (ARRAY[';'::text, ','::text, '	'::text, '|'::text])) AND ((config ->> 'encoding'::text) = ANY (ARRAY['utf-8'::text, 'windows-1252'::text, 'iso-8859-1'::text])))) AND ((format <> 'xlsx'::text) OR ((jsonb_typeof((config -> 'sheet'::text)) = 'object'::text) AND (((config -> 'sheet'::text) ->> 'kind'::text) = ANY (ARRAY['index'::text, 'name'::text]))))), false`),
	check("bank_import_profiles_format_ck", sql`format = ANY (ARRAY['csv'::text, 'xlsx'::text])`),
	check("bank_import_profiles_details_ck", sql`CHECK (COALESCE(((NOT ((config -> 'columns'::text) ? 'details'::text)) OR (jsonb_typeof(((config -> 'columns'::text) -> 'details'::text)) = ANY (ARRAY['object'::text, 'null'::text]))), false`),
]);

export const ficPaymentAccounts = pgTable("fic_payment_accounts", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	ficAccountId: text("fic_account_id").notNull(),
	name: text().notNull(),
	type: text(),
	iban: text(),
	seenAt: timestamp("seen_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	missingSince: timestamp("missing_since", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "fic_payment_accounts_organization_id_fkey"
		}),
	unique("fic_payment_accounts_organization_id_id_uq").on(table.id, table.organizationId),
	unique("fic_payment_accounts_remote_uq").on(table.organizationId, table.ficAccountId),
	check("fic_payment_accounts_remote_ck", sql`fic_account_id ~ '^[0-9]{1,19}$'::text`),
	check("fic_payment_accounts_name_ck", sql`(btrim(name) <> ''::text) AND (char_length(name) <= 200)`),
	check("fic_payment_accounts_type_ck", sql`(type IS NULL) OR (type ~ '^[a-z_]{1,30}$'::text)`),
	check("fic_payment_accounts_iban_ck", sql`(iban IS NULL) OR (iban ~ '^[A-Z]{2}[0-9]{2}[0-9A-Z]{11,30}$'::text)`),
]);

export const bankAccounts = pgTable("bank_accounts", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	name: text().notNull(),
	iban: text(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	active: boolean().default(true).notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	kind: text().default('bank').notNull(),
	providerAccountRef: text("provider_account_ref"),
	ficPaymentAccountId: uuid("fic_payment_account_id"),
}, (table) => [
	uniqueIndex("bank_accounts_paypal_name_uq").using("btree", sql`organization_id`, sql`lower(btrim(name))`).where(sql`(kind = 'paypal'::text)`),
	uniqueIndex("bank_accounts_paypal_ref_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.providerAccountRef.asc().nullsLast().op("uuid_ops")).where(sql`((kind = 'paypal'::text) AND (provider_account_ref IS NOT NULL))`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "bank_accounts_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "bank_accounts_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.ficPaymentAccountId],
			foreignColumns: [ficPaymentAccounts.organizationId, ficPaymentAccounts.id],
			name: "bank_accounts_fic_payment_account_fkey"
		}),
	unique("bank_accounts_organization_id_id_uq").on(table.id, table.organizationId),
	unique("bank_accounts_iban_uq").on(table.organizationId, table.iban),
	check("bank_accounts_name_ck", sql`(btrim(name) <> ''::text) AND (char_length(name) <= 120)`),
	check("bank_accounts_iban_ck", sql`iban ~ '^[A-Z]{2}[0-9]{2}[0-9A-Z]{11,30}$'::text`),
	check("bank_accounts_currency_ck", sql`currency = 'EUR'::bpchar`),
	check("bank_accounts_kind_ck", sql`CHECK (COALESCE((((kind = 'bank'::text) AND (iban IS NOT NULL) AND (provider_account_ref IS NULL)) OR ((kind = 'paypal'::text) AND (iban IS NULL))), false`),
	check("bank_accounts_provider_ref_ck", sql`(provider_account_ref IS NULL) OR (provider_account_ref ~ '^[A-Z0-9]{5,32}$'::text)`),
]);

export const invoicePaymentUpdates = pgTable("invoice_payment_updates", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	invoiceId: uuid("invoice_id").notNull(),
	invoicePaymentId: uuid("invoice_payment_id").notNull(),
	direction: text().notNull(),
	operationType: text("operation_type").notNull(),
	action: text().notNull(),
	paidOn: date("paid_on"),
	ficPaymentAccountId: uuid("fic_payment_account_id"),
	ficAccountRef: text("fic_account_ref"),
	origin: text().notNull(),
	paymentMatchId: uuid("payment_match_id"),
	note: text(),
	ficDocumentId: text("fic_document_id").notNull(),
	ficPaymentId: text("fic_payment_id").notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).notNull(),
	dueDate: date("due_date"),
	logicalActionId: text("logical_action_id").notNull(),
	approvalId: uuid("approval_id").notNull(),
	payloadHash: text("payload_hash").notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("invoice_payment_updates_invoice_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.invoiceId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	index("invoice_payment_updates_payment_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.invoicePaymentId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.organizationId, table.invoiceId],
			foreignColumns: [invoices.organizationId, invoices.id],
			name: "invoice_payment_updates_invoice_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.invoiceId, table.invoicePaymentId],
			foreignColumns: [invoicePayments.organizationId, invoicePayments.invoiceId, invoicePayments.id],
			name: "invoice_payment_updates_payment_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.ficPaymentAccountId],
			foreignColumns: [ficPaymentAccounts.organizationId, ficPaymentAccounts.id],
			name: "invoice_payment_updates_account_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.paymentMatchId],
			foreignColumns: [paymentMatches.organizationId, paymentMatches.id],
			name: "invoice_payment_updates_match_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "invoice_payment_updates_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.approvalId],
			foreignColumns: [approvals.organizationId, approvals.id],
			name: "invoice_payment_updates_approval_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "invoice_payment_updates_organization_id_fkey"
		}),
	unique("invoice_payment_updates_organization_id_id_uq").on(table.id, table.organizationId),
	unique("invoice_payment_updates_logical_action_uq").on(table.organizationId, table.logicalActionId),
	unique("invoice_payment_updates_approval_uq").on(table.approvalId),
	check("invoice_payment_updates_action_ck", sql`CHECK (COALESCE((((action = 'paid'::text) AND (paid_on IS NOT NULL) AND (fic_payment_account_id IS NOT NULL) AND (fic_account_ref IS NOT NULL)) OR ((action = 'reversed'::text) AND (paid_on IS NULL) AND (fic_payment_account_id IS NULL) AND (fic_account_ref IS NULL))), false`),
	check("invoice_payment_updates_direction_ck", sql`CHECK (COALESCE((((direction = 'issued'::text) AND (operation_type = 'fic.issued_invoice.payment.update'::text)) OR ((direction = 'received'::text) AND (operation_type = 'fic.received_invoice.payment.update'::text))), false`),
	check("invoice_payment_updates_origin_ck", sql`CHECK (COALESCE((((origin = 'manual'::text) AND (payment_match_id IS NULL)) OR ((origin = 'match'::text) AND (payment_match_id IS NOT NULL) AND (action = 'paid'::text))), false`),
	check("invoice_payment_updates_note_ck", sql`(note IS NULL) OR ((btrim(note) <> ''::text) AND (char_length(note) <= 500))`),
	check("invoice_payment_updates_remote_ck", sql`(fic_document_id ~ '^[0-9]{1,19}$'::text) AND (fic_payment_id ~ '^[0-9]{1,19}$'::text) AND ((fic_account_ref IS NULL) OR (fic_account_ref ~ '^[0-9]{1,19}$'::text))`),
	check("invoice_payment_updates_amount_ck", sql`amount > (0)::numeric`),
	check("invoice_payment_updates_currency_ck", sql`currency ~ '^[A-Z]{3}$'::text`),
	check("invoice_payment_updates_logical_action_ck", sql`logical_action_id = ('fic:payment:'::text || (id)::text)`),
	check("invoice_payment_updates_payload_hash_ck", sql`payload_hash ~ '^[0-9a-f]{64}$'::text`),
]);

export const ficExpenseCategories = pgTable("fic_expense_categories", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	name: text().notNull(),
	firstSeenAt: timestamp("first_seen_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	missingSince: timestamp("missing_since", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "fic_expense_categories_organization_id_fkey"
		}),
	unique("fic_expense_categories_organization_id_id_uq").on(table.id, table.organizationId),
	unique("fic_expense_categories_name_uq").on(table.organizationId, table.name),
	check("fic_expense_categories_name_ck", sql`(btrim(name) <> ''::text) AND (char_length(name) <= 200)`),
	check("fic_expense_categories_seen_ck", sql`last_seen_at >= first_seen_at`),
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
	missingSince: timestamp("missing_since", { withTimezone: true, mode: 'string' }),
	category: text(),
}, (table) => [
	index("invoices_category_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.category.asc().nullsLast().op("text_ops")).where(sql`(category IS NOT NULL)`),
	index("invoices_due_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.direction.asc().nullsLast().op("date_ops"), table.dueDate.asc().nullsLast().op("date_ops")),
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
	unique("invoices_organization_id_direction_fic_document_id_uq").on(table.organizationId, table.direction, table.ficDocumentId),
	check("invoices_direction_check", sql`direction = ANY (ARRAY['issued'::text, 'received'::text])`),
	check("invoices_document_type_check", sql`document_type = ANY (ARRAY['invoice'::text, 'credit_note'::text])`),
	check("invoices_check", sql`((direction = 'issued'::text) AND (client_id IS NOT NULL) AND (supplier_id IS NULL)) OR ((direction = 'received'::text) AND (supplier_id IS NOT NULL) AND (client_id IS NULL))`),
	check("invoices_category_ck", sql`(category IS NULL) OR ((direction = 'received'::text) AND (btrim(category) <> ''::text) AND (char_length(category) <= 200))`),
]);

export const bankTransactionClassifications = pgTable("bank_transaction_classifications", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	bankTransactionId: uuid("bank_transaction_id").notNull(),
	version: integer().notNull(),
	kind: text().notNull(),
	categoryId: uuid("category_id"),
	note: text(),
	reason: text(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("bank_transaction_classifications_category_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.categoryId.asc().nullsLast().op("uuid_ops")).where(sql`(category_id IS NOT NULL)`),
	index("bank_transaction_classifications_latest_idx").using("btree", table.organizationId.asc().nullsLast().op("int4_ops"), table.bankTransactionId.asc().nullsLast().op("int4_ops"), table.version.desc().nullsFirst().op("int4_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "bank_transaction_classifications_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.bankTransactionId],
			foreignColumns: [bankTransactions.organizationId, bankTransactions.id],
			name: "bank_transaction_classifications_transaction_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.categoryId],
			foreignColumns: [ficExpenseCategories.organizationId, ficExpenseCategories.id],
			name: "bank_transaction_classifications_category_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "bank_transaction_classifications_created_by_fkey"
		}),
	unique("bank_transaction_classifications_organization_id_id_uq").on(table.id, table.organizationId),
	unique("bank_transaction_classifications_version_uq").on(table.organizationId, table.bankTransactionId, table.version),
	check("bank_transaction_classifications_version_ck", sql`version >= 1`),
	check("bank_transaction_classifications_kind_ck", sql`CHECK (COALESCE((((kind = 'expense'::text) AND (category_id IS NOT NULL) AND (reason IS NULL)) OR ((kind = 'not_expense'::text) AND (category_id IS NULL) AND (note IS NULL) AND (reason IS NOT NULL)) OR ((kind = 'cancelled'::text) AND (category_id IS NULL) AND (note IS NULL) AND (reason IS NOT NULL))), false`),
	check("bank_transaction_classifications_note_ck", sql`(note IS NULL) OR ((btrim(note) <> ''::text) AND (char_length(note) <= 500))`),
	check("bank_transaction_classifications_reason_ck", sql`(reason IS NULL) OR ((btrim(reason) <> ''::text) AND (char_length(reason) <= 500))`),
]);

export const manualExpenses = pgTable("manual_expenses", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	spentOn: date("spent_on").notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	currency: char({ length: 3 }).default('EUR').notNull(),
	counterparty: text().notNull(),
	categoryId: uuid("category_id").notNull(),
	description: text().notNull(),
	receiptNumber: text("receipt_number"),
	receiptDate: date("receipt_date"),
	receiptIssuer: text("receipt_issuer"),
	bankTransactionId: uuid("bank_transaction_id"),
	status: text().default('active').notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	cancelledBy: uuid("cancelled_by"),
	cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: 'string' }),
	cancelReason: text("cancel_reason"),
}, (table) => [
	index("manual_expenses_spent_idx").using("btree", table.organizationId.asc().nullsLast().op("date_ops"), table.spentOn.desc().nullsFirst().op("date_ops"), table.id.asc().nullsLast().op("date_ops")),
	uniqueIndex("manual_expenses_transaction_active_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.bankTransactionId.asc().nullsLast().op("uuid_ops")).where(sql`((status = 'active'::text) AND (bank_transaction_id IS NOT NULL))`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "manual_expenses_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.categoryId],
			foreignColumns: [ficExpenseCategories.organizationId, ficExpenseCategories.id],
			name: "manual_expenses_category_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.bankTransactionId],
			foreignColumns: [bankTransactions.organizationId, bankTransactions.id],
			name: "manual_expenses_transaction_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "manual_expenses_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.cancelledBy],
			foreignColumns: [users.organizationId, users.id],
			name: "manual_expenses_cancelled_by_fkey"
		}),
	unique("manual_expenses_organization_id_id_uq").on(table.id, table.organizationId),
	check("manual_expenses_amount_ck", sql`amount > (0)::numeric`),
	check("manual_expenses_currency_ck", sql`currency = 'EUR'::bpchar`),
	check("manual_expenses_texts_ck", sql`(btrim(counterparty) <> ''::text) AND (char_length(counterparty) <= 200) AND (btrim(description) <> ''::text) AND (char_length(description) <= 500) AND ((receipt_number IS NULL) OR ((btrim(receipt_number) <> ''::text) AND (char_length(receipt_number) <= 100))) AND ((receipt_issuer IS NULL) OR ((btrim(receipt_issuer) <> ''::text) AND (char_length(receipt_issuer) <= 200)))`),
	check("manual_expenses_receipt_ck", sql`(receipt_number IS NOT NULL) OR (receipt_date IS NOT NULL) OR (receipt_issuer IS NOT NULL)`),
	check("manual_expenses_status_ck", sql`CHECK (COALESCE((((status = 'active'::text) AND (cancelled_by IS NULL) AND (cancelled_at IS NULL) AND (cancel_reason IS NULL)) OR ((status = 'cancelled'::text) AND (cancelled_by IS NOT NULL) AND (cancelled_at IS NOT NULL) AND (cancel_reason IS NOT NULL))), false`),
	check("manual_expenses_cancel_reason_ck", sql`(cancel_reason IS NULL) OR ((btrim(cancel_reason) <> ''::text) AND (char_length(cancel_reason) <= 500))`),
]);

export const expenseCategoryVatRates = pgTable("expense_category_vat_rates", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	categoryId: uuid("category_id").notNull(),
	version: integer().notNull(),
	vatRate: numeric("vat_rate", { precision: 4, scale:  2 }).notNull(),
	reason: text(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("expense_category_vat_rates_latest_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.categoryId.asc().nullsLast().op("int4_ops"), table.version.desc().nullsFirst().op("int4_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "expense_category_vat_rates_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.categoryId],
			foreignColumns: [ficExpenseCategories.organizationId, ficExpenseCategories.id],
			name: "expense_category_vat_rates_category_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "expense_category_vat_rates_created_by_fkey"
		}),
	unique("expense_category_vat_rates_organization_id_id_uq").on(table.id, table.organizationId),
	unique("expense_category_vat_rates_version_uq").on(table.organizationId, table.categoryId, table.version),
	check("expense_category_vat_rates_version_ck", sql`version >= 1`),
	check("expense_category_vat_rates_rate_ck", sql`vat_rate = ANY (ARRAY[(22)::numeric, (10)::numeric, (5)::numeric, (4)::numeric, (0)::numeric])`),
	check("expense_category_vat_rates_reason_ck", sql`(reason IS NULL) OR ((btrim(reason) <> ''::text) AND (char_length(reason) <= 500))`),
]);

export const agentTasks = pgTable("agent_tasks", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	origin: text().notNull(),
	agentKey: text("agent_key").notNull(),
	title: text().notNull(),
	description: text().notNull(),
	deadline: date(),
	maxCostEur: numeric("max_cost_eur", { precision: 12, scale:  2 }),
	initiativeId: uuid("initiative_id"),
	opportunityId: uuid("opportunity_id"),
	leadId: uuid("lead_id"),
	clientId: uuid("client_id"),
	heartbeatEnabled: boolean("heartbeat_enabled").default(false).notNull(),
	status: text().notNull(),
	version: integer().default(1).notNull(),
	createdBy: uuid("created_by"),
	proposedByReportId: uuid("proposed_by_report_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	mayProposeEmail: boolean("may_propose_email").default(false).notNull(),
	parentTaskId: uuid("parent_task_id"),
}, (table) => [
	index("agent_tasks_ceo_created_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.createdAt.asc().nullsLast().op("uuid_ops")).where(sql`(origin = 'ceo'::text)`),
	index("agent_tasks_heartbeat_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops")).where(sql`(heartbeat_enabled AND (status = ANY (ARRAY['open'::text, 'in_progress'::text])))`),
	index("agent_tasks_parent_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.parentTaskId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("uuid_ops")).where(sql`(parent_task_id IS NOT NULL)`),
	index("agent_tasks_proposed_by_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.proposedByReportId.asc().nullsLast().op("uuid_ops")).where(sql`(proposed_by_report_id IS NOT NULL)`),
	index("agent_tasks_status_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_tasks_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentKey],
			foreignColumns: [agents.organizationId, agents.key],
			name: "agent_tasks_agent_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.initiativeId],
			foreignColumns: [initiatives.organizationId, initiatives.id],
			name: "agent_tasks_initiative_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.opportunityId],
			foreignColumns: [opportunities.organizationId, opportunities.id],
			name: "agent_tasks_opportunity_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.leadId],
			foreignColumns: [leads.organizationId, leads.id],
			name: "agent_tasks_lead_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.clientId],
			foreignColumns: [clients.organizationId, clients.id],
			name: "agent_tasks_client_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "agent_tasks_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.parentTaskId],
			foreignColumns: [table.organizationId, table.id],
			name: "agent_tasks_parent_fkey"
		}),
	unique("agent_tasks_organization_id_id_uq").on(table.id, table.organizationId),
	check("agent_tasks_origin_ck", sql`origin = ANY (ARRAY['owner'::text, 'ceo'::text])`),
	check("agent_tasks_agent_key_ck", sql`agent_key = ANY (ARRAY['ceo'::text, 'cfo'::text, 'cmo'::text, 'cto'::text, 'rnd'::text])`),
	check("agent_tasks_created_by_ck", sql`(origin = 'owner'::text) = (created_by IS NOT NULL)`),
	check("agent_tasks_parent_not_self_ck", sql`(parent_task_id IS NULL) OR (parent_task_id <> id)`),
	check("agent_tasks_proposed_by_ck", sql`(origin = 'ceo'::text) = (proposed_by_report_id IS NOT NULL)`),
	check("agent_tasks_title_ck", sql`(btrim(title) <> ''::text) AND (char_length(title) <= 200)`),
	check("agent_tasks_description_ck", sql`(btrim(description) <> ''::text) AND (char_length(description) <= 4000)`),
	check("agent_tasks_max_cost_ck", sql`(max_cost_eur IS NULL) OR (max_cost_eur > (0)::numeric)`),
	check("agent_tasks_link_ck", sql`(((((initiative_id IS NOT NULL))::integer + ((opportunity_id IS NOT NULL))::integer) + ((lead_id IS NOT NULL))::integer) + ((client_id IS NOT NULL))::integer) <= 1`),
	check("agent_tasks_status_ck", sql`status = ANY (ARRAY['proposed'::text, 'open'::text, 'in_progress'::text, 'blocked'::text, 'done'::text, 'rejected'::text, 'cancelled'::text])`),
	check("agent_tasks_version_ck", sql`version >= 1`),
	check("agent_tasks_times_ck", sql`updated_at >= created_at`),
]);

export const agentTaskActionProposals = pgTable("agent_task_action_proposals", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	reportId: uuid("report_id").notNull(),
	agentTaskId: uuid("agent_task_id").notNull(),
	agentKey: text("agent_key").notNull(),
	kind: text().notNull(),
	outcome: text().notNull(),
	reasonCode: text("reason_code"),
	ruleCode: text("rule_code"),
	recipientRef: text("recipient_ref"),
	outboundEmailId: uuid("outbound_email_id"),
	approvalId: uuid("approval_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("agent_task_action_proposals_task_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.agentTaskId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.organizationId, table.approvalId],
			foreignColumns: [approvals.organizationId, approvals.id],
			name: "agent_task_action_proposals_approval_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.outboundEmailId],
			foreignColumns: [outboundEmails.organizationId, outboundEmails.id],
			name: "agent_task_action_proposals_email_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_task_action_proposals_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.reportId],
			foreignColumns: [agentReports.organizationId, agentReports.id],
			name: "agent_task_action_proposals_report_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "agent_task_action_proposals_task_fkey"
		}),
	unique("agent_task_action_proposals_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_task_action_proposals_report_uq").on(table.organizationId, table.reportId),
	unique("agent_task_action_proposals_email_uq").on(table.outboundEmailId),
	check("agent_task_action_proposals_agent_key_ck", sql`agent_key = ANY (ARRAY['ceo'::text, 'cfo'::text, 'cmo'::text, 'cto'::text, 'rnd'::text])`),
	check("agent_task_action_proposals_kind_ck", sql`kind = 'email'::text`),
	check("agent_task_action_proposals_outcome_ck", sql`((outcome = 'created'::text) AND (reason_code IS NULL) AND (outbound_email_id IS NOT NULL) AND (approval_id IS NOT NULL)) OR ((outcome = 'discarded'::text) AND (outbound_email_id IS NULL) AND (approval_id IS NULL) AND (reason_code IS NOT NULL) AND (reason_code = ANY (ARRAY['PERMISSION_OFF'::text, 'NO_RECIPIENTS'::text, 'TASK_NOT_ACTIVE'::text, 'UNKNOWN_RECIPIENT'::text, 'RECIPIENTS_CHANGED'::text, 'CHECKS_FAILED'::text, 'FORM_INVALID'::text, 'PENDING_EXISTS'::text, 'CAPABILITY_DENIED'::text, 'EMERGENCY_STOP'::text, 'GOVERNOR_DENIED'::text, 'CREATE_FAILED'::text])))`),
	check("agent_task_action_proposals_rule_code_ck", sql`((rule_code IS NOT NULL) = ((outcome = 'discarded'::text) AND (reason_code = ANY (ARRAY['CAPABILITY_DENIED'::text, 'EMERGENCY_STOP'::text, 'GOVERNOR_DENIED'::text])))) AND ((rule_code IS NULL) OR (rule_code ~ '^[A-Z][A-Z0-9_]{1,63}$'::text))`),
	check("agent_task_action_proposals_recipient_ref_ck", sql`(recipient_ref IS NULL) OR (recipient_ref ~ '^R[0-9]{1,2}$'::text)`),
]);

export const policyVersions = pgTable("policy_versions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	version: integer().notNull(),
	document: jsonb().notNull(),
	changeKind: text("change_kind").notNull(),
	actorKind: text("actor_kind").notNull(),
	actorUserId: uuid("actor_user_id"),
	actorAgentId: uuid("actor_agent_id"),
	reason: text().notNull(),
	evidence: text(),
	changes: jsonb().default([]).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "policy_versions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.actorUserId],
			foreignColumns: [users.organizationId, users.id],
			name: "policy_versions_actor_user_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.actorAgentId],
			foreignColumns: [agents.organizationId, agents.id],
			name: "policy_versions_actor_agent_id_fkey"
		}),
	unique("policy_versions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("policy_versions_organization_id_version_uq").on(table.organizationId, table.version),
	check("policy_versions_change_kind_check", sql`change_kind = ANY (ARRAY['loosening'::text, 'restriction'::text])`),
	check("policy_versions_actor_kind_check", sql`actor_kind = ANY (ARRAY['owner'::text, 'agent'::text])`),
	check("policy_versions_version_ck", sql`version >= 1`),
	check("policy_versions_actor_ck", sql`((actor_kind = 'owner'::text) AND (actor_user_id IS NOT NULL) AND (actor_agent_id IS NULL)) OR ((actor_kind = 'agent'::text) AND (actor_agent_id IS NOT NULL) AND (actor_user_id IS NULL))`),
	check("policy_versions_reason_ck", sql`btrim(reason) <> ''::text`),
	check("policy_versions_loosening_ck", sql`(change_kind <> 'loosening'::text) OR ((actor_kind = 'owner'::text) AND (btrim(COALESCE(evidence, ''::text)) <> ''::text))`),
	check("policy_versions_document_ck", sql`jsonb_typeof((document -> 'capabilities'::text)) = 'array'::text`),
	check("policy_versions_no_l3_ck", sql`NOT jsonb_path_exists(document, '$."capabilities"[*]?(@."maxLevel" == "L3")'::jsonpath)`),
	check("policy_versions_daily_decision_cap_ck", sql`(((document -> 'limits'::text) -> 'dailyDecisionCap'::text) IS NULL) OR ((jsonb_typeof(((document -> 'limits'::text) -> 'dailyDecisionCap'::text)) = 'number'::text) AND (((((document -> 'limits'::text) ->> 'dailyDecisionCap'::text))::numeric >= (1)::numeric) AND ((((document -> 'limits'::text) ->> 'dailyDecisionCap'::text))::numeric <= (50)::numeric)) AND ((((document -> 'limits'::text) ->> 'dailyDecisionCap'::text))::numeric = trunc((((document -> 'limits'::text) ->> 'dailyDecisionCap'::text))::numeric)))`),
	check("policy_versions_daily_initiative_cap_ck", sql`(((document -> 'limits'::text) -> 'dailyInitiativeCap'::text) IS NULL) OR ((jsonb_typeof(((document -> 'limits'::text) -> 'dailyInitiativeCap'::text)) = 'number'::text) AND (((((document -> 'limits'::text) ->> 'dailyInitiativeCap'::text))::numeric >= (1)::numeric) AND ((((document -> 'limits'::text) ->> 'dailyInitiativeCap'::text))::numeric <= (20)::numeric)) AND ((((document -> 'limits'::text) ->> 'dailyInitiativeCap'::text))::numeric = trunc((((document -> 'limits'::text) ->> 'dailyInitiativeCap'::text))::numeric)))`),
	check("policy_versions_concurrent_research_cap_ck", sql`(((document -> 'limits'::text) -> 'concurrentResearchCap'::text) IS NULL) OR ((jsonb_typeof(((document -> 'limits'::text) -> 'concurrentResearchCap'::text)) = 'number'::text) AND (((((document -> 'limits'::text) ->> 'concurrentResearchCap'::text))::numeric >= (1)::numeric) AND ((((document -> 'limits'::text) ->> 'concurrentResearchCap'::text))::numeric <= (10)::numeric)) AND ((((document -> 'limits'::text) ->> 'concurrentResearchCap'::text))::numeric = trunc((((document -> 'limits'::text) ->> 'concurrentResearchCap'::text))::numeric)))`),
	check("policy_versions_daily_task_proposal_cap_ck", sql`(((document -> 'limits'::text) -> 'dailyTaskProposalCap'::text) IS NULL) OR ((jsonb_typeof(((document -> 'limits'::text) -> 'dailyTaskProposalCap'::text)) = 'number'::text) AND (((((document -> 'limits'::text) ->> 'dailyTaskProposalCap'::text))::numeric >= (1)::numeric) AND ((((document -> 'limits'::text) ->> 'dailyTaskProposalCap'::text))::numeric <= (20)::numeric)) AND ((((document -> 'limits'::text) ->> 'dailyTaskProposalCap'::text))::numeric = trunc((((document -> 'limits'::text) ->> 'dailyTaskProposalCap'::text))::numeric)))`),
	check("policy_versions_delegations_ck", sql`CHECK (policy_delegations_valid((document -> 'delegations'::text)`),
]);

export const agentTaskTransitions = pgTable("agent_task_transitions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agentTaskId: uuid("agent_task_id").notNull(),
	version: integer().notNull(),
	fromStatus: text("from_status"),
	toStatus: text("to_status").notNull(),
	reason: text(),
	actorUserId: uuid("actor_user_id"),
	actorAgentKey: text("actor_agent_key"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	delegationUseId: uuid("delegation_use_id"),
	closureReportId: uuid("closure_report_id"),
}, (table) => [
	index("agent_task_transitions_closure_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.closureReportId.asc().nullsLast().op("uuid_ops")).where(sql`(closure_report_id IS NOT NULL)`),
	index("agent_task_transitions_task_idx").using("btree", table.organizationId.asc().nullsLast().op("int4_ops"), table.agentTaskId.asc().nullsLast().op("uuid_ops"), table.version.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_task_transitions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "agent_task_transitions_task_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.actorUserId],
			foreignColumns: [users.organizationId, users.id],
			name: "agent_task_transitions_actor_user_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.actorAgentKey],
			foreignColumns: [agents.organizationId, agents.key],
			name: "agent_task_transitions_actor_agent_fkey"
		}),
	unique("agent_task_transitions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_task_transitions_version_uq").on(table.organizationId, table.agentTaskId, table.version),
	check("agent_task_transitions_actor_ck", sql`(actor_user_id IS NULL) <> (actor_agent_key IS NULL)`),
	check("agent_task_transitions_status_ck", sql`((from_status IS NULL) OR (from_status = ANY (ARRAY['proposed'::text, 'open'::text, 'in_progress'::text, 'blocked'::text, 'done'::text, 'rejected'::text, 'cancelled'::text]))) AND (to_status = ANY (ARRAY['proposed'::text, 'open'::text, 'in_progress'::text, 'blocked'::text, 'done'::text, 'rejected'::text, 'cancelled'::text]))`),
	check("agent_task_transitions_creation_ck", sql`(from_status IS NULL) = ((to_status = ANY (ARRAY['open'::text, 'proposed'::text])) AND (version = 1))`),
	check("agent_task_transitions_reason_ck", sql`(reason IS NULL) OR ((btrim(reason) <> ''::text) AND (char_length(reason) <= 500))`),
	check("agent_task_transitions_reason_required_ck", sql`(reason IS NOT NULL) OR (to_status <> ALL (ARRAY['blocked'::text, 'rejected'::text, 'cancelled'::text]))`),
	check("agent_task_transitions_version_ck", sql`version >= 1`),
	foreignKey({
			columns: [table.organizationId, table.delegationUseId],
			foreignColumns: [delegationUses.organizationId, delegationUses.id],
			name: "agent_task_transitions_delegation_use_fkey"
		}),
	check("agent_task_transitions_delegation_ck", sql`(delegation_use_id IS NULL) OR ((from_status IS NOT NULL) AND (from_status = 'proposed'::text) AND (to_status = 'open'::text) AND (actor_user_id IS NULL))`),
	check("agent_task_transitions_owner_ck", sql`(from_status IS NULL) OR (actor_user_id IS NOT NULL) OR ((from_status = 'proposed'::text) AND (to_status = 'open'::text) AND (actor_agent_key = 'ceo'::text) AND (delegation_use_id IS NOT NULL))`),
	foreignKey({
			columns: [table.organizationId, table.closureReportId],
			foreignColumns: [agentReports.organizationId, agentReports.id],
			name: "agent_task_transitions_closure_report_fkey"
		}),
	check("agent_task_transitions_closure_ck", sql`(closure_report_id IS NULL) OR ((from_status IS NOT NULL) AND (to_status = 'done'::text) AND (actor_user_id IS NOT NULL))`),
]);

export const agentTaskProposals = pgTable("agent_task_proposals", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	reportId: uuid("report_id").notNull(),
	position: integer().notNull(),
	agentKey: text("agent_key").notNull(),
	title: text().notNull(),
	description: text().notNull(),
	reason: text().notNull(),
	linkRef: text("link_ref"),
	initiativeId: uuid("initiative_id"),
	opportunityId: uuid("opportunity_id"),
	leadId: uuid("lead_id"),
	outcome: text().notNull(),
	discardReason: text("discard_reason"),
	agentTaskId: uuid("agent_task_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	parentTaskId: uuid("parent_task_id"),
}, (table) => [
	index("agent_task_proposals_parent_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.parentTaskId.asc().nullsLast().op("uuid_ops")).where(sql`(parent_task_id IS NOT NULL)`),
	index("agent_task_proposals_report_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.reportId.asc().nullsLast().op("uuid_ops"), table.position.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_task_proposals_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.reportId],
			foreignColumns: [agentReports.organizationId, agentReports.id],
			name: "agent_task_proposals_report_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.parentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "agent_task_proposals_parent_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "agent_task_proposals_task_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.initiativeId],
			foreignColumns: [initiatives.organizationId, initiatives.id],
			name: "agent_task_proposals_initiative_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.opportunityId],
			foreignColumns: [opportunities.organizationId, opportunities.id],
			name: "agent_task_proposals_opportunity_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.leadId],
			foreignColumns: [leads.organizationId, leads.id],
			name: "agent_task_proposals_lead_fkey"
		}),
	unique("agent_task_proposals_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_task_proposals_position_uq").on(table.organizationId, table.reportId, table.position),
	unique("agent_task_proposals_task_uq").on(table.organizationId, table.agentTaskId),
	check("agent_task_proposals_position_ck", sql`("position" >= 1) AND ("position" <= 3)`),
	check("agent_task_proposals_agent_key_ck", sql`agent_key = ANY (ARRAY['ceo'::text, 'cfo'::text, 'cmo'::text, 'cto'::text, 'rnd'::text])`),
	check("agent_task_proposals_title_ck", sql`(btrim(title) <> ''::text) AND (char_length(title) <= 200)`),
	check("agent_task_proposals_description_ck", sql`(btrim(description) <> ''::text) AND (char_length(description) <= 2000)`),
	check("agent_task_proposals_reason_ck", sql`(btrim(reason) <> ''::text) AND (char_length(reason) <= 500)`),
	check("agent_task_proposals_link_ref_ck", sql`(link_ref IS NULL) OR ((btrim(link_ref) <> ''::text) AND (char_length(link_ref) <= 4))`),
	check("agent_task_proposals_link_ck", sql`(((((initiative_id IS NOT NULL))::integer + ((opportunity_id IS NOT NULL))::integer) + ((lead_id IS NOT NULL))::integer) <= 1) AND ((link_ref IS NOT NULL) OR ((initiative_id IS NULL) AND (opportunity_id IS NULL) AND (lead_id IS NULL)))`),
	check("agent_task_proposals_outcome_ck", sql`((outcome = 'created'::text) AND (agent_task_id IS NOT NULL) AND (discard_reason IS NULL)) OR ((outcome = 'discarded'::text) AND (agent_task_id IS NULL) AND (discard_reason IS NOT NULL) AND (discard_reason = ANY (ARRAY['CAP_REACHED'::text, 'DUPLICATE'::text, 'CHECKS_FAILED'::text, 'UNKNOWN_REF'::text, 'AGENT_INACTIVE'::text, 'AGENT_NOT_ALLOWED'::text, 'PARENT_NOT_OPEN'::text, 'FORM_INVALID'::text, 'OWNER_ONLY_ACTION'::text, 'REDACTED_TEXT'::text, 'SIMILAR_TASK'::text])))`),
	check("agent_task_proposals_parent_ck", sql`(parent_task_id IS NULL) OR ((("position" >= 1) AND ("position" <= 2)) AND (link_ref IS NULL))`),
]);

export const agentTaskNotes = pgTable("agent_task_notes", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agentTaskId: uuid("agent_task_id").notNull(),
	body: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	replyToReportId: uuid("reply_to_report_id"),
	expectsAnswer: boolean("expects_answer").default(false).notNull(),
	declinesClosure: boolean("declines_closure").default(false).notNull(),
}, (table) => [
	uniqueIndex("agent_task_notes_declines_closure_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.replyToReportId.asc().nullsLast().op("uuid_ops")).where(sql`declines_closure`),
	index("agent_task_notes_expects_answer_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.agentTaskId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")).where(sql`expects_answer`),
	index("agent_task_notes_reply_to_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.replyToReportId.asc().nullsLast().op("uuid_ops")).where(sql`(reply_to_report_id IS NOT NULL)`),
	index("agent_task_notes_task_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.agentTaskId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops"), table.id.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_task_notes_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "agent_task_notes_task_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "agent_task_notes_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.replyToReportId],
			foreignColumns: [agentReports.organizationId, agentReports.id],
			name: "agent_task_notes_reply_to_fkey"
		}),
	unique("agent_task_notes_organization_id_id_uq").on(table.id, table.organizationId),
	check("agent_task_notes_body_ck", sql`(btrim(body) <> ''::text) AND (char_length(body) <= 4000)`),
	check("agent_task_notes_declines_closure_ck", sql`(NOT declines_closure) OR ((reply_to_report_id IS NOT NULL) AND expects_answer)`),
]);

export const agentTaskHeartbeatVersions = pgTable("agent_task_heartbeat_versions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	version: integer().notNull(),
	enabled: boolean().notNull(),
	intervalCode: text("interval_code"),
	reason: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_task_heartbeat_versions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "agent_task_heartbeat_versions_created_by_fkey"
		}),
	unique("agent_task_heartbeat_versions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_task_heartbeat_versions_version_uq").on(table.organizationId, table.version),
	check("agent_task_heartbeat_versions_enabled_ck", sql`(NOT enabled) OR (interval_code IS NOT NULL)`),
	check("agent_task_heartbeat_versions_version_ck", sql`version >= 1`),
	check("agent_task_heartbeat_versions_interval_ck", sql`(interval_code IS NULL) OR (interval_code = ANY (ARRAY['15m'::text, '30m'::text, '1h'::text, '2h'::text, '4h'::text, '6h'::text, '12h'::text, '24h'::text]))`),
	check("agent_task_heartbeat_versions_reason_ck", sql`(btrim(reason) <> ''::text) AND (char_length(reason) <= 500)`),
]);

export const agentTaskHeartbeatSkips = pgTable("agent_task_heartbeat_skips", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agentTaskId: uuid("agent_task_id").notNull(),
	skipCode: text("skip_code"),
	since: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).notNull(),
	heartbeatVersionId: uuid("heartbeat_version_id").notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_task_heartbeat_skips_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "agent_task_heartbeat_skips_task_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.heartbeatVersionId],
			foreignColumns: [agentTaskHeartbeatVersions.organizationId, agentTaskHeartbeatVersions.id],
			name: "agent_task_heartbeat_skips_version_fkey"
		}),
	unique("agent_task_heartbeat_skips_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_task_heartbeat_skips_task_uq").on(table.organizationId, table.agentTaskId),
	check("agent_task_heartbeat_skips_times_ck", sql`updated_at >= since`),
	check("agent_task_heartbeat_skips_code_ck", sql`(skip_code IS NULL) OR (skip_code = ANY (ARRAY['EMERGENCY_STOP'::text, 'DELEGATION_NOT_VALID'::text, 'BUDGET_NOT_SET'::text, 'COST_NOT_COMPUTABLE'::text, 'CALL_BUDGET_EXCEEDED'::text, 'BUDGET_EXHAUSTED'::text, 'AGENT_BUDGET_TOO_LOW'::text, 'AGENT_BUDGET_REACHED'::text, 'TASK_BUDGET_REACHED'::text, 'MODEL_NOT_ASSIGNED'::text, 'AGENT_MISSING'::text, 'UPDATE_PENDING'::text, 'CLOSURE_PENDING'::text, 'QUESTIONS_PENDING'::text, 'UPDATES_FAILING'::text, 'NOTHING_NEW'::text]))`),
]);

export const commercialChains = pgTable("commercial_chains", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	opportunityId: uuid("opportunity_id").notNull(),
	startedBy: uuid("started_by").notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }).notNull(),
	capEur: numeric("cap_eur", { precision: 12, scale:  4 }).notNull(),
	maxCostEur: numeric("max_cost_eur", { precision: 14, scale:  4 }).notNull(),
	plannedSteps: text("planned_steps").array().notNull(),
	status: text().default('running').notNull(),
	currentStep: text("current_step").notNull(),
	proposalId: uuid("proposal_id"),
	stopCode: text("stop_code"),
	stopDetail: text("stop_detail"),
	cancelReason: text("cancel_reason"),
	cancelledBy: uuid("cancelled_by"),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	index("commercial_chains_opportunity_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.opportunityId.asc().nullsLast().op("uuid_ops"), table.startedAt.desc().nullsFirst().op("timestamptz_ops")),
	index("commercial_chains_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.startedAt.desc().nullsFirst().op("timestamptz_ops"), table.id.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("commercial_chains_running_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.opportunityId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	foreignKey({
			columns: [table.organizationId, table.cancelledBy],
			foreignColumns: [users.organizationId, users.id],
			name: "commercial_chains_cancelled_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.opportunityId],
			foreignColumns: [opportunities.organizationId, opportunities.id],
			name: "commercial_chains_opportunity_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "commercial_chains_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.proposalId],
			foreignColumns: [proposals.organizationId, proposals.id],
			name: "commercial_chains_proposal_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.startedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "commercial_chains_started_by_fkey"
		}),
	unique("commercial_chains_organization_id_id_uq").on(table.id, table.organizationId),
	check("commercial_chains_cancel_ck", sql`((status = 'cancelled'::text) = (cancel_reason IS NOT NULL)) AND ((status = 'cancelled'::text) = (cancelled_by IS NOT NULL)) AND ((cancel_reason IS NULL) OR ((btrim(cancel_reason) <> ''::text) AND (char_length(cancel_reason) <= 500)))`),
	check("commercial_chains_cap_ck", sql`(cap_eur > (0)::numeric) AND (cap_eur <= (10000)::numeric)`),
	check("commercial_chains_current_step_ck", sql`current_step = ANY (planned_steps)`),
	check("commercial_chains_finished_ck", sql`(status = 'running'::text) = (finished_at IS NULL)`),
	check("commercial_chains_max_cost_ck", sql`max_cost_eur >= (0)::numeric`),
	check("commercial_chains_ready_ck", sql`(status <> 'ready_for_consent'::text) OR ((proposal_id IS NOT NULL) AND (current_step = 'ceo.offer_assessment'::text))`),
	check("commercial_chains_status_ck", sql`status = ANY (ARRAY['running'::text, 'ready_for_consent'::text, 'stopped'::text, 'cancelled'::text])`),
	check("commercial_chains_steps_ck", sql`CHECK (commercial_chain_steps_valid(planned_steps`),
	check("commercial_chains_stop_code_ck", sql`((status = 'stopped'::text) = (stop_code IS NOT NULL)) AND ((stop_code IS NULL) OR (stop_code = ANY (ARRAY['STEP_DENIED'::text, 'STEP_FAILED'::text, 'STEP_INTERRUPTED'::text, 'CHECKS_FAILED'::text, 'DRAFT_NOT_USABLE'::text, 'PROPOSAL_INVALID'::text, 'MARGIN_NOT_AVAILABLE'::text, 'OPPORTUNITY_CLOSED'::text, 'EMERGENCY_STOP'::text, 'CHAIN_BUDGET_REACHED'::text, 'STEP_NOT_STARTABLE'::text, 'ADVANCE_FAILED'::text])))`),
	check("commercial_chains_stop_detail_ck", sql`(stop_detail IS NULL) OR ((status = 'stopped'::text) AND (stop_detail ~ '^[A-Z][A-Z0-9_]{0,59}$'::text))`),
]);

export const agentReports = pgTable("agent_reports", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agentId: uuid("agent_id").notNull(),
	taskKey: text("task_key").notNull(),
	status: text().default('queued').notNull(),
	requestedBy: uuid("requested_by").notNull(),
	requestedAt: timestamp("requested_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	leaseUntil: timestamp("lease_until", { withTimezone: true, mode: 'string' }),
	input: jsonb(),
	inputHash: text("input_hash"),
	output: jsonb(),
	modelCallIds: uuid("model_call_ids").array().default([""]).notNull(),
	outcomeCode: text("outcome_code"),
	modelEntryId: uuid("model_entry_id"),
	region: text(),
	forced: boolean(),
	estimatedCost: numeric("estimated_cost", { precision: 14, scale:  4 }),
	currency: text(),
	origin: text().default('manual').notNull(),
	scheduledFor: date("scheduled_for"),
	leadId: uuid("lead_id"),
	outputChecks: jsonb("output_checks"),
	mailCandidateId: uuid("mail_candidate_id"),
	opportunityId: uuid("opportunity_id"),
	periodYear: smallint("period_year"),
	initiativeId: uuid("initiative_id"),
	agentTaskId: uuid("agent_task_id"),
	workerInstanceId: uuid("worker_instance_id"),
	resumesReportId: uuid("resumes_report_id"),
	commercialChainId: uuid("commercial_chain_id"),
}, (table) => [
	uniqueIndex("agent_reports_active_agent_task_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.agentTaskId.asc().nullsLast().op("uuid_ops")).where(sql`((status = ANY (ARRAY['queued'::text, 'running'::text])) AND (agent_task_id IS NOT NULL))`),
	uniqueIndex("agent_reports_active_initiative_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.taskKey.asc().nullsLast().op("uuid_ops"), table.initiativeId.asc().nullsLast().op("uuid_ops")).where(sql`((status = ANY (ARRAY['queued'::text, 'running'::text])) AND (initiative_id IS NOT NULL))`),
	uniqueIndex("agent_reports_active_mail_candidate_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.taskKey.asc().nullsLast().op("text_ops"), table.mailCandidateId.asc().nullsLast().op("uuid_ops")).where(sql`((status = ANY (ARRAY['queued'::text, 'running'::text])) AND (mail_candidate_id IS NOT NULL))`),
	uniqueIndex("agent_reports_active_opportunity_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.taskKey.asc().nullsLast().op("uuid_ops"), table.opportunityId.asc().nullsLast().op("text_ops")).where(sql`((status = ANY (ARRAY['queued'::text, 'running'::text])) AND (opportunity_id IS NOT NULL))`),
	uniqueIndex("agent_reports_active_subject_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.taskKey.asc().nullsLast().op("uuid_ops"), table.leadId.asc().nullsLast().op("uuid_ops")).where(sql`((status = ANY (ARRAY['queued'::text, 'running'::text])) AND (lead_id IS NOT NULL))`),
	uniqueIndex("agent_reports_active_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.taskKey.asc().nullsLast().op("text_ops")).where(sql`((status = ANY (ARRAY['queued'::text, 'running'::text])) AND (lead_id IS NULL) AND (mail_candidate_id IS NULL) AND (opportunity_id IS NULL) AND (initiative_id IS NULL) AND (agent_task_id IS NULL))`),
	index("agent_reports_agent_task_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.agentTaskId.asc().nullsLast().op("timestamptz_ops"), table.requestedAt.desc().nullsFirst().op("uuid_ops"), table.id.desc().nullsFirst().op("uuid_ops")).where(sql`(agent_task_id IS NOT NULL)`),
	uniqueIndex("agent_reports_commercial_chain_step_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.commercialChainId.asc().nullsLast().op("text_ops"), table.taskKey.asc().nullsLast().op("text_ops")).where(sql`(commercial_chain_id IS NOT NULL)`),
	index("agent_reports_initiative_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.initiativeId.asc().nullsLast().op("uuid_ops"), table.requestedAt.desc().nullsFirst().op("timestamptz_ops"), table.id.desc().nullsFirst().op("timestamptz_ops")).where(sql`(initiative_id IS NOT NULL)`),
	index("agent_reports_lead_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.leadId.asc().nullsLast().op("uuid_ops"), table.requestedAt.desc().nullsFirst().op("timestamptz_ops")).where(sql`(lead_id IS NOT NULL)`),
	index("agent_reports_mail_candidate_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.mailCandidateId.asc().nullsLast().op("timestamptz_ops"), table.requestedAt.desc().nullsFirst().op("uuid_ops"), table.id.desc().nullsFirst().op("uuid_ops")).where(sql`(mail_candidate_id IS NOT NULL)`),
	index("agent_reports_opportunity_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.opportunityId.asc().nullsLast().op("uuid_ops"), table.requestedAt.desc().nullsFirst().op("uuid_ops"), table.id.desc().nullsFirst().op("timestamptz_ops")).where(sql`(opportunity_id IS NOT NULL)`),
	index("agent_reports_period_idx").using("btree", table.organizationId.asc().nullsLast().op("int2_ops"), table.taskKey.asc().nullsLast().op("uuid_ops"), table.periodYear.asc().nullsLast().op("int2_ops"), table.requestedAt.desc().nullsFirst().op("uuid_ops"), table.id.desc().nullsFirst().op("uuid_ops")).where(sql`(period_year IS NOT NULL)`),
	index("agent_reports_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.requestedAt.desc().nullsFirst().op("uuid_ops")),
	uniqueIndex("agent_reports_resumes_uq").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.resumesReportId.asc().nullsLast().op("uuid_ops")).where(sql`(resumes_report_id IS NOT NULL)`),
	index("agent_reports_running_idx").using("btree", table.leaseUntil.asc().nullsLast().op("timestamptz_ops")).where(sql`(status = 'running'::text)`),
	uniqueIndex("agent_reports_scheduled_uq").using("btree", table.organizationId.asc().nullsLast().op("date_ops"), table.taskKey.asc().nullsLast().op("date_ops"), table.scheduledFor.asc().nullsLast().op("text_ops")).where(sql`(origin = 'scheduled'::text)`),
	index("agent_reports_worker_instance_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	index("agent_reports_worker_instance_ref_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(worker_instance_id IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId, table.agentId],
			foreignColumns: [agents.organizationId, agents.id],
			name: "agent_reports_agent_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "agent_reports_agent_task_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.commercialChainId],
			foreignColumns: [commercialChains.organizationId, commercialChains.id],
			name: "agent_reports_commercial_chain_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.initiativeId],
			foreignColumns: [initiatives.organizationId, initiatives.id],
			name: "agent_reports_initiative_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.leadId],
			foreignColumns: [leads.organizationId, leads.id],
			name: "agent_reports_lead_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.mailCandidateId],
			foreignColumns: [mailLeadCandidates.organizationId, mailLeadCandidates.id],
			name: "agent_reports_mail_candidate_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.modelEntryId],
			foreignColumns: [modelCatalogEntries.organizationId, modelCatalogEntries.id],
			name: "agent_reports_model_entry_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.opportunityId],
			foreignColumns: [opportunities.organizationId, opportunities.id],
			name: "agent_reports_opportunity_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_reports_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.requestedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "agent_reports_requested_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.resumesReportId],
			foreignColumns: [table.organizationId, table.id],
			name: "agent_reports_resumes_report_fkey"
		}),
	foreignKey({
			columns: [table.workerInstanceId],
			foreignColumns: [workerInstances.id],
			name: "agent_reports_worker_instance_id_fkey"
		}),
	unique("agent_reports_organization_id_id_uq").on(table.id, table.organizationId),
	check("agent_reports_calls_ck", sql`(cardinality(model_call_ids) <= 10) AND (array_position(model_call_ids, NULL::uuid) IS NULL)`),
	check("agent_reports_cost_ck", sql`((estimated_cost IS NULL) = (currency IS NULL)) AND (COALESCE(estimated_cost, (0)::numeric) >= (0)::numeric) AND ((currency IS NULL) OR (currency = ANY (ARRAY['USD'::text, 'EUR'::text])))`),
	check("agent_reports_finished_ck", sql`(status = ANY (ARRAY['completed'::text, 'failed'::text, 'denied'::text])) = (finished_at IS NOT NULL)`),
	check("agent_reports_input_ck", sql`((input IS NULL) = (input_hash IS NULL)) AND ((input IS NULL) = (started_at IS NULL)) AND ((input IS NULL) OR (jsonb_typeof(input) = 'object'::text)) AND ((input_hash IS NULL) OR (input_hash ~ '^[0-9a-f]{64}$'::text))`),
	check("agent_reports_lease_ck", sql`(status = 'running'::text) = (lease_until IS NOT NULL)`),
	check("agent_reports_model_ck", sql`((status <> 'completed'::text) OR ((model_entry_id IS NOT NULL) AND (region IS NOT NULL) AND (forced IS NOT NULL) AND (estimated_cost IS NOT NULL) AND (cardinality(model_call_ids) >= 1))) AND ((status <> ALL (ARRAY['queued'::text, 'running'::text])) OR ((model_entry_id IS NULL) AND (region IS NULL) AND (forced IS NULL) AND (estimated_cost IS NULL) AND (cardinality(model_call_ids) = 0)))`),
	check("agent_reports_origin_ck", sql`(origin = ANY (ARRAY['manual'::text, 'scheduled'::text, 'heartbeat'::text])) AND ((origin = 'scheduled'::text) = (scheduled_for IS NOT NULL)) AND ((origin <> 'heartbeat'::text) OR (agent_task_id IS NOT NULL))`),
	check("agent_reports_outcome_ck", sql`((status = ANY (ARRAY['failed'::text, 'denied'::text])) = (outcome_code IS NOT NULL)) AND ((outcome_code IS NULL) OR (outcome_code ~ '^[A-Z][A-Z0-9_]{0,59}$'::text))`),
	check("agent_reports_output_checks_ck", sql`((output_checks IS NULL) OR ((status = 'completed'::text) AND (jsonb_typeof(output_checks) = 'object'::text))) AND ((task_key <> ALL (ARRAY['cmo.lead_qualification'::text, 'cmo.mail_triage'::text, 'cmo.offer_draft'::text, 'cto.offer_estimate'::text, 'cfo.offer_review'::text, 'ceo.offer_assessment'::text, 'ceo.evening_report'::text, 'cfo.commentary'::text, 'rnd.weekly_review'::text, 'rnd.initiative_dossier'::text, 'cmo.initiative_review'::text, 'cto.initiative_review'::text, 'cfo.initiative_review'::text, 'ceo.initiative_recommendation'::text, 'ceo.task_update'::text, 'cfo.task_update'::text, 'cmo.task_update'::text, 'cto.task_update'::text, 'rnd.task_update'::text, 'ceo.task_planning'::text])) OR (status <> 'completed'::text) OR (output_checks IS NOT NULL))`),
	check("agent_reports_output_ck", sql`((status = 'completed'::text) = (output IS NOT NULL)) AND ((output IS NULL) OR (jsonb_typeof(output) = 'object'::text))`),
	check("agent_reports_period_year_ck", sql`((task_key = 'cfo.commentary'::text) = (period_year IS NOT NULL)) AND ((period_year IS NULL) OR (((period_year >= 2000) AND (period_year <= 2099)) AND (origin = 'manual'::text)))`),
	check("agent_reports_region_ck", sql`(region IS NULL) OR (region = ANY (ARRAY['local'::text, 'eu'::text, 'us'::text]))`),
	check("agent_reports_resumes_ck", sql`(resumes_report_id IS NULL) OR ((origin = 'manual'::text) AND (resumes_report_id <> id))`),
	check("agent_reports_started_ck", sql`((status <> 'queued'::text) OR (started_at IS NULL)) AND ((status <> ALL (ARRAY['running'::text, 'completed'::text])) OR (started_at IS NOT NULL))`),
	check("agent_reports_status_ck", sql`status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text, 'denied'::text])`),
	check("agent_reports_subject_ck", sql`((task_key = 'cmo.lead_qualification'::text) = (lead_id IS NOT NULL)) AND ((task_key = 'cmo.mail_triage'::text) = (mail_candidate_id IS NOT NULL)) AND ((task_key = ANY (ARRAY['cmo.offer_draft'::text, 'cto.offer_estimate'::text, 'cfo.offer_review'::text, 'ceo.offer_assessment'::text])) = (opportunity_id IS NOT NULL)) AND ((task_key = ANY (ARRAY['rnd.initiative_dossier'::text, 'cmo.initiative_review'::text, 'cto.initiative_review'::text, 'cfo.initiative_review'::text, 'ceo.initiative_recommendation'::text])) = (initiative_id IS NOT NULL)) AND ((task_key = ANY (ARRAY['ceo.task_update'::text, 'cfo.task_update'::text, 'cmo.task_update'::text, 'cto.task_update'::text, 'rnd.task_update'::text])) = (agent_task_id IS NOT NULL))`),
	check("agent_reports_subject_origin_ck", sql`((lead_id IS NULL) AND (mail_candidate_id IS NULL) AND (opportunity_id IS NULL) AND (initiative_id IS NULL) AND (agent_task_id IS NULL)) OR (origin = 'manual'::text) OR ((origin = 'heartbeat'::text) AND (agent_task_id IS NOT NULL))`),
	check("agent_reports_task_key_ck", sql`task_key ~ '^[a-z][a-z0-9_]{0,29}\.[a-z][a-z0-9_]{0,39}$'::text`),
	check("agent_reports_times_ck", sql`((started_at IS NULL) OR (started_at >= requested_at)) AND ((finished_at IS NULL) OR (finished_at >= COALESCE(started_at, requested_at))) AND ((lease_until IS NULL) OR (lease_until > started_at))`),
	check("agent_reports_worker_instance_ck", sql`(worker_instance_id IS NULL) OR (started_at IS NOT NULL)`),
]);

export const commercialChainEvents = pgTable("commercial_chain_events", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	seq: bigint({ mode: "number" }).generatedAlwaysAsIdentity({ name: "commercial_chain_events_seq_seq", startWith: 1, increment: 1, minValue: 1, maxValue: 9223372036854775807, cache: 1 }),
	organizationId: uuid("organization_id").notNull(),
	chainId: uuid("chain_id").notNull(),
	kind: text().notNull(),
	step: text(),
	reportId: uuid("report_id"),
	proposalId: uuid("proposal_id"),
	code: text(),
	maxCostEur: numeric("max_cost_eur", { precision: 14, scale:  4 }),
	committedEur: numeric("committed_eur", { precision: 14, scale:  4 }),
	actorUserId: uuid("actor_user_id"),
	at: timestamp({ withTimezone: true, mode: 'string' }).default(sql`clock_timestamp()`).notNull(),
}, (table) => [
	index("commercial_chain_events_chain_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.chainId.asc().nullsLast().op("int8_ops"), table.seq.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId, table.actorUserId],
			foreignColumns: [users.organizationId, users.id],
			name: "commercial_chain_events_actor_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.chainId],
			foreignColumns: [commercialChains.organizationId, commercialChains.id],
			name: "commercial_chain_events_chain_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "commercial_chain_events_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.proposalId],
			foreignColumns: [proposals.organizationId, proposals.id],
			name: "commercial_chain_events_proposal_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.reportId],
			foreignColumns: [agentReports.organizationId, agentReports.id],
			name: "commercial_chain_events_report_fkey"
		}),
	check("commercial_chain_events_code_ck", sql`(code IS NULL) OR (code ~ '^[A-Z][A-Z0-9_]{0,59}$'::text)`),
	check("commercial_chain_events_kind_ck", sql`kind = ANY (ARRAY['started'::text, 'step_queued'::text, 'proposal_created'::text, 'ready_for_consent'::text, 'stopped'::text, 'cancelled'::text])`),
	check("commercial_chain_events_shape_ck", sql`((kind <> ALL (ARRAY['started'::text, 'cancelled'::text])) OR (actor_user_id IS NOT NULL)) AND ((kind <> 'step_queued'::text) OR ((step IS NOT NULL) AND (step <> 'proposal_version'::text) AND (report_id IS NOT NULL) AND (max_cost_eur IS NOT NULL) AND (max_cost_eur >= (0)::numeric) AND (committed_eur IS NOT NULL))) AND ((kind <> 'proposal_created'::text) OR (proposal_id IS NOT NULL)) AND ((kind <> 'stopped'::text) OR (code IS NOT NULL))`),
	check("commercial_chain_events_step_ck", sql`(step IS NULL) OR (step = ANY (ARRAY['cmo.lead_qualification'::text, 'cmo.offer_draft'::text, 'proposal_version'::text, 'cto.offer_estimate'::text, 'cfo.offer_review'::text, 'ceo.offer_assessment'::text]))`),
]);

export const manualBaselineVersions = pgTable("manual_baseline_versions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	taskKey: text("task_key").notNull(),
	version: integer().notNull(),
	minutesPerResult: integer("minutes_per_result").notNull(),
	hourlyCost: numeric("hourly_cost", { precision: 10, scale:  2 }),
	currency: char({ length: 3 }).default('EUR').notNull(),
	sample: text().notNull(),
	reason: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "manual_baseline_versions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "manual_baseline_versions_created_by_fkey"
		}),
	unique("manual_baseline_versions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("manual_baseline_versions_version_uq").on(table.organizationId, table.taskKey, table.version),
	check("manual_baseline_versions_version_ck", sql`version >= 1`),
	check("manual_baseline_versions_minutes_ck", sql`(minutes_per_result >= 1) AND (minutes_per_result <= 6000)`),
	check("manual_baseline_versions_hourly_cost_ck", sql`(hourly_cost IS NULL) OR (hourly_cost > (0)::numeric)`),
	check("manual_baseline_versions_currency_ck", sql`currency = 'EUR'::bpchar`),
	check("manual_baseline_versions_sample_ck", sql`(btrim(sample) <> ''::text) AND (char_length(sample) <= 500)`),
	check("manual_baseline_versions_reason_ck", sql`(btrim(reason) <> ''::text) AND (char_length(reason) <= 500)`),
	check("manual_baseline_versions_task_key_ck", sql`task_key = ANY (ARRAY['cto.system_report'::text, 'ceo.briefing'::text, 'cmo.lead_qualification'::text, 'cmo.mail_triage'::text, 'cmo.offer_draft'::text, 'cto.offer_estimate'::text, 'cfo.offer_review'::text, 'ceo.offer_assessment'::text, 'ceo.evening_report'::text, 'cfo.commentary'::text, 'rnd.weekly_review'::text, 'rnd.initiative_dossier'::text, 'cmo.initiative_review'::text, 'cto.initiative_review'::text, 'cfo.initiative_review'::text, 'ceo.initiative_recommendation'::text, 'ceo.task_update'::text, 'cfo.task_update'::text, 'cmo.task_update'::text, 'cto.task_update'::text, 'rnd.task_update'::text, 'ceo.task_planning'::text])`),
]);

export const agentReportSchedules = pgTable("agent_report_schedules", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	taskKey: text("task_key").notNull(),
	version: integer().notNull(),
	enabled: boolean().notNull(),
	runMinute: smallint("run_minute").notNull(),
	weekdays: smallint().array().notNull(),
	reason: text(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_report_schedules_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "agent_report_schedules_created_by_fkey"
		}),
	unique("agent_report_schedules_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_report_schedules_version_uq").on(table.organizationId, table.taskKey, table.version),
	check("agent_report_schedules_version_ck", sql`version >= 1`),
	check("agent_report_schedules_minute_ck", sql`(run_minute >= 0) AND (run_minute <= 1439)`),
	check("agent_report_schedules_weekdays_ck", sql`agent_report_weekdays_valid(weekdays) AND ((NOT enabled) OR (cardinality(weekdays) >= 1))`),
	check("agent_report_schedules_reason_ck", sql`(reason IS NULL) OR ((btrim(reason) <> ''::text) AND (char_length(reason) <= 500))`),
	check("agent_report_schedules_task_key_ck", sql`task_key = ANY (ARRAY['ceo.briefing'::text, 'cto.system_report'::text, 'ceo.evening_report'::text, 'rnd.weekly_review'::text, 'ceo.task_planning'::text])`),
]);

export const notifications = pgTable("notifications", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	kind: text().notNull(),
	key: text().notNull(),
	subjectId: uuid("subject_id"),
	status: text().notNull(),
	maturedAt: timestamp("matured_at", { withTimezone: true, mode: 'string' }).notNull(),
	dueAt: timestamp("due_at", { withTimezone: true, mode: 'string' }).notNull(),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	messageId: uuid("message_id"),
	attempts: smallint().default(0).notNull(),
	blockedCode: text("blocked_code"),
	lastErrorCode: text("last_error_code"),
	requestedBy: uuid("requested_by"),
	digestDueToday: integer("digest_due_today"),
	digestOverdue: integer("digest_overdue"),
	digestApprovals: integer("digest_approvals"),
	digestUncertain: integer("digest_uncertain"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	digestSignals: integer("digest_signals"),
	budgetMonth: text("budget_month"),
	budgetThreshold: smallint("budget_threshold"),
	budgetCommittedEur: numeric("budget_committed_eur", { precision: 14, scale:  4 }),
	budgetLimitEur: numeric("budget_limit_eur", { precision: 12, scale:  2 }),
	reportTaskKey: text("report_task_key"),
	reportLevel: text("report_level"),
	reportReason: text("report_reason"),
	budgetAgentKey: text("budget_agent_key"),
	digestConnections: integer("digest_connections"),
}, (table) => [
	index("notifications_created_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops"), table.id.asc().nullsLast().op("timestamptz_ops")),
	index("notifications_message_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.messageId.asc().nullsLast().op("uuid_ops")),
	index("notifications_status_idx").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("timestamptz_ops"), table.dueAt.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "notifications_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.messageId],
			foreignColumns: [notificationMessages.organizationId, notificationMessages.id],
			name: "notifications_message_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.requestedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "notifications_requested_by_fkey"
		}),
	unique("notifications_organization_id_id_uq").on(table.id, table.organizationId),
	unique("notifications_key_uq").on(table.organizationId, table.key),
	check("notifications_status_ck", sql`status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'uncertain'::text, 'failed'::text, 'obsolete'::text, 'skipped'::text])`),
	check("notifications_digest_ck", sql`((kind = 'digest'::text) = ((digest_due_today IS NOT NULL) AND (digest_overdue IS NOT NULL) AND (digest_approvals IS NOT NULL) AND (digest_uncertain IS NOT NULL))) AND ((kind = 'digest'::text) OR ((digest_due_today IS NULL) AND (digest_overdue IS NULL) AND (digest_approvals IS NULL) AND (digest_uncertain IS NULL))) AND (COALESCE(LEAST(digest_due_today, digest_overdue, digest_approvals, digest_uncertain), 0) >= 0)`),
	check("notifications_test_ck", sql`(kind = 'test'::text) = (requested_by IS NOT NULL)`),
	check("notifications_attempts_ck", sql`(attempts >= 0) AND (attempts <= 10)`),
	check("notifications_finished_ck", sql`(status = ANY (ARRAY['pending'::text, 'sending'::text])) = (finished_at IS NULL)`),
	check("notifications_message_ck", sql`(status <> ALL (ARRAY['sending'::text, 'sent'::text, 'uncertain'::text])) OR (message_id IS NOT NULL)`),
	check("notifications_due_ck", sql`due_at >= matured_at`),
	check("notifications_codes_ck", sql`((blocked_code IS NULL) OR (blocked_code ~ '^[A-Z][A-Z0-9_]{0,59}$'::text)) AND ((last_error_code IS NULL) OR (last_error_code ~ '^[A-Z][A-Z0-9_]{0,59}$'::text))`),
	check("notifications_digest_signals_ck", sql`(digest_signals IS NULL) OR ((kind = 'digest'::text) AND (digest_signals >= 0))`),
	check("notifications_digest_connections_ck", sql`(digest_connections IS NULL) OR ((kind = 'digest'::text) AND (digest_connections >= 0))`),
	check("notifications_budget_ck", sql`((kind = ANY (ARRAY['model_budget_threshold'::text, 'agent_budget_threshold'::text])) = ((budget_month IS NOT NULL) AND (budget_threshold IS NOT NULL) AND (budget_committed_eur IS NOT NULL) AND (budget_limit_eur IS NOT NULL))) AND ((kind = ANY (ARRAY['model_budget_threshold'::text, 'agent_budget_threshold'::text])) OR ((budget_month IS NULL) AND (budget_threshold IS NULL) AND (budget_committed_eur IS NULL) AND (budget_limit_eur IS NULL))) AND ((kind = 'agent_budget_threshold'::text) = (budget_agent_key IS NOT NULL)) AND ((budget_agent_key IS NULL) OR ((budget_agent_key = ANY (ARRAY['ceo'::text, 'cfo'::text, 'cmo'::text, 'cto'::text, 'rnd'::text])) AND (budget_threshold = ANY (ARRAY[80, 100])))) AND ((budget_month IS NULL) OR (budget_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text)) AND ((budget_threshold IS NULL) OR ((budget_threshold >= 1) AND (budget_threshold <= 100))) AND (COALESCE(budget_committed_eur, (0)::numeric) >= (0)::numeric) AND (COALESCE(budget_limit_eur, (1)::numeric) > (0)::numeric)`),
	check("notifications_kind_ck", sql`kind = ANY (ARRAY['approval_pending'::text, 'action_uncertain'::text, 'action_uncertain_24h'::text, 'import_failed'::text, 'mail_failed'::text, 'calendar_failed'::text, 'emergency_stop_activated'::text, 'emergency_stop_released'::text, 'digest'::text, 'test'::text, 'model_budget_threshold'::text, 'agent_report_ready'::text, 'agent_report_failed'::text, 'model_override_expiring'::text, 'backup_failed'::text, 'agent_budget_threshold'::text, 'task_proposal_pending'::text, 'task_closure_pending'::text, 'task_questions_open'::text, 'task_heartbeat_stopped'::text, 'agent_report_skipped'::text, 'connection_refused'::text, 'connection_restored'::text])`),
	check("notifications_key_ck", sql`((kind = 'digest'::text) AND (subject_id IS NULL) AND (key ~ '^digest:[0-9]{4}-[0-9]{2}-[0-9]{2}$'::text)) OR ((kind = 'model_budget_threshold'::text) AND (subject_id IS NOT NULL) AND (budget_month IS NOT NULL) AND (budget_threshold IS NOT NULL) AND (key = ((((('model-budget:'::text || budget_month) || ':'::text) || (budget_threshold)::text) || ':'::text) || (subject_id)::text))) OR ((kind = 'agent_budget_threshold'::text) AND (subject_id IS NOT NULL) AND (budget_month IS NOT NULL) AND (budget_threshold IS NOT NULL) AND (budget_agent_key IS NOT NULL) AND (key = ((((((('agent-budget:'::text || budget_month) || ':'::text) || budget_agent_key) || ':'::text) || (budget_threshold)::text) || ':'::text) || (subject_id)::text))) OR ((kind = 'task_heartbeat_stopped'::text) AND (subject_id IS NOT NULL) AND (key ~ (('^task-heartbeat:'::text || (subject_id)::text) || ':[0-9]{1,15}$'::text))) OR ((kind = 'agent_report_skipped'::text) AND (subject_id IS NOT NULL) AND (key ~ (('^report-skip:'::text || (subject_id)::text) || ':(BUDGET_NOT_SET|AGENT_MISSING|COST_NOT_COMPUTABLE|CALL_BUDGET_EXCEEDED|AGENT_BUDGET_TOO_LOW)$'::text))) OR ((kind = ANY (ARRAY['connection_refused'::text, 'connection_restored'::text])) AND (subject_id IS NOT NULL) AND (key ~ (((
CASE kind
    WHEN 'connection_refused'::text THEN '^connection-refused:'::text
    ELSE '^connection-restored:'::text
END || '(calendar|mail|fatture_in_cloud|mail_send|fic_write):'::text) || (subject_id)::text) || '$'::text))) OR ((kind <> ALL (ARRAY['digest'::text, 'model_budget_threshold'::text, 'agent_budget_threshold'::text, 'task_heartbeat_stopped'::text, 'agent_report_skipped'::text, 'connection_refused'::text, 'connection_restored'::text])) AND (subject_id IS NOT NULL) AND (key = ((
CASE kind
    WHEN 'approval_pending'::text THEN 'approval'::text
    WHEN 'action_uncertain'::text THEN 'uncertain'::text
    WHEN 'action_uncertain_24h'::text THEN 'uncertain-24h'::text
    WHEN 'import_failed'::text THEN 'import-failed'::text
    WHEN 'mail_failed'::text THEN 'mail-failed'::text
    WHEN 'calendar_failed'::text THEN 'calendar-failed'::text
    WHEN 'emergency_stop_activated'::text THEN 'emergency-stop'::text
    WHEN 'emergency_stop_released'::text THEN 'emergency-stop'::text
    WHEN 'test'::text THEN 'test'::text
    WHEN 'agent_report_ready'::text THEN 'agent-report'::text
    WHEN 'agent_report_failed'::text THEN 'agent-report'::text
    WHEN 'model_override_expiring'::text THEN 'model-override-expiring'::text
    WHEN 'backup_failed'::text THEN 'backup-failed'::text
    WHEN 'task_proposal_pending'::text THEN 'task-proposal'::text
    WHEN 'task_closure_pending'::text THEN 'task-closure'::text
    WHEN 'task_questions_open'::text THEN 'task-questions'::text
    ELSE NULL::text
END || ':'::text) || (subject_id)::text)))`),
	check("notifications_report_ck", sql`((kind = ANY (ARRAY['agent_report_ready'::text, 'agent_report_failed'::text])) = (report_task_key IS NOT NULL)) AND ((report_task_key IS NULL) OR (report_task_key = ANY (ARRAY['ceo.briefing'::text, 'cto.system_report'::text, 'ceo.evening_report'::text, 'rnd.weekly_review'::text, 'ceo.task_planning'::text]))) AND ((report_level IS NULL) OR ((kind = 'agent_report_ready'::text) AND (report_level = ANY (ARRAY['ok'::text, 'attention'::text, 'critical'::text])))) AND ((kind = 'agent_report_failed'::text) = (report_reason IS NOT NULL)) AND ((report_reason IS NULL) OR (report_reason = ANY (ARRAY['budget'::text, 'emergency_stop'::text, 'model'::text, 'region'::text, 'provider'::text, 'output'::text, 'expired'::text, 'input'::text, 'other'::text])))`),
]);

export const commissionPaymentItems = pgTable("commission_payment_items", {
	paymentId: uuid("payment_id").notNull(),
	commissionId: uuid("commission_id").notNull(),
	amount: numeric({ precision: 14, scale:  2 }).notNull(),
	organizationId: uuid("organization_id").notNull(),
}, (table) => [
	index("commission_payment_items_commission_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.commissionId.asc().nullsLast().op("uuid_ops")),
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

export const modelProviderStatus = pgTable("model_provider_status", {
	organizationId: uuid("organization_id").notNull(),
	route: text().notNull(),
	configured: boolean().notNull(),
	declaredAt: timestamp("declared_at", { withTimezone: true, mode: 'string' }).notNull(),
	endpoints: text().array().default([""]).notNull(),
	reauthorizationRequired: boolean("reauthorization_required").default(false).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "model_provider_status_organization_id_fkey"
		}),
	primaryKey({ columns: [table.organizationId, table.route], name: "model_provider_status_pkey"}),
	check("model_provider_status_endpoints_ck", sql`CHECK (model_provider_endpoints_valid(route, configured, endpoints`),
	check("model_provider_status_route_ck", sql`route = ANY (ARRAY['anthropic_api'::text, 'anthropic_bedrock'::text, 'openai'::text, 'openrouter'::text, 'lmstudio'::text, 'openai_chatgpt'::text])`),
	check("model_provider_status_reauthorization_ck", sql`(NOT reauthorization_required) OR ((route = 'openai_chatgpt'::text) AND configured)`),
]);

export const userInterfaceSettings = pgTable("user_interface_settings", {
	organizationId: uuid("organization_id").notNull(),
	userId: uuid("user_id").notNull(),
	theme: text().notNull(),
	customColors: jsonb("custom_colors").default({}).notNull(),
	version: integer().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "user_interface_settings_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.userId],
			foreignColumns: [users.organizationId, users.id],
			name: "user_interface_settings_user_fkey"
		}),
	primaryKey({ columns: [table.organizationId, table.userId], name: "user_interface_settings_pkey"}),
	check("user_interface_settings_theme_ck", sql`theme = ANY (ARRAY['green'::text, 'blue'::text, 'custom'::text])`),
	check("user_interface_settings_colors_ck", sql`CHECK (theme_colors_valid(custom_colors`),
	check("user_interface_settings_version_ck", sql`version >= 1`),
]);

export const domainEvents = pgTable("domain_events", {
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity({ name: "domain_events_id_seq", startWith: 1, increment: 1, minValue: 1, maxValue: 9223372036854775807, cache: 1 }),
	organizationId: uuid("organization_id").notNull(),
	topic: text().notNull(),
	entityType: text("entity_type").notNull(),
	entityId: uuid("entity_id"),
	occurredAt: timestamp("occurred_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("domain_events_organization_idx").using("btree", table.organizationId.asc().nullsLast().op("int8_ops"), table.id.asc().nullsLast().op("int8_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "domain_events_organization_id_fkey"
		}),
	check("domain_events_entity_type_ck", sql`entity_type ~ '^[a-z_]{1,40}$'::text`),
	check("domain_events_topic_ck", sql`topic = ANY (ARRAY['approvals'::text, 'reports'::text, 'tasks'::text, 'ledger'::text, 'mail'::text, 'imports'::text, 'calendar'::text, 'notifications'::text, 'comparisons'::text, 'company'::text, 'initiatives'::text, 'backups'::text, 'retention'::text, 'worker'::text])`),
]);

export const invoiceBalances = pgView("invoice_balances", {	invoiceId: uuid("invoice_id"),
	organizationId: uuid("organization_id"),
	direction: text(),
	totalAmount: numeric("total_amount", { precision: 14, scale:  2 }),
	dueAmount: numeric("due_amount", { precision: 14, scale:  2 }),
	paidAmount: numeric("paid_amount", { precision: 14, scale:  2 }),
	openAmount: numeric("open_amount", { precision: 14, scale:  2 }),
	lastPaidOn: date("last_paid_on"),
	nextDueDate: date("next_due_date"),
	paymentStatus: text("payment_status"),
}).as(sql`SELECT i.id AS invoice_id, i.organization_id, i.direction, i.total_amount, CASE WHEN count(p.id) = 0 THEN i.total_amount WHEN count(p.id) FILTER (WHERE p.status <> 'reversed'::text) = 0 THEN 0::numeric ELSE sum(p.amount) FILTER (WHERE p.status <> 'reversed'::text) END::numeric(14,2) AS due_amount, COALESCE(sum(p.amount) FILTER (WHERE p.status = 'paid'::text), 0::numeric)::numeric(14,2) AS paid_amount, CASE WHEN count(p.id) = 0 THEN i.total_amount WHEN count(p.id) FILTER (WHERE p.status <> 'reversed'::text) = 0 THEN 0::numeric ELSE COALESCE(sum(p.amount) FILTER (WHERE p.status = 'not_paid'::text), 0::numeric) END::numeric(14,2) AS open_amount, max(p.paid_on) FILTER (WHERE p.status = 'paid'::text) AS last_paid_on, min(p.due_date) FILTER (WHERE p.status = 'not_paid'::text) AS next_due_date, CASE WHEN count(p.id) > 0 AND count(p.id) FILTER (WHERE p.status <> 'reversed'::text) = 0 THEN 'reversed'::text WHEN count(p.id) FILTER (WHERE p.status = 'paid'::text) > 0 AND count(p.id) FILTER (WHERE p.status = 'not_paid'::text) = 0 THEN 'paid'::text WHEN count(p.id) FILTER (WHERE p.status = 'paid'::text) > 0 AND count(p.id) FILTER (WHERE p.status = 'not_paid'::text) > 0 THEN 'partial'::text ELSE 'unpaid'::text END AS payment_status FROM invoices i LEFT JOIN invoice_payments p ON p.organization_id = i.organization_id AND p.invoice_id = i.id AND p.removed_at IS NULL GROUP BY i.id`);

export const backupSettingsVersions = pgTable("backup_settings_versions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	version: integer().notNull(),
	enabled: boolean().notNull(),
	dailyTime: text("daily_time").notNull(),
	keepCount: integer("keep_count").notNull(),
	restoreTestEveryDays: integer("restore_test_every_days").notNull(),
	reason: text(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "backup_settings_versions_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "backup_settings_versions_organization_id_fkey"
		}),
	unique("backup_settings_versions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("backup_settings_versions_version_uq").on(table.organizationId, table.version),
	check("backup_settings_versions_every_ck", sql`(restore_test_every_days >= 1) AND (restore_test_every_days <= 90)`),
	check("backup_settings_versions_keep_ck", sql`(keep_count >= 1) AND (keep_count <= 90)`),
	check("backup_settings_versions_reason_ck", sql`(reason IS NULL) OR ((btrim(reason) <> ''::text) AND (char_length(reason) <= 500))`),
	check("backup_settings_versions_time_ck", sql`daily_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text`),
	check("backup_settings_versions_version_ck", sql`version >= 1`),
]);

export const backupRuns = pgTable("backup_runs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	kind: text().notNull(),
	origin: text().notNull(),
	status: text().default('queued').notNull(),
	requestedBy: uuid("requested_by"),
	scheduledFor: date("scheduled_for"),
	settingsVersionId: uuid("settings_version_id"),
	sourceBackupId: uuid("source_backup_id"),
	queuedAt: timestamp("queued_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	leaseUntil: timestamp("lease_until", { withTimezone: true, mode: 'string' }),
	errorCode: text("error_code"),
	fileName: text("file_name"),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	sizeBytes: bigint("size_bytes", { mode: "number" }),
	fileSha256: text("file_sha256"),
	keyFingerprint: text("key_fingerprint"),
	migrationsCount: integer("migrations_count"),
	tablesCount: integer("tables_count"),
	fileRemovedAt: timestamp("file_removed_at", { withTimezone: true, mode: 'string' }),
	checks: jsonb(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	workerInstanceId: uuid("worker_instance_id"),
}, (table) => [
	index("backup_runs_worker_instance_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	index("backup_runs_worker_instance_ref_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(worker_instance_id IS NOT NULL)`),
	foreignKey({
			columns: [table.workerInstanceId],
			foreignColumns: [workerInstances.id],
			name: "backup_runs_worker_instance_id_fkey"
		}),
	check("backup_runs_worker_instance_ck", sql`(worker_instance_id IS NULL) OR (started_at IS NOT NULL)`),
	uniqueIndex("backup_runs_active_uq").using("btree", sql`(true)`).where(sql`(status = ANY (ARRAY['queued'::text, 'running'::text]))`),
	index("backup_runs_organization_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.queuedAt.desc().nullsFirst().op("timestamptz_ops")),
	uniqueIndex("backup_runs_scheduled_uq").using("btree", table.organizationId.asc().nullsLast().op("text_ops"), table.kind.asc().nullsLast().op("uuid_ops"), table.scheduledFor.asc().nullsLast().op("uuid_ops")).where(sql`((origin = 'scheduled'::text) AND (error_code IS DISTINCT FROM 'SYSTEM_SLEPT'::text))`),
	index("backup_runs_source_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.sourceBackupId.asc().nullsLast().op("uuid_ops")).where(sql`(source_backup_id IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "backup_runs_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.requestedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "backup_runs_requested_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.settingsVersionId],
			foreignColumns: [backupSettingsVersions.organizationId, backupSettingsVersions.id],
			name: "backup_runs_settings_version_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.sourceBackupId],
			foreignColumns: [table.organizationId, table.id],
			name: "backup_runs_source_backup_fkey"
		}),
	unique("backup_runs_organization_id_id_uq").on(table.id, table.organizationId),
	check("backup_runs_checks_ck", sql`((checks IS NULL) AND (NOT ((kind = 'restore_test'::text) AND (status = 'completed'::text)))) OR ((kind = 'restore_test'::text) AND (status = ANY (ARRAY['completed'::text, 'failed'::text])) AND (checks IS NOT NULL) AND (jsonb_typeof(checks) = 'array'::text) AND ((jsonb_array_length(checks) >= 1) AND (jsonb_array_length(checks) <= 20)) AND (NOT jsonb_path_exists(checks, '$[*]?(@.type() != "object")'::jsonpath)) AND (NOT jsonb_path_exists(checks, '$[*]?(@."ok".type() != "boolean")'::jsonpath)) AND (NOT jsonb_path_exists(checks, '$[*]?(!(@."code" like_regex "^[A-Z][A-Z_]{1,39}$"))'::jsonpath)) AND ((status = 'failed'::text) OR (NOT jsonb_path_exists(checks, '$[*]?(@."ok" != true)'::jsonpath))))`),
	check("backup_runs_error_ck", sql`((status = 'failed'::text) = (error_code IS NOT NULL)) AND ((error_code IS NULL) OR (error_code = ANY (ARRAY['KEY_MISSING'::text, 'DIR_MISSING'::text, 'COMMAND_MISSING'::text, 'DUMP_FAILED'::text, 'ENCRYPTION_FAILED'::text, 'FILE_MISSING'::text, 'FILE_TAMPERED'::text, 'KEY_MISMATCH'::text, 'RESTORE_FAILED'::text, 'CHECK_FAILED'::text, 'LEASE_EXPIRED'::text, 'QUEUE_EXPIRED'::text, 'WORKER_STOPPED'::text, 'WORKER_LOST'::text, 'SYSTEM_SLEPT'::text])))`),
	check("backup_runs_file_ck", sql`((kind = 'backup'::text) AND (status = 'completed'::text) AND (file_name ~ '^iconweave-[0-9]{8}-[0-9]{6}-[0-9a-f]{8}\.iwbk$'::text) AND (size_bytes > 0) AND (file_sha256 ~ '^[0-9a-f]{64}$'::text) AND (key_fingerprint ~ '^[0-9a-f]{16}$'::text) AND (migrations_count >= 0) AND (tables_count > 0)) OR ((NOT ((kind = 'backup'::text) AND (status = 'completed'::text))) AND (file_name IS NULL) AND (size_bytes IS NULL) AND (file_sha256 IS NULL) AND (key_fingerprint IS NULL) AND (migrations_count IS NULL) AND (tables_count IS NULL))`),
	check("backup_runs_kind_ck", sql`kind = ANY (ARRAY['backup'::text, 'restore_test'::text])`),
	check("backup_runs_order_ck", sql`((started_at IS NULL) OR (started_at >= queued_at)) AND ((finished_at IS NULL) OR (finished_at >= COALESCE(started_at, queued_at)))`),
	check("backup_runs_origin_ck", sql`origin = ANY (ARRAY['manual'::text, 'scheduled'::text])`),
	check("backup_runs_origin_fields_ck", sql`((origin = 'manual'::text) AND (requested_by IS NOT NULL) AND (scheduled_for IS NULL) AND (settings_version_id IS NULL)) OR ((origin = 'scheduled'::text) AND (requested_by IS NULL) AND (scheduled_for IS NOT NULL) AND (settings_version_id IS NOT NULL))`),
	check("backup_runs_removed_ck", sql`(file_removed_at IS NULL) OR ((kind = 'backup'::text) AND (status = 'completed'::text))`),
	check("backup_runs_source_ck", sql`(kind = 'restore_test'::text) = (source_backup_id IS NOT NULL)`),
	check("backup_runs_status_ck", sql`status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text])`),
	check("backup_runs_status_times_ck", sql`((status = 'queued'::text) AND (started_at IS NULL) AND (finished_at IS NULL) AND (lease_until IS NULL)) OR ((status = 'running'::text) AND (started_at IS NOT NULL) AND (finished_at IS NULL) AND (lease_until IS NOT NULL)) OR ((status = 'completed'::text) AND (started_at IS NOT NULL) AND (finished_at IS NOT NULL) AND (lease_until IS NULL)) OR ((status = 'failed'::text) AND (finished_at IS NOT NULL) AND (lease_until IS NULL))`),
]);

export const backupStatus = pgTable("backup_status", {
	organizationId: uuid("organization_id").primaryKey().notNull(),
	configured: boolean().notNull(),
	issues: text().array().default(sql`'{}'::text[]`).notNull(),
	keyFingerprint: text("key_fingerprint"),
	declaredAt: timestamp("declared_at", { withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "backup_status_organization_id_fkey"
		}),
	check("backup_status_configured_ck", sql`configured = (cardinality(issues) = 0)`),
	check("backup_status_fingerprint_ck", sql`(configured AND (key_fingerprint ~ '^[0-9a-f]{16}$'::text)) OR ((NOT configured) AND ((key_fingerprint IS NULL) OR (key_fingerprint ~ '^[0-9a-f]{16}$'::text)))`),
	check("backup_status_issues_ck", sql`issues <@ ARRAY['KEY_MISSING'::text, 'KEY_INVALID'::text, 'DIR_MISSING'::text, 'DIR_NOT_ABSOLUTE'::text, 'DIR_INSIDE_PROJECT'::text, 'DUMP_COMMAND_MISSING'::text, 'RESTORE_COMMAND_MISSING'::text, 'COMMAND_INVALID'::text]`),
]);

export const retentionSettingsVersions = pgTable("retention_settings_versions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	version: integer().notNull(),
	domainEventsDays: integer("domain_events_days").notNull(),
	reason: text(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "retention_settings_versions_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "retention_settings_versions_created_by_fkey"
		}),
	unique("retention_settings_versions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("retention_settings_versions_version_uq").on(table.organizationId, table.version),
	check("retention_settings_versions_version_ck", sql`version >= 1`),
	check("retention_settings_versions_days_ck", sql`(domain_events_days >= 1) AND (domain_events_days <= 365)`),
	check("retention_settings_versions_reason_ck", sql`(reason IS NULL) OR ((btrim(reason) <> ''::text) AND (char_length(reason) <= 500))`),
]);

export const retentionRuns = pgTable("retention_runs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id"),
	origin: text().notNull(),
	status: text().default('queued').notNull(),
	requestedBy: uuid("requested_by"),
	scheduledFor: date("scheduled_for"),
	settingsVersionId: uuid("settings_version_id"),
	queuedAt: timestamp("queued_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	leaseUntil: timestamp("lease_until", { withTimezone: true, mode: 'string' }),
	cutoffAt: timestamp("cutoff_at", { withTimezone: true, mode: 'string' }),
	domainEventsDeleted: integer("domain_events_deleted").default(0).notNull(),
	workerInstancesDeleted: integer("worker_instances_deleted").default(0).notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	domainEventsMaxDeletedId: bigint("domain_events_max_deleted_id", { mode: "number" }),
	moreRemaining: boolean("more_remaining"),
	errorCode: text("error_code"),
	workerInstanceId: uuid("worker_instance_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("retention_runs_active_uq").using("btree", sql`COALESCE(organization_id, '00000000-0000-0000-0000-000000000000'::uuid)`).where(sql`(status = ANY (ARRAY['queued'::text, 'running'::text]))`),
	index("retention_runs_max_deleted_idx").using("btree", table.organizationId.asc().nullsLast().op("int8_ops"), table.domainEventsMaxDeletedId.asc().nullsLast().op("int8_ops")).where(sql`(domain_events_max_deleted_id IS NOT NULL)`),
	index("retention_runs_organization_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.queuedAt.desc().nullsFirst().op("timestamptz_ops")),
	uniqueIndex("retention_runs_scheduled_uq").using("btree", sql`COALESCE(organization_id, '00000000-0000-0000-0000-000000000000'::uuid)`, sql`scheduled_for`).where(sql`(origin = 'scheduled'::text)`),
	index("retention_runs_worker_instance_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'running'::text)`),
	index("retention_runs_worker_instance_ref_idx").using("btree", table.workerInstanceId.asc().nullsLast().op("uuid_ops")).where(sql`(worker_instance_id IS NOT NULL)`),
	foreignKey({
			columns: [table.organizationId, table.settingsVersionId],
			foreignColumns: [retentionSettingsVersions.organizationId, retentionSettingsVersions.id],
			name: "retention_runs_settings_version_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.requestedBy],
			foreignColumns: [users.organizationId, users.id],
			name: "retention_runs_requested_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "retention_runs_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.workerInstanceId],
			foreignColumns: [workerInstances.id],
			name: "retention_runs_worker_instance_id_fkey"
		}),
	check("retention_runs_origin_ck", sql`origin = ANY (ARRAY['scheduled'::text, 'manual'::text])`),
	check("retention_runs_status_ck", sql`status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text])`),
	check("retention_runs_origin_fields_ck", sql`((origin = 'manual'::text) AND (organization_id IS NOT NULL) AND (requested_by IS NOT NULL) AND (scheduled_for IS NULL)) OR ((origin = 'scheduled'::text) AND (requested_by IS NULL) AND (scheduled_for IS NOT NULL))`),
	check("retention_runs_scope_ck", sql`(organization_id IS NULL) = (settings_version_id IS NULL)`),
	check("retention_runs_counts_ck", sql`((domain_events_deleted >= 0) AND (domain_events_deleted <= 200000)) AND ((worker_instances_deleted >= 0) AND (worker_instances_deleted <= 200000)) AND ((organization_id IS NOT NULL) OR (domain_events_deleted = 0)) AND ((organization_id IS NULL) OR (worker_instances_deleted = 0))`),
	check("retention_runs_max_deleted_ck", sql`((domain_events_deleted = 0) = (domain_events_max_deleted_id IS NULL)) AND ((domain_events_max_deleted_id IS NULL) OR (domain_events_max_deleted_id > 0))`),
	check("retention_runs_status_times_ck", sql`((status = 'queued'::text) AND (started_at IS NULL) AND (finished_at IS NULL) AND (lease_until IS NULL) AND (cutoff_at IS NULL)) OR ((status = 'running'::text) AND (started_at IS NOT NULL) AND (finished_at IS NULL) AND (lease_until IS NOT NULL) AND (cutoff_at IS NOT NULL)) OR ((status = 'completed'::text) AND (started_at IS NOT NULL) AND (finished_at IS NOT NULL) AND (lease_until IS NULL) AND (cutoff_at IS NOT NULL)) OR ((status = 'failed'::text) AND (finished_at IS NOT NULL) AND (lease_until IS NULL))`),
	check("retention_runs_order_ck", sql`((started_at IS NULL) OR (started_at >= queued_at)) AND ((finished_at IS NULL) OR (finished_at >= COALESCE(started_at, queued_at)))`),
	check("retention_runs_more_ck", sql`(status = 'completed'::text) = (more_remaining IS NOT NULL)`),
	check("retention_runs_error_ck", sql`((status = 'failed'::text) = (error_code IS NOT NULL)) AND ((error_code IS NULL) OR (error_code = ANY (ARRAY['SETTINGS_MISSING'::text, 'CLEANUP_FAILED'::text, 'LEASE_EXPIRED'::text, 'QUEUE_EXPIRED'::text, 'WORKER_STOPPED'::text, 'WORKER_LOST'::text])))`),
	check("retention_runs_worker_instance_ck", sql`(worker_instance_id IS NULL) OR (started_at IS NOT NULL)`),
]);

export const delegationUses = pgTable("delegation_uses", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	delegationId: uuid("delegation_id"),
	policyVersion: integer("policy_version").notNull(),
	activity: text().notNull(),
	agentKey: text("agent_key").notNull(),
	targetAgentKey: text("target_agent_key").notNull(),
	reportId: uuid("report_id").notNull(),
	agentTaskId: uuid("agent_task_id").notNull(),
	outcome: text().notNull(),
	code: text().notNull(),
	committedCents: integer("committed_cents").notNull(),
	usedAt: timestamp("used_at", { withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	index("delegation_uses_delegation_idx").using("btree", table.organizationId.asc().nullsLast().op("timestamptz_ops"), table.delegationId.asc().nullsLast().op("uuid_ops"), table.usedAt.asc().nullsLast().op("uuid_ops")),
	index("delegation_uses_recent_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.usedAt.desc().nullsFirst().op("uuid_ops"), table.id.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.organizationId, table.agentKey],
			foreignColumns: [agents.organizationId, agents.key],
			name: "delegation_uses_agent_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "delegation_uses_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.policyVersion],
			foreignColumns: [policyVersions.organizationId, policyVersions.version],
			name: "delegation_uses_policy_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.reportId],
			foreignColumns: [agentReports.organizationId, agentReports.id],
			name: "delegation_uses_report_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.targetAgentKey],
			foreignColumns: [agents.organizationId, agents.key],
			name: "delegation_uses_target_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "delegation_uses_task_fkey"
		}),
	unique("delegation_uses_organization_id_id_uq").on(table.id, table.organizationId),
	unique("delegation_uses_task_uq").on(table.organizationId, table.agentTaskId),
	check("delegation_uses_activity_ck", sql`activity = 'task.open'::text`),
	check("delegation_uses_agent_key_ck", sql`agent_key = 'ceo'::text`),
	check("delegation_uses_outcome_ck", sql`((outcome = 'allowed'::text) AND (code = 'DELEGATION_ALLOWED'::text) AND (committed_cents > 0) AND (delegation_id IS NOT NULL)) OR ((outcome = 'denied'::text) AND (committed_cents = 0) AND (code = ANY (ARRAY['EMERGENCY_STOP'::text, 'POLICY_INVALID'::text, 'DELEGATION_MISSING'::text, 'DELEGATION_SUSPENDED'::text, 'DELEGATION_EXPIRED'::text, 'GATE_MISSING'::text, 'AGENT_OUT_OF_SCOPE'::text, 'CHECKS_FAILED'::text, 'STOP_RULE_REACHED'::text, 'DAILY_LIMIT_REACHED'::text, 'TASK_COST_EXCEEDED'::text, 'PLAFOND_EXCEEDED'::text])))`),
]);

export const agentTaskTakeovers = pgTable("agent_task_takeovers", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agentTaskId: uuid("agent_task_id").notNull(),
	delegationUseId: uuid("delegation_use_id").notNull(),
	taskVersion: integer("task_version").notNull(),
	takenBy: uuid("taken_by").notNull(),
	takenAt: timestamp("taken_at", { withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_task_takeovers_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.takenBy],
			foreignColumns: [users.organizationId, users.id],
			name: "agent_task_takeovers_taken_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "agent_task_takeovers_task_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.delegationUseId],
			foreignColumns: [delegationUses.organizationId, delegationUses.id],
			name: "agent_task_takeovers_use_fkey"
		}),
	unique("agent_task_takeovers_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_task_takeovers_task_uq").on(table.organizationId, table.agentTaskId),
]);

export const agentBudgetVersions = pgTable("agent_budget_versions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agentKey: text("agent_key").notNull(),
	version: integer().notNull(),
	monthlyLimitEur: numeric("monthly_limit_eur", { precision: 10, scale:  2 }),
	reason: text().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId, table.createdBy],
			foreignColumns: [users.organizationId, users.id],
			name: "agent_budget_versions_created_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_budget_versions_organization_id_fkey"
		}),
	unique("agent_budget_versions_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_budget_versions_version_uq").on(table.organizationId, table.agentKey, table.version),
	check("agent_budget_versions_agent_key_ck", sql`agent_key = ANY (ARRAY['ceo'::text, 'cfo'::text, 'cmo'::text, 'cto'::text, 'rnd'::text])`),
	check("agent_budget_versions_limit_ck", sql`(monthly_limit_eur IS NULL) OR ((monthly_limit_eur >= (0)::numeric) AND (monthly_limit_eur <= (1000000)::numeric) AND (monthly_limit_eur = round(monthly_limit_eur, 2)))`),
	check("agent_budget_versions_reason_ck", sql`(btrim(reason) <> ''::text) AND (char_length(reason) <= 500)`),
	check("agent_budget_versions_version_ck", sql`version >= 1`),
]);

export const agentTaskNoteAnswers = pgTable("agent_task_note_answers", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	organizationId: uuid("organization_id").notNull(),
	agentTaskId: uuid("agent_task_id").notNull(),
	noteId: uuid("note_id").notNull(),
	reportId: uuid("report_id").notNull(),
	answeredAt: timestamp("answered_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("agent_task_note_answers_report_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.reportId.asc().nullsLast().op("uuid_ops")),
	index("agent_task_note_answers_task_idx").using("btree", table.organizationId.asc().nullsLast().op("uuid_ops"), table.agentTaskId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [organizations.id],
			name: "agent_task_note_answers_organization_id_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.agentTaskId],
			foreignColumns: [agentTasks.organizationId, agentTasks.id],
			name: "agent_task_note_answers_task_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.noteId],
			foreignColumns: [agentTaskNotes.organizationId, agentTaskNotes.id],
			name: "agent_task_note_answers_note_fkey"
		}),
	foreignKey({
			columns: [table.organizationId, table.reportId],
			foreignColumns: [agentReports.organizationId, agentReports.id],
			name: "agent_task_note_answers_report_fkey"
		}),
	unique("agent_task_note_answers_organization_id_id_uq").on(table.id, table.organizationId),
	unique("agent_task_note_answers_note_uq").on(table.organizationId, table.noteId),
]);
