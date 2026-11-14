# Proposta: tracciati PostgreSQL e schemi Markdown per Contabile, CRM e scadenzario

Stato: **realizzata il 13 novembre 2026** in `packages/database`, su indicazione del proprietario di avviare lo
sviluppo. L'SQL di questo documento è stato eseguito senza modifiche, cambiando solo l'ordine delle tabelle. Da qui
in poi fanno fede le migrazioni; le scelte elencate nella sezione 9 restano rivedibili.
Riferimenti: baseline v3.2, sezioni 9, 10, 20 e 36; punti aperti C01–C10 in `docs/DECISIONI.md`.

Copre le voci 1–8 dell'area Contabile: clienti, contratti, servizi in abbonamento, fatture emesse e ricevute,
provvigioni, CRM e scadenze. Il calendario (voce 9) è una vista su Google Calendar scritta dal sistema; dalla
migrazione 0011 il collegamento scadenza ↔ evento sta in `calendar_event_links` (vedi l'aggiornamento più sotto), non
più nel riferimento `deadlines.calendar_event_ref` della prima stesura.

## Aggiornamento del 13 novembre 2026: migrazione 0003

L'SQL riportato più sotto è quello della prima stesura. La migrazione `0003_isolamento_aziende.sql` ha poi aggiunto,
su decisione presa in revisione:

- **Isolamento tra aziende nel database**: ogni tabella riferita ha un vincolo di unicità `(organization_id, id)` e
  ogni riferimento tra tabelle è una chiave esterna composta `(organization_id, <colonna>_id)`. Un record non può
  puntare a un record di un'altra azienda. `commission_payment_items` ha ricevuto la colonna `organization_id`.
- **Un solo referente principale per cliente** (indice unico parziale).
- **Stati coerenti**: un lead convertito ha il cliente, un lead scartato ha il motivo, una trattativa persa ha il
  motivo.
- **Partita IVA del fornitore unica** dentro l'azienda, come per i clienti.

La migrazione `0004_scadenze_generate.sql` ha poi cambiato lo scadenzario: l'indice che impedisce i doppioni
(`deadlines_origin_uq`) non conta più le scadenze annullate, così una data riportata al valore iniziale non va in
errore; in più tabella e identificativo di origine vanno indicati insieme, una scadenza manuale non ha origine e
l'evidenza di chiusura non può essere vuota.

La migrazione `0011_calendario.sql` porta le scadenze su Google Calendar, in un solo verso (lo scadenzario fa fede):

- **`deadlines.calendar_event_ref` tolta** (mai usata, sempre vuota: la migrazione si ferma se contiene dati) e
  sostituita da **`calendar_event_links`**, una riga per scadenza: identificativo dell'evento derivato dalla scadenza
  (base32hex, unico per azienda), ultimo stato scritto con esito certo (`present` o `absent`, con l'impronta del
  contenuto e l'istante), numero dell'ultima azione logica (non torna indietro), azione in volo del ledger
  (`pending_action_id`), ultima riga del ledger e ultima sincronizzazione, modifica manuale ripristinata (`moved`,
  `modified`, `deleted`, `reappeared`), errore. Stati `pending`, `synced`, `restored`, `uncertain` (esito incerto:
  l'azione in volo resta registrata), `error` (con il codice). Scadenza ed evento non cambiano, nessuna cancellazione,
  chiavi esterne composte verso `deadlines`, `external_action_ledger` e `calendar_sync_runs`.
- **`calendar_sync_runs`**: registro delle sincronizzazioni (a mano, pianificata, dopo un'importazione, ripresa dopo il
  tetto di scritture), con la stessa impostazione di `mail_runs`: nasce in coda, transizioni imposte, una sola in
  corso per azienda, esito con codice e messaggio, conteggi e avvisi, nessuna cancellazione.
- `deadlines` riceve l'unicità `(organization_id, id)` per le chiavi esterne composte. 32 tabelle.

La migrazione `0009_provvigioni.sql` ha reso utilizzabili le tabelle della sezione 6:

- **Accordi**: percentuale tra 0 (escluso) e 100, importo fisso positivo, `valid_to` non prima di `valid_from`, un
  accordo `ended` ha `valid_to`. Due accordi dello stesso agente sullo stesso oggetto e con la stessa base non si
  sovrappongono nel tempo (vincolo di esclusione, estensione `btree_gist`). Un accordo chiuso non cambia più; dopo la
  prima riga di provvigione si può modificare solo la data di fine. Nessuna cancellazione.
- **Esami delle note di credito** (`commission_credit_note_reviews`, tabella nuova): uno per nota di credito emessa,
  nato `open` sulla nota di credito dello stesso cliente, chiuso una sola volta come `reversed` o `no_effect` (con
  motivo obbligatorio), da un utente.
- **Righe di provvigione**: nuove colonne `credit_note_review_id` (ogni storno nasce da un esame), `anomaly_code` e
  `anomaly_since` (fatto di origine invalidato: solo segnalazione), `payable_declared_by` e `payable_declared_at`
  (liquidabilità dichiarata a mano sul valore del contratto). Maturazioni positive, storni negativi, origine coerente
  con il tipo; una sola maturazione per accordo e contratto; l'indice `commissions_reversal_uq` lascia il posto a uno
  storno per esame e riga, così una riga si può stornare più volte entro il residuo. Importi e origine non cambiano;
  transizioni ammesse solo `accrued → payable`, `payable → accrued` (senza pagamenti) e `payable → paid`. Nessuna
  cancellazione.
- **Pagamenti**: prova non vuota, pagamenti e voci in sola aggiunta, somma delle voci uguale all'importo controllata
  a fine transazione (vincolo differito). `invoice_payment_id` resta inutilizzato.

Maturato, pagato e residuo non sono una vista: li sommano le interrogazioni dell'API e del ricalcolo
(`packages/database/src/commissions.ts`) dalle righe e dalle voci di pagamento.

La migrazione `0010_posta.sql` ha preparato la lettura della posta in sola lettura (passo 7):

- **F24 in bozza senza importo o scadenza**: `tax_payments.due_on` e `amount` accettano il vuoto, ma solo in `draft`
  (`tax_payments_complete_ck`): una bozza da email porta importo e scadenza solo se letti con certezza dal PDF, il
  proprietario li completa e la conferma li richiede. Una bozza non genera scadenze. Per un PDF non scaricato
  (troppo grande o senza contenuto a parte) manca l'impronta: i doppioni li impedisce
  `tax_payments_email_document_uq` (azienda, messaggio, nome del file); con l'impronta resta `tax_payments_source_uq`.
  Del PDF restano solo impronta SHA-256, nome del file e identificativo del messaggio, mai il contenuto.
- **Registro delle letture** (`mail_runs`, tabella nuova, distinta da `import_runs`): una riga per lettura e per scopo
  (`leads` dell'agente `cmo`, `f24` dell'agente `cfo`), con finestra, limite superiore e cursore (tetto per
  esecuzione), conteggi e avvisi; una sola in corso per azienda e scopo; nasce in coda, transizioni imposte da
  trigger, nessuna cancellazione.
- **Candidati lead** (`mail_lead_candidates`, tabella nuova): mittente (nome e indirizzo), oggetto, data, identificativi
  del messaggio e della conversazione, estratto di al massimo 200 caratteri in testo semplice, senza caratteri di
  controllo; nessun corpo, nessun allegato. Uno per messaggio e azienda; nasce `pending` e cambia una volta sola, con
  la decisione del proprietario: `accepted` (con il lead nato nella stessa transazione) o `discarded` (motivo
  facoltativo). I dati del messaggio non cambiano; nessuna cancellazione. Dei messaggi scartati dalle regole non resta
  nulla, se non il conteggio nel registro.

Rispetto alla sezione 7, i «mittenti autorizzati» per gli F24 non sono ancora stati realizzati: la lettura considera
ogni messaggio in arrivo con un PDF «f24», e la protezione resta la conferma del proprietario.

Fanno fede le migrazioni in `packages/database/drizzle/`.

## 1. Regole comuni a tutte le tabelle

- **Chiave**: `id uuid primary key default gen_random_uuid()`.
- **Azienda**: `organization_id uuid not null references organizations(id)` su ogni tabella, anche con una sola
  azienda. Ogni vincolo di unicità include `organization_id`.
- **Tempi**: `created_at` e `updated_at` di tipo `timestamptz`; le date contabili sono `date`.
- **Importi**: `numeric(14,2)`, mai `float`; valuta in `currency char(3) not null default 'EUR'`.
- **Stati**: colonne `text` con vincolo `check`, più semplici da far evolvere con le migrazioni rispetto ai tipi enum.
- **Niente cancellazioni**: i record contabili non si eliminano; si chiudono, si annullano o si stornano con una riga
  collegata.
- **Niente coordinate bancarie**: nessun IBAN. Incassi e pagamenti sulle fatture si leggono da Fatture in Cloud;
  disporre un pagamento resta del proprietario, fuori dal sistema (L3).

Le tabelle `organizations` e `users` sono date per esistenti (baseline, sezione 9).

## 2. Schema d'insieme

```mermaid
erDiagram
    clients ||--o{ client_contacts : ha
    clients ||--o{ leads : "nasce da"
    clients ||--o{ opportunities : ha
    opportunities ||--o{ proposals : "versioni"
    clients ||--o{ contracts : firma
    proposals |o--o{ contracts : origina
    contracts ||--o{ subscriptions : prevede
    clients ||--o{ invoices : "emesse a"
    suppliers ||--o{ invoices : "ricevute da"
    invoices ||--o{ invoice_payments : "incassi e pagamenti"
    suppliers ||--o{ commission_agreements : ha
    commission_agreements ||--o{ commissions : genera
    invoices |o--o{ commissions : origina
    suppliers ||--o{ commission_payments : riceve
    commission_payments ||--|{ commission_payment_items : copre
    commissions ||--o{ commission_payment_items : "pagata da"
    deadlines }o--|| organizations : appartiene
```

## 3. Clienti e CRM

```sql
create table clients (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  kind            text not null check (kind in ('company', 'person')),
  name            text not null,
  vat_number      text,                       -- partita IVA
  tax_code        text,                       -- codice fiscale
  sdi_code        text,                       -- codice destinatario
  pec             text,
  email           text,
  phone           text,
  address         text,
  city            text,
  province        text,
  postal_code     text,
  country         char(2) not null default 'IT',
  status          text not null default 'prospect'
                  check (status in ('prospect', 'active', 'inactive')),
  fic_client_id   text,                       -- identificativo in Fatture in Cloud
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index clients_vat_uq on clients (organization_id, vat_number) where vat_number is not null;
create unique index clients_fic_uq on clients (organization_id, fic_client_id) where fic_client_id is not null;

create table client_contacts (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  client_id       uuid not null references clients(id),
  full_name       text not null,
  role            text,
  email           text,
  phone           text,
  is_primary      boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table leads (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  source           text not null check (source in ('site_form', 'email', 'referral', 'manual')),
  source_ref       text,                      -- id del messaggio o dell'invio del form, per la deduplica
  received_at      timestamptz not null,
  contact_name     text,
  company_name     text,
  email            text,
  phone            text,
  message          text,
  legal_basis      text not null,             -- base del contatto (sezione 17)
  status           text not null default 'new'
                   check (status in ('new', 'qualifying', 'qualified', 'discarded', 'converted')),
  discarded_reason text,
  client_id        uuid references clients(id),   -- valorizzato alla conversione
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index leads_source_uq on leads (organization_id, source, source_ref) where source_ref is not null;

create table opportunities (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  client_id           uuid not null references clients(id),
  lead_id             uuid references leads(id),
  sales_agent_id      uuid references suppliers(id),   -- agente umano, se c'è
  title               text not null,
  stage               text not null default 'open'
                      check (stage in ('open', 'proposal', 'won', 'lost')),
  estimated_value     numeric(14,2),
  currency            char(3) not null default 'EUR',
  expected_close_date date,
  lost_reason         text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table proposals (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  opportunity_id      uuid not null references opportunities(id),
  version             integer not null,
  status              text not null default 'draft'
                      check (status in ('draft', 'pending_approval', 'approved', 'sent',
                                        'accepted', 'rejected', 'expired')),
  amount              numeric(14,2) not null,
  currency            char(3) not null default 'EUR',
  valid_until         date,
  payload_hash        text,                   -- hash del contenuto approvato (consenso L2)
  approval_request_id uuid,                   -- collegamento al consenso
  document_ref        text,                   -- posizione del documento
  sent_at             timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (opportunity_id, version)
);
```

Ogni modifica a una proposta già approvata crea una nuova versione: la riga approvata non si riscrive.

## 4. Contratti e servizi in abbonamento

```sql
create table contracts (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  client_id           uuid not null references clients(id),
  proposal_id         uuid references proposals(id),
  code                text not null,          -- numero interno del contratto
  title               text not null,
  kind                text not null check (kind in ('one_off', 'recurring')),
  status              text not null default 'draft'
                      check (status in ('draft', 'active', 'suspended', 'terminated', 'expired')),
  signed_on           date,
  starts_on           date,
  ends_on             date,
  auto_renew          boolean not null default false,
  renewal_notice_days integer,                -- giorni di preavviso per la disdetta
  total_amount        numeric(14,2),
  currency            char(3) not null default 'EUR',
  document_ref        text,                   -- documento firmato (Drive)
  document_checksum   text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (organization_id, code)
);

create table subscriptions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  direction       text not null check (direction in ('sold', 'purchased')),
  client_id       uuid references clients(id),      -- se venduto a un cliente
  supplier_id     uuid references suppliers(id),    -- se acquistato da un fornitore
  contract_id     uuid references contracts(id),    -- obbligatorio solo per i venduti
  service_name    text not null,
  period          text not null check (period in ('monthly', 'quarterly', 'semiannual', 'yearly')),
  amount          numeric(14,2) not null,     -- canone per periodo, IVA esclusa
  currency        char(3) not null default 'EUR',
  starts_on       date not null,
  next_renewal_on date not null,
  auto_renew          boolean not null default true,
  renewal_notice_days integer,                      -- giorni di preavviso per la disdetta
  status          text not null default 'active'
                  check (status in ('active', 'suspended', 'cancelled')),
  cancelled_on    date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check ((direction = 'sold'      and client_id   is not null and contract_id is not null and supplier_id is null)
      or (direction = 'purchased' and supplier_id is not null and client_id   is null))
);
create index subscriptions_renewal_idx on subscriptions (organization_id, direction, status, next_renewal_on);
```

Indicazione del proprietario (13 novembre 2026): gli abbonamenti sono anche quelli **acquistati dai fornitori**, per
esempio Fatture in Cloud con canone annuale. La stessa tabella li tiene entrambi, distinti da `direction`: quelli
venduti hanno cliente e contratto, quelli acquistati hanno il fornitore. Il rinnovo di entrambi genera una scadenza;
per quelli acquistati la scadenza serve a decidere in tempo se rinnovare o disdire, tenendo conto del preavviso. Le
fatture ricevute si collegano all'abbonamento acquistato con `subscription_id`, così il costo ricorrente è
ricostruibile. Disdire o rinnovare un abbonamento resta una decisione del proprietario.

## 5. Fornitori e fatture

Gli agenti umani di vendita sono fornitori con `kind = 'sales_agent'`. Le fatture sono una copia in sola lettura di
ciò che sta in Fatture in Cloud: il sistema le importa, non le crea.

```sql
create table suppliers (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  kind            text not null check (kind in ('supplier', 'sales_agent')),
  name            text not null,
  vat_number      text,
  tax_code        text,
  email           text,
  phone           text,
  status          text not null default 'active' check (status in ('active', 'inactive')),
  fic_supplier_id text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index suppliers_fic_uq on suppliers (organization_id, fic_supplier_id)
  where fic_supplier_id is not null;

create table invoices (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  direction       text not null check (direction in ('issued', 'received')),
  document_type   text not null default 'invoice'
                  check (document_type in ('invoice', 'credit_note')),
  fic_document_id text not null,              -- identificativo remoto, base della deduplica
  number          text not null,
  issue_date      date not null,
  client_id       uuid references clients(id),
  supplier_id     uuid references suppliers(id),
  net_amount      numeric(14,2) not null,
  vat_amount      numeric(14,2) not null,
  total_amount    numeric(14,2) not null,
  currency        char(3) not null default 'EUR',
  due_date        date,
  contract_id     uuid references contracts(id),
  subscription_id uuid references subscriptions(id),
  source_hash     text not null,              -- hash del documento importato
  imported_at     timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, fic_document_id),
  check ((direction = 'issued'   and client_id   is not null and supplier_id is null)
      or (direction = 'received' and supplier_id is not null and client_id   is null))
);
create index invoices_due_idx on invoices (organization_id, direction, due_date);
```

Una sola tabella per emesse e ricevute, distinte da `direction`: stessi campi, stesse regole di importazione.

### Pagamenti sulle fatture

Decisione del proprietario (13 novembre 2026): vanno gestiti sia gli incassi dei clienti sulle fatture emesse sia i
pagamenti fatti ai fornitori sulle fatture ricevute, e **si leggono da Fatture in Cloud**. Come le fatture, sono una
copia in sola lettura: si registrano là, qui si importano.

```sql
create table invoice_payments (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  invoice_id      uuid not null references invoices(id),
  fic_payment_id  text not null,                 -- identificativo remoto, base della deduplica
  due_date        date,                          -- scadenza della rata
  amount          numeric(14,2) not null,
  currency        char(3) not null default 'EUR',
  status          text not null check (status in ('not_paid', 'paid', 'reversed')),
  paid_on         date,                          -- valorizzata quando la rata è pagata
  method          text,                          -- come indicato in Fatture in Cloud
  source_hash     text not null,                 -- hash del dato importato
  imported_at     timestamptz not null default now(),
  removed_at      timestamptz,                   -- non più presente in Fatture in Cloud
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, fic_payment_id),
  check (status <> 'paid' or paid_on is not null)
);
create index invoice_payments_invoice_idx on invoice_payments (invoice_id);
create index invoice_payments_due_idx on invoice_payments (organization_id, status, due_date);

-- stato di pagamento calcolato dalle rate valide, mai salvato (migrazione 0008)
create view invoice_balances as
select i.id as invoice_id,
       i.organization_id,
       i.direction,
       i.total_amount,
       case when count(p.id) = 0 then i.total_amount else sum(p.amount) end                 as due_amount,
       coalesce(sum(p.amount) filter (where p.status = 'paid'), 0)                         as paid_amount,
       case when count(p.id) = 0 then i.total_amount
            else coalesce(sum(p.amount) filter (where p.status = 'not_paid'), 0) end       as open_amount,
       max(p.paid_on) filter (where p.status = 'paid')                                     as last_paid_on,
       min(p.due_date) filter (where p.status = 'not_paid')                                as next_due_date,
       case when count(p.id) filter (where p.status = 'paid') > 0
             and count(p.id) filter (where p.status = 'not_paid') = 0 then 'paid'
            when count(p.id) filter (where p.status = 'paid') > 0
             and count(p.id) filter (where p.status = 'not_paid') > 0 then 'partial'
            else 'unpaid' end                                                              as payment_status
from invoices i
left join invoice_payments p on p.organization_id = i.organization_id and p.invoice_id = i.id
                            and p.removed_at is null and p.status <> 'reversed'
group by i.id;
```

Lo stato non si confronta con il totale lordo: con la ritenuta d'acconto o lo split payment il dovuto è minore del
totale, e una fattura saldata risulterebbe parziale. Contano solo le rate valide (non rimosse, non stornate); lo stato
si decide sul numero di rate pagate e da pagare, non sugli importi, così una rata a importo zero non inganna. Senza
rate valide la fattura è non pagata, con dovuto e residuo pari al totale. Il dovuto (`due_amount`) non è una colonna
di `invoices`: si calcola. Gli importi della vista hanno sempre due decimali. Le note di credito seguono la stessa
regola con importi positivi, come li manda Fatture in Cloud, e non si compensano con le fatture.

La stessa tabella serve i due casi: se la fattura è emessa la riga è un incasso, se è ricevuta è un pagamento
nostro. Ogni riga è una rata, pagata o ancora da pagare: così la tabella copre anche le fatture con più scadenze.
Il sistema non scrive mai in Fatture in Cloud e non esegue pagamenti. Una riga che sparisce da Fatture in Cloud non
viene cancellata: riceve una data in `removed_at` ed esce dai calcoli.

Verificato sulla documentazione ufficiale di Fatture in Cloud il 13 novembre 2026, non ancora provato sull'account
reale:

- Ogni fattura, emessa o ricevuta, ha un elenco `payments_list`. Ogni voce ha `id`, `amount`, `due_date`,
  `paid_date` (solo se pagata), `status` e il conto di pagamento. Gli stati sono `not_paid`, `paid` e `reversed`:
  gli stessi di `invoice_payments.status`.
- `payments_list` arriva solo chiedendo i dati completi del documento (`fieldset=detailed`).
- Gli elenchi sono paginati, al massimo 100 documenti per pagina, con ordinamento e filtro.
- Gli importi arrivano come numeri: vanno convertiti in decimali esatti all'importazione.
- Limiti: 300 richieste ogni 5 minuti e 1.000 all'ora per azienda, 40.000 al mese. Oltre il limite l'API risponde
  con l'attesa da rispettare.
- Accesso: per un'applicazione privata basta un token creato a mano dall'account, con i soli permessi di lettura
  scelti dal proprietario. Il token non scade e si può revocare. Per il SaaS servirà invece OAuth.
- Permessi di lettura necessari: fatture emesse, note di credito emesse, documenti ricevuti, clienti, fornitori.

Resta da provare sull'account reale: che l'`id` di una rata resti lo stesso quando la fattura viene modificata, e
se esiste un filtro per leggere solo i documenti cambiati dall'ultima importazione.

Effetti sulle altre parti:

- **Scadenzario**: la scadenza di incasso o di pagamento di una fattura si chiude quando `open_amount` arriva a zero,
  e l'evidenza è la rata risultata pagata in Fatture in Cloud. Le rate non pagate generano le scadenze.
- **Provvigioni sull'incassato**: con `base = 'collected'` la provvigione matura su ogni incasso, in proporzione.
  Per questo `commissions` porta anche `invoice_payment_id`.
- **Pagamento delle provvigioni**: se l'agente emette un documento, il suo pagamento è un movimento su quella
  fattura ricevuta; `commission_payments` lo richiama per dire quali righe di maturato copre.

## 6. Provvigioni

```sql
create table commission_agreements (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  supplier_id     uuid not null references suppliers(id),   -- l'agente
  scope           text not null check (scope in ('contract', 'subscription', 'client_invoices')),
  contract_id     uuid references contracts(id),
  subscription_id uuid references subscriptions(id),
  client_id       uuid references clients(id),
  base            text not null check (base in ('contract_value', 'invoiced', 'collected')),
  rate_percent    numeric(5,2),
  fixed_amount    numeric(14,2),
  currency        char(3) not null default 'EUR',
  valid_from      date not null,
  valid_to        date,
  status          text not null default 'active' check (status in ('active', 'ended')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check ((rate_percent is not null) <> (fixed_amount is not null)),
  check ((scope = 'contract'        and contract_id     is not null)
      or (scope = 'subscription'    and subscription_id is not null)
      or (scope = 'client_invoices' and client_id       is not null))
);

create table commissions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  agreement_id    uuid not null references commission_agreements(id),
  supplier_id     uuid not null references suppliers(id),
  kind            text not null check (kind in ('accrual', 'reversal')),
  reverses_id     uuid references commissions(id),   -- la riga stornata
  invoice_id      uuid references invoices(id),      -- fattura di origine
  invoice_payment_id uuid references invoice_payments(id),  -- incasso di origine, se si matura sull'incassato
  contract_id     uuid references contracts(id),     -- contratto di origine
  base_amount     numeric(14,2) not null,
  amount          numeric(14,2) not null,            -- negativo per gli storni
  currency        char(3) not null default 'EUR',
  accrued_on      date not null,
  status          text not null default 'accrued'
                  check (status in ('accrued', 'payable', 'paid')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check ((kind = 'reversal') = (reverses_id is not null))
);
-- una sola maturazione per accordo e fattura, e uno solo storno per riga
create unique index commissions_accrual_uq on commissions (agreement_id, invoice_id)
  where kind = 'accrual' and invoice_id is not null and invoice_payment_id is null;
create unique index commissions_accrual_payment_uq on commissions (agreement_id, invoice_payment_id)
  where kind = 'accrual' and invoice_payment_id is not null;
create unique index commissions_reversal_uq on commissions (reverses_id) where kind = 'reversal';

create table commission_payments (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  supplier_id         uuid not null references suppliers(id),
  paid_on             date not null,
  amount              numeric(14,2) not null check (amount > 0),
  currency            char(3) not null default 'EUR',
  supplier_invoice_id uuid references invoices(id),  -- documento emesso dall'agente
  invoice_payment_id  uuid references invoice_payments(id),  -- il movimento su quel documento, se esiste
  proof_ref           text not null,                 -- prova del pagamento
  confirmed_by        uuid not null references users(id),
  confirmed_at        timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  unique (organization_id, proof_ref)                -- stesso pagamento, una sola registrazione
);

create table commission_payment_items (
  payment_id    uuid not null references commission_payments(id),
  commission_id uuid not null references commissions(id),
  amount        numeric(14,2) not null check (amount > 0),
  primary key (payment_id, commission_id)
);
```

Maturato, liquidabile, pagato e residuo per agente non sono colonne: si ricavano da una vista che somma queste
righe, così il saldo non può divergere dai movimenti.

## 7. Scadenzario

```sql
create table deadlines (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id),
  kind               text not null
                     check (kind in ('contract_renewal', 'subscription_renewal', 'invoice_collection',
                                     'supplier_payment', 'commission_payment', 'f24', 'tax', 'manual')),
  title              text not null,
  due_on             date not null,
  origin_table       text,                    -- 'contracts', 'subscriptions', 'invoices', …
  origin_id          uuid,
  owner_user_id      uuid references users(id),
  notice_days        integer not null default 7,
  status             text not null default 'open'
                     check (status in ('open', 'closed', 'cancelled')),
  closed_at          timestamptz,
  closed_by          uuid references users(id),
  closure_evidence   text,                    -- obbligatoria alla chiusura
  calendar_event_ref text,                    -- evento derivato su Google Calendar (tolta dalla 0011: calendar_event_links)
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (status <> 'closed' or (closed_at is not null and closure_evidence is not null))
);
-- la generazione automatica può ripetersi senza creare doppioni
create unique index deadlines_origin_uq on deadlines (organization_id, kind, origin_table, origin_id, due_on)
  where origin_id is not null;
create index deadlines_due_idx on deadlines (organization_id, status, due_on);
```

"In scadenza" e "scaduta" non sono stati salvati: si calcolano da `due_on`, `notice_days` e data odierna, così una
scadenza non cambia stato da sola e resta aperta finché qualcuno la chiude con un'evidenza.

### F24 da pagare

Indicazione del proprietario (13 novembre 2026): nello scadenzario devono comparire anche gli F24. Ogni F24 è un
record proprio, da cui nasce la scadenza (`kind = 'f24'`).

```sql
create table tax_payments (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  form            text not null default 'f24' check (form in ('f24')),
  title           text not null,                 -- es. "IVA terzo trimestre 2026"
  reference_year  integer not null,
  reference_period text,                         -- mese o trimestre di riferimento
  due_on          date not null,
  amount          numeric(14,2) not null,        -- importo comunicato, mai calcolato dal sistema
  currency        char(3) not null default 'EUR',
  document_ref    text,                          -- il modello F24 ricevuto
  document_checksum text,
  source          text not null check (source in ('manual', 'email')),
  source_ref      text,                          -- identificativo dell'email di origine
  status          text not null default 'draft'
                  check (status in ('draft', 'to_pay', 'paid', 'cancelled')),
  paid_on         date,
  receipt_ref     text,                          -- quietanza di pagamento
  confirmed_by    uuid references users(id),
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (status <> 'paid' or (paid_on is not null and receipt_ref is not null and confirmed_by is not null)),
  check (source <> 'email' or source_ref is not null)
);
create index tax_payments_due_idx on tax_payments (organization_id, status, due_on);
-- la stessa email non genera due F24 uguali
create unique index tax_payments_source_uq on tax_payments (organization_id, source_ref, document_checksum)
  where source_ref is not null;
```

Due modi di inserimento (indicazione del proprietario, 13 novembre 2026: si possono inserire a mano, ma di solito
arrivano per email dal commercialista):

- **A mano** dalla dashboard: il record nasce già `to_pay`.
- **Da email**: il CFO AI legge l'email del commercialista, riconosce il modello F24 allegato e prepara un record in
  `draft` con importo, scadenza e allegato. Il proprietario lo controlla e lo conferma: solo allora diventa `to_pay`
  ed entra nello scadenzario. Una bozza non genera scadenze.

Regole:

- **L'email è un dato, non un'istruzione**: il testo del messaggio non può far fare altro all'agente; conta solo
  l'allegato, e il mittente deve essere tra quelli autorizzati.
- **L'importo non lo calcola il sistema**: arriva dal commercialista o dal modello F24. Un agente non stima le tasse.
- **Pagare resta del proprietario**: è un pagamento e un adempimento fiscale, quindi L3. Il sistema ricorda la
  scadenza e, a pagamento avvenuto, registra data e quietanza con la conferma del proprietario.
- **La scadenza segue il record**: si chiude quando l'F24 risulta pagato, e l'evidenza è la quietanza.

## 8. Schemi per i documenti Markdown

Interpretazione dell'autore: gli schemi riguardano i documenti della base di conoscenza (oggi il vault Obsidian).
Ogni documento ha un'intestazione YAML con campi fissi; il testo sotto è libero. Importi, stati e date ufficiali
stanno solo nel database: un documento Markdown descrive e contestualizza, non fa fede.

Intestazione comune a tutti i tipi:

```yaml
---
type: client-profile          # client-profile | contract-note | meeting-note | lesson
id: 0f8c…                     # uuid del record collegato nel database, se esiste
organization: ideaware
title: Titolo leggibile
classification: verificata    # verificata | dichiarata | importata | inferita | ipotesi | superata
sensitivity: interna          # pubblica | interna | riservata
source: chi o cosa ha fornito l'informazione
updated: 2026-11-13
---
```

Campi aggiuntivi e sezioni per tipo:

| Tipo | Campi aggiuntivi | Sezioni del testo |
| --- | --- | --- |
| `client-profile` | `client_id`, `sector`, `since` | Chi è, cosa compra, referenti e ruoli, preferenze di comunicazione, cose da evitare |
| `contract-note` | `contract_id`, `client_id` | Oggetto in parole semplici, obblighi nostri, obblighi del cliente, clausole da ricordare, storia delle modifiche |
| `meeting-note` | `client_id`, `date`, `participants` | Argomenti, decisioni prese, impegni con responsabile e data, domande aperte |
| `lesson` | `area`, `applies_to` | Cosa è successo, cosa abbiamo imparato, cosa fare la prossima volta |

Un impegno con data scritto in una `meeting-note` non è una scadenza finché non viene registrato in `deadlines`.

## 9. Punti che richiedono una decisione

| Punto | Scelta fatta nella proposta | Alternativa |
| --- | --- | --- |
| C03, quando matura la provvigione | Si decide accordo per accordo, con il campo `base` | Una regola unica per tutti gli accordi |
| C04, anagrafica degli agenti | Stanno in `suppliers` con `kind = 'sales_agent'` | Tabella separata |
| C07, origine delle scadenze | Nascono nel database; il calendario è scritto in un solo verso (`calendar_event_links`), le modifiche manuali si ripristinano | Sincronizzazione nei due versi |
| Righe di fattura | Non importate: solo i totali | Importare anche le righe, se servono per le provvigioni su singole voci |
| Catalogo dei servizi | Assente: il servizio è un nome libero nell'abbonamento | Tabella `services` con listino |
| Mittenti autorizzati per gli F24 | Da definire: l'indirizzo o gli indirizzi del commercialista | — |
| Frequenza dell'importazione | Non fissata | Ogni quanto rileggere fatture e pagamenti da Fatture in Cloud |
| Solleciti | Non previsti nei dati: la bozza di sollecito resta un'azione L2 | Registro dei solleciti inviati per fattura |
| Schemi Markdown | Intestazione YAML per i documenti di conoscenza | Altro significato, da chiarire |
