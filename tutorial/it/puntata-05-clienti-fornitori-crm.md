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

## Scaletta

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
