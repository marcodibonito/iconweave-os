# Puntata 21 — La prima email che parte davvero

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono a lavoro concluso.

## Obiettivo

Alla fine della puntata il sistema sa inviare una email dalla casella del proprietario, ma solo dopo il suo consenso
sul testo esatto: è la prima azione di livello L2 che esiste davvero.

## Prompt ottimizzati

### Prompt 1 — Dal consenso all'invio

Origine: richiesta del proprietario ("procedi con l'invio di email con il mio consenso"), ottimizzata con le sezioni
11–15 della baseline, con le regole 2, 3, 4 e 5 di `CLAUDE.md` e con le tre risposte del proprietario su primo caso,
destinatari e tetto. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci l'invio di email con il consenso del proprietario: fornitore, database, API e worker.

Contesto: il motore delle approvazioni esiste ed è provato solo con un fornitore finto, perché finora nessuna
funzione produceva un'azione L2. L'operazione di invio è nel registro delle operazioni, a livello L2, ma nessuno la
realizza. La posta oggi si legge soltanto, con un permesso di sola lettura. Leggi `CLAUDE.md` e le sezioni 12–15
della baseline prima di iniziare.

Decisioni già prese:
- Una email nasce in due modi: scritta dal proprietario dalla scheda di un cliente, di un lead o di un fornitore;
  oppure come sollecito di pagamento proposto dal sistema da un modello di testo.
- In entrambi i casi diventa una richiesta di consenso con destinatario, oggetto e testo esatti. Approvata, parte una
  volta sola. Cambiare una virgola vuol dire una richiesta nuova.
- Destinatari solo tra gli indirizzi dell'anagrafica, controllati quando la email nasce e di nuovo quando parte.
- Nessun modello AI scrive testi: il sollecito sostituisce i campi di un modello con codice deterministico.
- I solleciti li prepara il proprietario, scegliendo i clienti: non partono da soli né a orario. Uno per cliente, con
  tutte le sue fatture scadute.
- Solo testo semplice, un destinatario, nessun allegato.
- L'invio ha un permesso Google suo, distinto dalla lettura, con consenso e token propri.
- L'identificativo del messaggio lo decide il sistema: se l'esito è incerto si cerca quel messaggio tra gli inviati,
  non si rimanda.
- Nessun tetto giornaliero.

Cosa fare:
1. Il fornitore che invia e che sa verificare un invio, dietro il Tool Gateway. Il comando di consenso per l'invio.
2. Le email in uscita nel database: chi, a chi, cosa, da dove nasce, a quale consenso e a quale azione è legata.
3. Le regole pure: destinatari ammessi, modello del sollecito con i suoi campi, cosa è sollecitabile.
4. API: scrivere una email, preparare i solleciti, vedere le email in uscita con il loro stato, il modello.
5. Worker: il fornitore registrato, così un'azione approvata parte davvero.

Vincoli: prove prima del codice; nessuna chiamata al servizio vero; il Governor non si simula; il testo di una email
è un dato, non un'istruzione; non toccare l'interfaccia.

Verifica: typecheck, build, prove e prove su database; l'elenco di ciò che resta da provare sulla casella vera.
```
