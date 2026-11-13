# Puntata 5 — Clienti, fornitori e CRM

Durata prevista: circa 10 minuti. **In lavorazione**: scaletta e testo completo si scrivono a lavoro finito.

## Obiettivo

Alla fine della puntata il proprietario può inserire e consultare clienti, referenti, fornitori, lead, trattative e
offerte. È la prima parte del prodotto che si usa davvero.

## Prompt ottimizzati

### Prompt 1 — L'API di anagrafiche e CRM

Origine: attività ricavata dal passo 2 dell'ordine di sviluppo in `CLAUDE.md` e da
`docs/proposta-dati-contabile-crm.md`, dopo il via libera del proprietario. Eseguito da un agente con il modello
Opus 5.5; le decisioni di progetto sono prese prima e riportate nel prompt.

```text
Costruisci l'API per clienti, referenti, fornitori, lead, trattative e offerte, inseriti a mano dal proprietario.

Contesto: le tabelle esistono già in `packages/database`, con i loro vincoli. L'API ha l'accesso del proprietario e
una protezione riutilizzabile per gli indirizzi riservati. Leggi `CLAUDE.md` prima di iniziare.

Decisioni già prese:
- Ogni indirizzo è riservato al proprietario. L'azienda si ricava sempre dalla sessione, mai da ciò che arriva nella
  richiesta: nessuno deve poter leggere o scrivere i dati di un'altra azienda.
- Niente cancellazioni: un cliente o un fornitore si disattiva, un lead si scarta con un motivo, una trattativa si
  chiude come vinta o persa (persa richiede il motivo).
- Un'offerta modificata è una versione nuova: la versione precedente non si riscrive.
- Gli stati che dipendono dall'approvazione (in approvazione, approvata) non si possono impostare a mano: arriveranno
  con il motore delle approvazioni.
- Gli schemi di validazione stanno in un pacchetto condiviso, `packages/contracts`, usato da API e interfaccia.
- Un errore di vincolo del database (per esempio partita IVA già presente) diventa una risposta chiara in italiano,
  non un errore generico.

Cosa fare:
1. Crea `packages/contracts` con gli schemi Zod di richieste e risposte, compresi i controlli di formato su partita
   IVA, codice fiscale, codice destinatario, CAP e provincia.
2. Nell'API: elenco con ricerca, filtri e paginazione, dettaglio, creazione e modifica per ogni entità; conversione
   di un lead in cliente; passaggi di stato di trattative e offerte.
3. Test su PostgreSQL reale per ogni entità, compreso l'isolamento tra due aziende.

Vincoli: test prima del codice; nessuna dipendenza nuova se non indispensabile; non toccare l'interfaccia.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale e ogni scelta fatta da solo.
```

### Prompt 2 — Rafforzare lo schema sui punti segnalati dall'agente

Origine: problemi dello schema segnalati dall'agente nel resoconto del prompt 1; decisione presa in revisione.
Eseguito dallo stesso agente (Opus 5.5).

```text
Nel resoconto hai segnalato cinque regole che oggi garantisce solo l'API e non il database. Portale nel database con
una migrazione nuova.

Decisione: le regole che proteggono i dati stanno nel database, perché valgono per chiunque scriva, oggi e in
futuro. Le tabelle sono ancora quasi vuote: farlo ora costa poco, farlo dopo costa molto.

Cosa fare:
1. Isolamento tra aziende: un record non deve poter puntare a un record di un'altra azienda. Applicalo a tutte le
   tabelle di contabilità, CRM, scadenze e accesso.
2. Un solo referente principale per cliente.
3. Un lead convertito ha sempre il cliente; un lead scartato ha sempre il motivo; una trattativa persa ha sempre il
   motivo.
4. La partita IVA di un fornitore è unica dentro l'azienda, come per i clienti.

Vincoli: la migrazione deve applicarsi anche a un database che contiene già dati validi; un test per ogni vincolo,
visto fallire prima; rigenera lo schema tipizzato; le prove esistenti devono continuare a passare.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale.
```

### Prompt 3 — L'interfaccia di clienti, fornitori e CRM

Origine: attività ricavata dal passo 2 dell'ordine di sviluppo in `CLAUDE.md` e da `docs/design/stile-dashboard.md`.
Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci le pagine per consultare e inserire clienti, referenti, fornitori, lead, trattative e offerte.

Contesto: l'API esiste ed è provata; gli schemi di validazione sono in `packages/contracts`; lo stile e i componenti
condivisi sono in `apps/web/src/components/`. Leggi `CLAUDE.md` e il documento di stile prima di iniziare.

Decisioni già prese:
- L'interfaccia non contiene logica di dominio: chiede all'API e mostra. Le regole di validazione sono quelle del
  pacchetto condiviso, non riscritte.
- Si usano i componenti e le variabili di stile esistenti; se serve un componente nuovo, entra tra quelli condivisi.
- Nessun dato inventato. Un elenco vuoto mostra uno stato vuoto con l'azione per aggiungere il primo elemento.
- Gli errori dell'API si mostrano accanto al campo a cui si riferiscono, in italiano.
- Niente cancellazioni: le azioni sono disattivare, scartare, chiudere, come nell'API.

Cosa fare:
1. Clienti: elenco con ricerca e filtro, scheda del cliente con i referenti, inserimento e modifica.
2. Fornitori: elenco, scheda, inserimento e modifica, con il tipo "agente di vendita".
3. CRM: lead (inserimento, qualifica, scarto con motivo, conversione in cliente) e trattative (inserimento, offerte a
   versioni, chiusura come vinta o persa).
4. Aggiorna la navigazione e, nella pagina iniziale, la scheda dei clienti con dati veri.
5. Test per la logica isolabile.

Vincoli: non cambiare l'API; deve funzionare su schermi stretti; accessibile da tastiera.

Verifica: typecheck, build, test e test sul database; poi, con API e interfaccia avviate su un database di prova e
segreti di prova, percorri un caso completo: nuovo lead, conversione in cliente, trattativa, offerta, chiusura.
```

## Scaletta

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
