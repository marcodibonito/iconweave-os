# Puntata 8 — Il primo collegamento reale: Fatture in Cloud

Durata prevista: circa 10 minuti. **In lavorazione**: scaletta e testo completo si scrivono a lavoro finito.

## Obiettivo

Alla fine della puntata fatture emesse, fatture ricevute e pagamenti arrivano da Fatture in Cloud in sola lettura,
passando dal Tool Gateway, e le rate non pagate compaiono da sole nello scadenzario.

## Prompt ottimizzati

### Prompt 1 — Leggere fatture e pagamenti da Fatture in Cloud

Origine: attività ricavata dal passo 5 dell'ordine di sviluppo in `CLAUDE.md`, dalla sezione 20 della baseline e da
`docs/proposta-dati-contabile-crm.md`, dopo la verifica della documentazione del servizio e il via libera del
proprietario. Eseguito da un agente con il modello Opus 5.5.

```text
Collega Fatture in Cloud in sola lettura: importa fatture emesse, fatture ricevute e pagamenti.

Contesto: Governor e Tool Gateway esistono e sono provati con un fornitore simulato. Le tabelle `invoices` e
`invoice_payments` sono una copia di ciò che sta in Fatture in Cloud. La documentazione del servizio è stata
verificata: ogni fattura espone le rate con identificativo, importo, scadenza, stato e data di pagamento. Leggi
`CLAUDE.md` e il documento dei tracciati prima di iniziare.

Decisioni già prese:
- Sola lettura: il sistema non scrive mai in Fatture in Cloud.
- Ogni chiamata passa dal Tool Gateway, a nome dell'agente amministrativo, che deve avere il permesso concesso dal
  proprietario. Senza permesso l'importazione si ferma e lo dice.
- La chiave del servizio sta in `.env` e la legge solo il worker. Non compare nei log né nell'interfaccia.
- L'importazione è un lavoro in coda, ripetibile: rifarla non crea doppioni. Un documento già importato si aggiorna;
  una rata sparita dal servizio si marca come rimossa, non si cancella.
- Gli importi diventano decimali esatti. Nessun arrotondamento silenzioso.
- Le rate non pagate generano scadenze di incasso o di pagamento; una rata pagata chiude la sua scadenza.
- Nessuna prova chiama il servizio vero: si usa un servizio finto che risponde come la documentazione descrive.
- Si rispettano i limiti di utilizzo del servizio, con le attese che esso indica.

Cosa fare:
1. Il fornitore per Fatture in Cloud, dietro l'interfaccia del Tool Gateway.
2. La coda dei lavori nel worker e il lavoro di importazione, avviabile dal proprietario e a orari fissi.
3. L'abbinamento di clienti e fornitori, l'aggiornamento di fatture e rate, la generazione delle scadenze.
4. Il registro di ogni importazione: quando, cosa ha letto, cosa ha cambiato, eventuali errori.
5. Gli indirizzi per avviare un'importazione, vederne l'esito e consultare fatture e rate.

Vincoli: test prima del codice; nessuna chiamata reale nelle prove; non toccare l'interfaccia.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale e ciò che resta da provare sull'account
vero.
```

## Scaletta

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
