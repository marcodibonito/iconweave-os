# Puntata 61 — Le azioni logiche

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario apre «Azioni» in Impostazioni e segue ogni azione di un agente dall'inizio alla
fine, dalla richiesta all'esito:

- la decisione del Governor;
- il consenso, se serviva;
- la prenotazione nel registro;
- la chiamata al fornitore e l'esito;
- l'eventuale riconciliazione.

È la vista per «azione logica» prevista dalla baseline. Da qui si avvia anche la verifica di un esito incerto, che non
riesegue mai l'effetto.

## Prompt ottimizzati

### Prompt 1 — Lettura e verifica delle azioni logiche

Origine: baseline v3.2, sezione 15, «API di riferimento proposte»:

- `GET /api/v1/actions/{id}`: «stato e risultato autorizzati; nessuna nuova esecuzione»;
- `POST /api/v1/actions/{id}/reconcile`: «avvia verifica consentita; non equivale a retry dell'effetto».

Endpoint ancora da realizzare secondo `CLAUDE.md`. Scelte del proprietario del 27/11/2026:

- per ora lettura e verifica. `POST /api/v1/actions`, la registrazione di un'azione da parte di un agente, resta da
  fare dopo D04, perché manca un'autenticazione macchina–macchina degli agenti;
- l'interfaccia in una scheda nuova di Impostazioni.

