-- Stato di pagamento calcolato dalle rate, non dal totale lordo.
--
-- Con la ritenuta d'acconto o lo split payment il dovuto è minore del totale della fattura: la vista precedente
-- confrontava il pagato con total_amount e segnava "parziale" una fattura saldata. Ora contano solo le rate
-- valide (non rimosse da Fatture in Cloud, non stornate):
--   paid_amount    somma delle rate pagate
--   open_amount    somma delle rate da pagare; senza rate valide, il totale
--   due_amount     somma delle rate valide; senza rate valide, il totale
--   payment_status 'paid' con almeno una rata pagata e nessuna da pagare, 'partial' con almeno una per tipo,
--                  altrimenti 'unpaid'. Si decide sul numero di rate, non sugli importi: una rata a importo zero
--                  non inganna.
-- Nessuna colonna nuova su invoices: il dovuto non si salva, si calcola. Le note di credito seguono la stessa
-- regola e non si compensano con le fatture.
-- Le colonne cambiano, e create or replace view può solo aggiungerne in coda: la vista si elimina e si ricrea.
drop view invoice_balances;
--> statement-breakpoint
create view invoice_balances as
select i.id as invoice_id,
       i.organization_id,
       i.direction,
       i.total_amount,
       (case when count(p.id) = 0 then i.total_amount
             else sum(p.amount) end)::numeric(14,2)                                         as due_amount,
       coalesce(sum(p.amount) filter (where p.status = 'paid'), 0)::numeric(14,2)            as paid_amount,
       (case when count(p.id) = 0 then i.total_amount
             else coalesce(sum(p.amount) filter (where p.status = 'not_paid'), 0) end)::numeric(14,2)
                                                                                            as open_amount,
       max(p.paid_on) filter (where p.status = 'paid')                                      as last_paid_on,
       min(p.due_date) filter (where p.status = 'not_paid')                                 as next_due_date,
       case when count(p.id) filter (where p.status = 'paid') > 0
             and count(p.id) filter (where p.status = 'not_paid') = 0 then 'paid'
            when count(p.id) filter (where p.status = 'paid') > 0
             and count(p.id) filter (where p.status = 'not_paid') > 0 then 'partial'
            else 'unpaid' end                                                               as payment_status
from invoices i
left join invoice_payments p
       on p.organization_id = i.organization_id
      and p.invoice_id = i.id
      and p.removed_at is null
      and p.status <> 'reversed'
group by i.id;
