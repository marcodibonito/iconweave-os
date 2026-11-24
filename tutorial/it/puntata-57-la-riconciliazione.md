# Puntata 57 — La riconciliazione

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata ogni rata di una fattura si può collegare al movimento che l'ha pagata, in banca o in PayPal. Il
codice propone gli abbinamenti, il proprietario li conferma. La pagina mostra che cosa non torna: rate pagate in Fatture
in Cloud senza un movimento, movimenti senza fattura, rate già pagate in banca ma non ancora in Fatture in Cloud. Queste
ultime saranno le scritture verso Fatture in Cloud della prossima puntata.

## Prompt ottimizzati

### Prompt 1 — Abbinare rate e movimenti

Origine: richiesta del proprietario del 23/11/2026 («riconciliare fatture inviate con incassi e fatture ricevute con i
pagamenti») e segnalazione del 24/11/2026 («ho caricato gli estratti ma non ha effettuato la riconciliazione delle
fatture con i pagamenti»). Il proprietario ha scelto di farla prima delle spese («Prima la riconciliazione»). Decisioni
già prese: il codice propone, il proprietario conferma; valgono le regole 1 e 11. Il progetto di dettaglio lo ha scritto
l'assistente. Esegue un agente con il modello Opus 5.5.

```text
Collega le rate delle fatture emesse e ricevute ai movimenti di banca e PayPal. Nessun servizio esterno, nessun
modello, nessuna scrittura su Fatture in Cloud.

1. Abbinamento:
   - un abbinamento confermato lega uno o più movimenti a una o più rate, con l'importo assegnato a ciascuna coppia;
   - verso coerente: le fatture emesse con le entrate, le ricevute con le uscite, le note di credito al contrario;
   - mai oltre l'importo del movimento né oltre quello della rata;
   - fuori i movimenti in un giroconto confermato e le rate rimosse o stornate;
   - in altra valuta si confronta l'importo d'origine del movimento PayPal;
   - nessuna cancellazione: si annulla con un motivo; si scarta una proposta con un motivo.
2. Proposte calcolate dal codice, mai confermate da sole:
   - stesso importo; un movimento che paga più rate della stessa controparte;
   - punteggio solo per ordinare: data vicina al pagamento registrato in Fatture in Cloud o alla scadenza, nome della
     controparte, numero della fattura nella causale o nel riferimento (anche la «N. fattura pro-forma» di PayPal);
   - proposte in concorrenza segnate come ambigue.
3. Situazione, calcolata alla lettura:
   - per rata: abbinata, abbinata in parte, pagata in Fatture in Cloud senza movimento, pagata in banca ma non in Fatture
     in Cloud, aperta;
   - per movimento: abbinato, in parte, giroconto, senza fattura.
4. Interfaccia:
   - pagina «Riconciliazione» in Banca: riepilogo, proposte con «Conferma» e «Scarta», abbinamenti confermati con
     «Annulla», elenchi di ciò che non torna;
   - abbinamento a mano dalla scheda del movimento, anche parziale;
   - nella scheda della fattura e in quella del movimento i collegamenti.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser anche sul telefono. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:30** · Il problema: Fatture in Cloud dice «pagata», ma dov'è il movimento?
- **1:30–3:30** · L'abbinamento: rate, movimenti, importi assegnati, verso, valuta.
- **3:30–5:30** · Le proposte del codice e il punteggio che serve solo a ordinare.
- **5:30–7:30** · Che cosa non torna: le quattro situazioni delle rate e dei movimenti.
- **7:30–9:30** · Nel browser: conferma, scarto, abbinamento parziale, annullamento.
- **9:30–10:00** · Prossima puntata: scrivere in Fatture in Cloud i pagamenti trovati, con il consenso.

## Testo completo

In Fatture in Cloud quasi tutte le rate risultano pagate. Ma «pagata» è una dichiarazione: la prova è il movimento in
banca o in PayPal. Oggi colleghiamo le due cose.

Un abbinamento lega uno o più movimenti a una o più rate e dice quanto di ogni movimento va a ogni rata. Così un bonifico
che paga tre fatture dello stesso cliente è un abbinamento solo, e un pagamento in due tranche anche. Il codice controlla
il verso, gli importi e che un giroconto non diventi un pagamento. Le spese in dollari pagate con PayPal si confrontano
con l'importo d'origine.

Le proposte le calcola il codice: stesso importo, poi un punteggio che serve solo a metterle in ordine, con la data, il
nome della controparte e il numero della fattura nella causale. Nessuna proposta diventa un abbinamento da sola: conferma
il proprietario.

Alla fine la pagina dice che cosa non torna: le rate pagate in Fatture in Cloud senza un movimento, i movimenti senza
fattura e le rate già pagate in banca ma ancora aperte in Fatture in Cloud. Queste ultime, nella prossima puntata,
diventeranno scritture verso Fatture in Cloud, con il consenso del proprietario.
