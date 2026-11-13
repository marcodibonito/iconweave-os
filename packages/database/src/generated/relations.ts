import { relations } from "drizzle-orm/relations";
import { organizations, users, suppliers, clients, clientContacts, leads, opportunities, proposals, contracts, subscriptions, invoices, invoicePayments, commissionAgreements, commissions, commissionPayments, deadlines, taxPayments, ownerSessions, ownerTotpState, ownerLoginFailures, commissionPaymentItems } from "./schema.js";

export const usersRelations = relations(users, ({one, many}) => ({
	organization: one(organizations, {
		fields: [users.organizationId],
		references: [organizations.id]
	}),
	commissionPayments: many(commissionPayments),
	deadlines_ownerUserId: many(deadlines, {
		relationName: "deadlines_ownerUserId_users_id"
	}),
	deadlines_closedBy: many(deadlines, {
		relationName: "deadlines_closedBy_users_id"
	}),
	taxPayments: many(taxPayments),
	ownerSessions: many(ownerSessions),
	ownerTotpStates: many(ownerTotpState),
	ownerLoginFailures: many(ownerLoginFailures),
}));

export const organizationsRelations = relations(organizations, ({many}) => ({
	users: many(users),
	suppliers: many(suppliers),
	clients: many(clients),
	clientContacts: many(clientContacts),
	leads: many(leads),
	opportunities: many(opportunities),
	proposals: many(proposals),
	contracts: many(contracts),
	subscriptions: many(subscriptions),
	invoices: many(invoices),
	invoicePayments: many(invoicePayments),
	commissionAgreements: many(commissionAgreements),
	commissions: many(commissions),
	commissionPayments: many(commissionPayments),
	deadlines: many(deadlines),
	taxPayments: many(taxPayments),
	ownerSessions: many(ownerSessions),
	ownerTotpStates: many(ownerTotpState),
	ownerLoginFailures: many(ownerLoginFailures),
}));

export const suppliersRelations = relations(suppliers, ({one, many}) => ({
	organization: one(organizations, {
		fields: [suppliers.organizationId],
		references: [organizations.id]
	}),
	opportunities: many(opportunities),
	subscriptions: many(subscriptions),
	invoices: many(invoices),
	commissionAgreements: many(commissionAgreements),
	commissions: many(commissions),
	commissionPayments: many(commissionPayments),
}));

export const clientsRelations = relations(clients, ({one, many}) => ({
	organization: one(organizations, {
		fields: [clients.organizationId],
		references: [organizations.id]
	}),
	clientContacts: many(clientContacts),
	leads: many(leads),
	opportunities: many(opportunities),
	contracts: many(contracts),
	subscriptions: many(subscriptions),
	invoices: many(invoices),
	commissionAgreements: many(commissionAgreements),
}));

export const clientContactsRelations = relations(clientContacts, ({one}) => ({
	organization: one(organizations, {
		fields: [clientContacts.organizationId],
		references: [organizations.id]
	}),
	client: one(clients, {
		fields: [clientContacts.clientId],
		references: [clients.id]
	}),
}));

export const leadsRelations = relations(leads, ({one, many}) => ({
	organization: one(organizations, {
		fields: [leads.organizationId],
		references: [organizations.id]
	}),
	client: one(clients, {
		fields: [leads.clientId],
		references: [clients.id]
	}),
	opportunities: many(opportunities),
}));

export const opportunitiesRelations = relations(opportunities, ({one, many}) => ({
	organization: one(organizations, {
		fields: [opportunities.organizationId],
		references: [organizations.id]
	}),
	client: one(clients, {
		fields: [opportunities.clientId],
		references: [clients.id]
	}),
	lead: one(leads, {
		fields: [opportunities.leadId],
		references: [leads.id]
	}),
	supplier: one(suppliers, {
		fields: [opportunities.salesAgentId],
		references: [suppliers.id]
	}),
	proposals: many(proposals),
}));

export const proposalsRelations = relations(proposals, ({one, many}) => ({
	organization: one(organizations, {
		fields: [proposals.organizationId],
		references: [organizations.id]
	}),
	opportunity: one(opportunities, {
		fields: [proposals.opportunityId],
		references: [opportunities.id]
	}),
	contracts: many(contracts),
}));

export const contractsRelations = relations(contracts, ({one, many}) => ({
	organization: one(organizations, {
		fields: [contracts.organizationId],
		references: [organizations.id]
	}),
	client: one(clients, {
		fields: [contracts.clientId],
		references: [clients.id]
	}),
	proposal: one(proposals, {
		fields: [contracts.proposalId],
		references: [proposals.id]
	}),
	subscriptions: many(subscriptions),
	invoices: many(invoices),
	commissionAgreements: many(commissionAgreements),
	commissions: many(commissions),
}));

export const subscriptionsRelations = relations(subscriptions, ({one, many}) => ({
	organization: one(organizations, {
		fields: [subscriptions.organizationId],
		references: [organizations.id]
	}),
	client: one(clients, {
		fields: [subscriptions.clientId],
		references: [clients.id]
	}),
	supplier: one(suppliers, {
		fields: [subscriptions.supplierId],
		references: [suppliers.id]
	}),
	contract: one(contracts, {
		fields: [subscriptions.contractId],
		references: [contracts.id]
	}),
	invoices: many(invoices),
	commissionAgreements: many(commissionAgreements),
}));

