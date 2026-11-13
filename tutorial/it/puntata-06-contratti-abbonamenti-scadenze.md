# Puntata 6 — Contratti, abbonamenti e scadenze

Durata prevista: circa 10 minuti. **In lavorazione**: scaletta e testo completo si scrivono a lavoro finito.

## Obiettivo

Alla fine della puntata il proprietario registra contratti, abbonamenti venduti e acquistati e F24, e trova in un
solo scadenzario tutto ciò che sta per scadere, generato dai dati e non inserito a mano.

## Prompt ottimizzati

### Prompt 1 — L'API di contratti, abbonamenti, scadenze e F24

Origine: attività ricavata dal passo 3 dell'ordine di sviluppo in `CLAUDE.md`, dalla sezione 36 della baseline e da
`docs/proposta-dati-contabile-crm.md`, dopo il via libera del proprietario. Eseguito da un agente con il modello
Opus 5.5.

```text
Costruisci l'API per contratti, abbonamenti, F24 e scadenzario, inseriti a mano dal proprietario.

Contesto: le tabelle esistono già, con i vincoli e l'isolamento tra aziende. L'API di clienti, fornitori e CRM è il
modello da seguire per struttura, errori e prove. Leggi `CLAUDE.md` prima di iniziare.

Decisioni già prese:
- Lo scadenzario non si compila a mano: le scadenze nascono dai record, con regole deterministiche, nella stessa
  transazione che scrive il record. Nessun modello AI decide una data o un importo.
- Rifare la stessa operazione non crea doppioni: la generazione è ripetibile.
- Una scadenza non si chiude da sola quando la data passa. Si chiude con un'evidenza, e resta scritto chi l'ha
  chiusa. "In scadenza" e "scaduta" si calcolano dalla data, non si salvano.
- Il sistema ricorda, non esegue: firmare, disdire, pagare restano azioni del proprietario, che qui le registra.
- Un F24 si inserisce con l'importo comunicato dal commercialista; il sistema non calcola tasse. Risulta pagato solo
  con data, quietanza e conferma, e in quel momento la sua scadenza si chiude.
- Gli abbonamenti sono di due versi: venduti a un cliente, con contratto, e acquistati da un fornitore.
- Rinnovare un abbonamento è un'azione esplicita: chiude la scadenza corrente e apre la successiva.
- Niente cancellazioni; l'azienda si ricava sempre dalla sessione.

Cosa fare:
1. Contratti: inserimento, modifica, passaggi di stato; la data di fine o di rinnovo genera la scadenza, con il
   preavviso di disdetta.
2. Abbonamenti: inserimento, modifica, rinnovo, sospensione, disdetta; il prossimo rinnovo genera la scadenza.
3. F24: inserimento, registrazione del pagamento, annullamento.
4. Scadenzario: elenco con filtri (da oggi, in scadenza, scadute, chiuse, per tipo), scadenze manuali, chiusura con
   evidenza, annullamento.
5. Test su PostgreSQL reale, con l'orologio sostituito per provare le date.

Vincoli: test prima del codice; schemi di validazione nel pacchetto condiviso; non toccare l'interfaccia.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale e ogni scelta fatta da solo.
```

## Scaletta

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