> Il proprietario vuole vedere ogni azione degli agenti come un'unica storia, dall'azione logica (`logical_action_id`)
> all'esito, e avviare da lì la verifica di un esito incerto. Non si crea, non si modifica e non si riesegue nulla.
> Nessun ingresso generico che esegue comandi.
>
> 1. **Composizione pura** in `packages/core` (oppure in `packages/contracts` se deve servire anche all'interfaccia), mai
>    salvata.
>    - Per un'azione logica mette insieme:
>      - gli eventi d'audit con quel `logical_action_id` (decisioni del Governor, esiti, rifiuti, riconciliazioni);
>      - il consenso (`approvals`), se c'è;
>      - la riga di `external_action_ledger`, al più una per azione logica: verificalo nello schema e scrivi la prova.
>    - Ne ricava:
>      - uno **stato** chiuso, ad esempio `denied`, `awaiting_approval`, `queued`, `approved_not_executed`, `rejected`,
>        `approval_expired`, `approval_revoked`, `blocked`, `executing`, `completed`, `failed`, `uncertain`,
>        `reconciling`, `cancelled`, `manually_reconciled`;
>      - il livello e l'operazione (con «lettura» o «effetto» da `OPERATIONS`);
>      - agente, risorsa, impronta del payload e versione della policy;
>      - la **storia** in ordine di tempo.
>    - La regola è una sola per elenco e scheda.
>    - Le operazioni non più nel registro hanno l'etichetta di sempre.
>    - Un'azione negata dal Governor senza riga nel registro è comunque un'azione, con lo stato `denied`.
> 2. **Lettura** in `packages/database`: una transazione `repeatable read, read only`, poche letture aggregate per
>    pagina e mai una per riga. Le azioni logiche sono l'unione dei `logical_action_id` di registro, consensi e audit
>    della stessa azienda.
> 3. **API** sotto `OwnerSessionGuard`, con l'azienda presa dalla sessione:
>    - `GET /actions`:
>      - filtri per stato, operazione, agente, livello, lettura o effetto e periodo;
>      - la regola comune degli elenchi;
>      - prima le incerte, poi dalla più recente.
>    - `GET /actions/{id}`:
>      - `{id}` è l'azione logica codificata nell'indirizzo;
>      - forma controllata, al più 200 caratteri;
>      - non valida o di un'altra azienda ⇒ 404.
>    - `POST /actions/{id}/reconcile`:
>      - il corpo è `{}`;
>      - passa per `requestVerification` della riconciliazione esistente e risponde 202;
>      - nessuna riga nel registro ⇒ 409 `ACTION_NOT_EXECUTED`;
>      - riga non incerta ⇒ 409 `RECONCILIATION_NOT_UNCERTAIN`;
>      - verifica già in coda o in corso ⇒ 409 `RECONCILIATION_VERIFICATION_PENDING`;
>      - nessuna nuova esecuzione, nessuna chiave nuova;
>      - ammessa anche con l'arresto di emergenza, come la verifica di oggi.
>
>    Schemi in `packages/contracts/src/actions.ts`.
> 4. **Interfaccia**: decima scheda di Impostazioni, «Azioni».
>    - `/impostazioni/azioni`:
>      - elenco con le incerte in cima ed evidenziate;
>      - filtri;
>      - stato in parole;
>      - operazione, agente, livello e quando.
>    - `/impostazioni/azioni/{id}`:
>      - riepilogo;
>      - storia in parole;
>      - payload esatto come testo semplice, con l'impronta copiabile;
>      - rimandi al consenso, alla riga del registro, all'email o alla rata quando l'azione logica li indica;
>      - «Verifica presso il fornitore» con la spiegazione, attivo solo per un esito incerto, con conferma;
>      - il motivo quando non è disponibile.
>    - Riga nel riepilogo di `/impostazioni`.
>    - Demo in `/anteprima-stile`, provate anche a 375 px.
> 5. **Prove**:
>    - la composizione per ogni stato;
>    - un'azione negata senza riga;
>    - la verifica avviata una volta sola anche con due richieste in corsa;
>    - un'altra azienda ⇒ 404;
>    - nessuna chiamata a un fornitore dal `GET`.

## Scaletta

- **0:00 – 1:00** Che cos'è un'azione logica e perché il proprietario la vuole vedere come una storia sola.
- **1:00 – 2:30** Tre fonti, una regola: audit, consenso e riga del registro, composti alla lettura e mai salvati.
- **2:30 – 4:00** Sedici stati chiusi, dalla negata senza riga alla chiusa a mano, e lo stato «senza esito» detto invece
  di indovinato.
- **4:00 – 5:30** La lettura: una transazione, poche letture aggregate per pagina, le incerte in cima.
- **5:30 – 7:00** La verifica dall'azione: la strada di sempre, nessuna nuova esecuzione, i tre 409.
- **7:00 – 8:30** La decima scheda di Impostazioni: elenco, scheda, payload come testo, rimandi.
- **8:30 – 10:00** Perché `POST /actions` aspetta D04, le prove e la demo a 375 px.

## Testo completo

Fin qui ogni pezzo del governo delle azioni aveva la sua pagina: l'audit con le decisioni del Governor, le approvazioni,
il registro delle azioni con la riconciliazione. Ma un'azione di un agente attraversa tutti e tre, e per capire che cosa è
successo a una sola email o a una sola rata il proprietario doveva saltare da una pagina all'altra. La baseline chiama
questa unità «azione logica»: un identificativo che resta lo stesso dalla richiesta all'esito. Oggi la rendiamo visibile.

La prima scelta è dove sta la regola. Una funzione pura, `composeAction`, prende gli eventi d'audit con quell'identificativo,
il consenso se c'è e la riga del registro, che è al più una per azione logica: lo dice un indice unico, e una prova lo
controlla. Ne esce lo stato, il livello, l'operazione con «lettura» o «effetto», l'agente, la risorsa, l'impronta del
payload e la storia in ordine di tempo. La stessa funzione serve l'elenco e la scheda, e niente si salva: lo stato si
ricalcola a ogni lettura dai fatti.

Gli stati sono sedici e chiusi. Un'azione negata dal Governor non ha riga nel registro, ma resta un'azione: «negata». Poi
in attesa di consenso, approvata e non ancora eseguita, rifiutata, scaduta, revocata, in coda, in corso, completata,
fallita, incerta, in verifica, annullata, chiusa a mano. E un sedicesimo che speriamo di non vedere mai: eventi senza un
esito riconoscibile. Invece di indovinare, la pagina lo dice.

La lettura sta nel pacchetto del database: una transazione di sola lettura, l'unione degli identificativi di registro,
consensi e audit della stessa azienda, e poche letture aggregate per pagina, mai una per riga. Le incerte vanno in cima,
perché sono quelle che il proprietario deve chiarire.

Dalla scheda si avvia la verifica di un esito incerto. Non abbiamo scritto una strada nuova: passa per la verifica che il
registro aveva già, con la sua coda e le sue regole. Nessuna nuova esecuzione, nessuna chiave nuova. Tre risposte di
conflitto chiare: l'azione non è mai arrivata al registro, l'esito non è incerto, una verifica è già in corso. E funziona
anche con l'arresto di emergenza, perché verificare non è agire.

Nell'interfaccia c'è la decima scheda di Impostazioni, «Azioni»: elenco con i filtri, stato in parole, e la scheda con il
riepilogo, la storia, il payload esatto come testo semplice con l'impronta da copiare, e i rimandi al consenso, alla riga
del registro, all'email o alla rata.

Manca una cosa, ed è voluto: `POST /actions`, cioè un agente che registra un'azione da sé. Per farlo serve
un'autenticazione macchina–macchina degli agenti, legata alla scelta del gestore dei segreti, D04, ancora aperta. Il
proprietario ha deciso di aspettare, ed è scritto nel registro delle decisioni. Le prove coprono ogni stato, l'azione negata
senza riga, la verifica avviata una sola volta anche con due richieste in corsa, l'altra azienda e il fatto che una lettura
non chiama mai un fornitore; le demo sono provate anche sul telefono.
