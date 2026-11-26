-- Migrazione 0057: lo stato «stornata» dei documenti (26/11/2026, Sprint 5, puntata 58, Prompt 2). Segue la 0056, che
-- resta com'era.
--
-- La vista `invoice_balances` (0008) ignorava le rate stornate: un documento con l'unica rata stornata non aveva rate
-- valide e risultava «non pagato» con l'intero totale come dovuto e residuo. Ora ha un quarto stato, `reversed`:
--   payment_status 'reversed' se il documento ha almeno una rata non rimossa e tutte le sue rate non rimosse sono
--                  stornate; altrimenti come prima: 'paid', 'partial', 'unpaid' sul numero delle rate valide
--                  (non rimosse, non stornate), e le stornate non contano;
--   due_amount     0 per un documento stornato; altrimenti come prima (somma delle rate valide, senza rate il totale);
--   open_amount    0 per un documento stornato; altrimenti come prima (somma delle rate da pagare, senza rate il totale);
--   paid_amount    somma delle rate pagate valide, come prima (per uno stornato 0).
-- Un documento senza nessuna rata non rimossa resta 'unpaid' con il totale come dovuto e residuo, come prima.
-- Stesse colonne, stessi tipi e stesso ordine: basta `create or replace view`. Nessuna tabella nuova (74), nessuna riga
-- modificata: il saldo si calcola, non si salva.
create or replace view invoice_balances as
select i.id as invoice_id,
       i.organization_id,
       i.direction,
       i.total_amount,
       (case when count(p.id) = 0 then i.total_amount
             when count(p.id) filter (where p.status <> 'reversed') = 0 then 0
             else sum(p.amount) filter (where p.status <> 'reversed') end)::numeric(14,2)   as due_amount,
       coalesce(sum(p.amount) filter (where p.status = 'paid'), 0)::numeric(14,2)            as paid_amount,
       (case when count(p.id) = 0 then i.total_amount
             when count(p.id) filter (where p.status <> 'reversed') = 0 then 0
             else coalesce(sum(p.amount) filter (where p.status = 'not_paid'), 0) end)::numeric(14,2)
                                                                                            as open_amount,
       max(p.paid_on) filter (where p.status = 'paid')                                      as last_paid_on,
       min(p.due_date) filter (where p.status = 'not_paid')                                 as next_due_date,
       case when count(p.id) > 0
             and count(p.id) filter (where p.status <> 'reversed') = 0 then 'reversed'
            when count(p.id) filter (where p.status = 'paid') > 0
             and count(p.id) filter (where p.status = 'not_paid') = 0 then 'paid'
            when count(p.id) filter (where p.status = 'paid') > 0
             and count(p.id) filter (where p.status = 'not_paid') > 0 then 'partial'
            else 'unpaid' end                                                               as payment_status
from invoices i
left join invoice_payments p
       on p.organization_id = i.organization_id
      and p.invoice_id = i.id
      and p.removed_at is null
group by i.id;
