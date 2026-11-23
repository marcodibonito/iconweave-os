# Puntata 54 — I gate e i verbali

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario ha una pagina dei gate G1–G5. Per ogni gate vede le evidenze che il sistema sa
misurare da sé e quelle che deve attestare lui, e registra il verbale di decisione: Go, Go limitato o No-Go. Il sistema
non decide mai al posto suo.

## Prompt ottimizzati

### Prompt 1 — Registro dei gate e verbali di decisione

Origine: richiesta del proprietario del 23/11/2026 («Ok, continuiamo», scelta «Gate e verbali»).
Riferimenti:
- baseline, sezione 28: tabella dei gate G1–G5, checklist di accettazione e «Verbale di decisione» (versione,
  evidenze, difetti residui, capability, budget, durata della delega, owner, condizioni di revoca, data di revisione);
- baseline, sezione 27: catalogo delle prove T01–T16;
- baseline, sezione 29: lo Sprint 5 si chiude con il gate G3.

Valgono le regole 1, 6 e 9. Il progetto di dettaglio lo ha scritto l'assistente. Esegue un agente con il modello
Opus 5.5.

```text
Aggiungi il registro dei gate G1–G5 con i verbali di decisione del proprietario. Nessuna chiamata vera.

1. Regole pure: per ogni gate l'elenco chiuso delle evidenze della sezione 28.
   - Evidenze «del sistema»: calcolate dal codice sui dati, con esito soddisfatta, non soddisfatta o non valutabile e
     il motivo.
   - Evidenze «del proprietario»: prove T01–T16, ripristino, revisioni. Il codice non le sa misurare: le attesta il
     proprietario nel verbale, con una nota.
   - Nessun esito complessivo automatico: il codice non dice mai «gate superato».
2. Verbale a versioni, in sola aggiunta, uno storico per gate:
   - decisione Go, Go limitato o No-Go;
   - versione rilasciata, evidenze attestate con la nota, difetti residui, capability consentite, budget approvato,
     durata della delega, owner, condizioni di revoca, data di revisione e motivo;
   - fotografia delle evidenze del sistema al momento della firma, con la sua impronta;
   - un Go con evidenze non soddisfatte chiede di confermarle una per una, come per le forzature;
   - un No-Go chiede le condizioni per ripresentare il gate.
   Il verbale non cambia policy, capability, budget né autonomia: è un documento.
3. API sotto la sessione del proprietario: elenco dei gate, scheda con le evidenze e la storia, nuovo verbale con la
   versione attesa, storia dei verbali. Audit nella stessa transazione.
4. Interfaccia:
   - in Impostazioni la scheda «Gate»: un riquadro per gate con lo stato delle evidenze e l'ultimo verbale;
   - la scheda del gate con le evidenze in parole e i rimandi alle pagine che le provano;
   - il modulo del verbale con conferma, e il verbale in forma stampabile.
   Il vecchio verbale di G1 in `docs/gate/` resta solo storico.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Il calendario non decide: i gate sì, ma li firma il proprietario.
- **1:00–3:00** · I cinque gate e le loro evidenze: quelle che il sistema misura e quelle che no.
- **3:00–5:00** · Il verbale: versione, capability, budget, owner, revoca, revisione; la fotografia delle evidenze.
- **5:00–7:00** · Un Go con evidenze mancanti: confermarle una per una. Un No-Go: le condizioni per ripresentarsi.
- **7:00–9:30** · Nel browser: la scheda «Gate», la scheda di G3, il verbale stampabile.
- **9:30–10:00** · Il verbale è un documento: non accende nulla da solo.

## Testo completo

La roadmap non avanza col calendario: avanza coi gate. La baseline ne prevede cinque: Fondazioni, Operatività,
Sostituibilità, Autonomia e Continuità. Per ognuno chiede evidenze precise e un verbale di decisione.

Alcune evidenze il sistema le sa misurare da solo: c'è un secondo adattatore per i modelli? Esiste un confronto
concluso? Ci sono azioni incerte aperte da più di un giorno? Altre no. Che le prove T01–T07 siano superate, o che un
ripristino sia riuscito, lo attesta il proprietario, con una nota.

Il codice non dice mai «gate superato». Mostra le evidenze, e il proprietario firma il verbale: Go, Go limitato o
No-Go. Il verbale porta la versione, le capability consentite, il budget approvato, la durata della delega, l'owner, le
condizioni di revoca e la data di revisione, più una fotografia delle evidenze al momento della firma.

Un Go con evidenze non soddisfatte va confermato voce per voce. Un No-Go deve dire a quali condizioni il gate si
ripresenta. E soprattutto il verbale è un documento: non cambia policy, capability né budget. Quelli si cambiano dalle
loro pagine, con le loro regole.

Nel browser apriamo la scheda «Gate», guardiamo G3 e stampiamo un verbale.