export const invoicesRelations = relations(invoices, ({one, many}) => ({
	contract: one(contracts, {
		fields: [invoices.contractId],
		references: [contracts.id]
	}),
	subscription: one(subscriptions, {
		fields: [invoices.subscriptionId],
		references: [subscriptions.id]
	}),
	organization: one(organizations, {
		fields: [invoices.organizationId],
		references: [organizations.id]
	}),
	client: one(clients, {
		fields: [invoices.clientId],
		references: [clients.id]
	}),
	supplier: one(suppliers, {
		fields: [invoices.supplierId],
		references: [suppliers.id]
	}),
	invoicePayments: many(invoicePayments),
	commissions: many(commissions),
	commissionPayments: many(commissionPayments),
}));

export const invoicePaymentsRelations = relations(invoicePayments, ({one, many}) => ({
	organization: one(organizations, {
		fields: [invoicePayments.organizationId],
		references: [organizations.id]
	}),
	invoice: one(invoices, {
		fields: [invoicePayments.invoiceId],
		references: [invoices.id]
	}),
	commissions: many(commissions),
	commissionPayments: many(commissionPayments),
}));

export const commissionAgreementsRelations = relations(commissionAgreements, ({one, many}) => ({
	organization: one(organizations, {
		fields: [commissionAgreements.organizationId],
		references: [organizations.id]
	}),
	supplier: one(suppliers, {
		fields: [commissionAgreements.supplierId],
		references: [suppliers.id]
	}),
	contract: one(contracts, {
		fields: [commissionAgreements.contractId],
		references: [contracts.id]
	}),
	subscription: one(subscriptions, {
		fields: [commissionAgreements.subscriptionId],
		references: [subscriptions.id]
	}),
	client: one(clients, {
		fields: [commissionAgreements.clientId],
		references: [clients.id]
	}),
	commissions: many(commissions),
}));

export const commissionsRelations = relations(commissions, ({one, many}) => ({
	organization: one(organizations, {
		fields: [commissions.organizationId],
		references: [organizations.id]
	}),
	commissionAgreement: one(commissionAgreements, {
		fields: [commissions.agreementId],
		references: [commissionAgreements.id]
	}),
	supplier: one(suppliers, {
		fields: [commissions.supplierId],
		references: [suppliers.id]
	}),
	commission: one(commissions, {
		fields: [commissions.reversesId],
		references: [commissions.id],
		relationName: "commissions_reversesId_commissions_id"
	}),
	commissions: many(commissions, {
		relationName: "commissions_reversesId_commissions_id"
	}),
	invoice: one(invoices, {
		fields: [commissions.invoiceId],
		references: [invoices.id]
	}),
	invoicePayment: one(invoicePayments, {
		fields: [commissions.invoicePaymentId],
		references: [invoicePayments.id]
	}),
	contract: one(contracts, {
		fields: [commissions.contractId],
		references: [contracts.id]
	}),
	commissionPaymentItems: many(commissionPaymentItems),
}));

export const commissionPaymentsRelations = relations(commissionPayments, ({one, many}) => ({
	organization: one(organizations, {
		fields: [commissionPayments.organizationId],
		references: [organizations.id]
	}),
	supplier: one(suppliers, {
		fields: [commissionPayments.supplierId],
		references: [suppliers.id]
	}),
	invoice: one(invoices, {
		fields: [commissionPayments.supplierInvoiceId],
		references: [invoices.id]
	}),
	invoicePayment: one(invoicePayments, {
		fields: [commissionPayments.invoicePaymentId],
		references: [invoicePayments.id]
	}),
	user: one(users, {
		fields: [commissionPayments.confirmedBy],
		references: [users.id]
	}),
	commissionPaymentItems: many(commissionPaymentItems),
}));

export const deadlinesRelations = relations(deadlines, ({one}) => ({
	organization: one(organizations, {
		fields: [deadlines.organizationId],
		references: [organizations.id]
	}),
	user_ownerUserId: one(users, {
		fields: [deadlines.ownerUserId],
		references: [users.id],
		relationName: "deadlines_ownerUserId_users_id"
	}),
	user_closedBy: one(users, {
		fields: [deadlines.closedBy],
		references: [users.id],
		relationName: "deadlines_closedBy_users_id"
	}),
}));

export const taxPaymentsRelations = relations(taxPayments, ({one}) => ({
	organization: one(organizations, {
		fields: [taxPayments.organizationId],
		references: [organizations.id]
	}),
	user: one(users, {
		fields: [taxPayments.confirmedBy],
		references: [users.id]
	}),
}));

export const ownerSessionsRelations = relations(ownerSessions, ({one, many}) => ({
	organization: one(organizations, {
		fields: [ownerSessions.organizationId],
		references: [organizations.id]
	}),
	user: one(users, {
		fields: [ownerSessions.userId],
		references: [users.id]
	}),
	ownerLoginFailures: many(ownerLoginFailures),
}));

export const ownerTotpStateRelations = relations(ownerTotpState, ({one}) => ({
	user: one(users, {
		fields: [ownerTotpState.userId],
		references: [users.id]
	}),
	organization: one(organizations, {
		fields: [ownerTotpState.organizationId],
		references: [organizations.id]
	}),
}));

export const ownerLoginFailuresRelations = relations(ownerLoginFailures, ({one}) => ({
	organization: one(organizations, {
		fields: [ownerLoginFailures.organizationId],
		references: [organizations.id]
	}),
	user: one(users, {
		fields: [ownerLoginFailures.userId],
		references: [users.id]
	}),
	ownerSession: one(ownerSessions, {
		fields: [ownerLoginFailures.sessionId],
		references: [ownerSessions.id]
	}),
}));

export const commissionPaymentItemsRelations = relations(commissionPaymentItems, ({one}) => ({
	commissionPayment: one(commissionPayments, {
		fields: [commissionPaymentItems.paymentId],
		references: [commissionPayments.id]
	}),
	commission: one(commissions, {
		fields: [commissionPaymentItems.commissionId],
		references: [commissions.id]
	}),
}));