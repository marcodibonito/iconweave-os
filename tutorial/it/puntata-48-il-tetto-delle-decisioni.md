# Puntata 48 — Il tetto giornaliero delle decisioni

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario non riceve più di un certo numero di richieste di consenso al giorno: cinque è
il valore proposto, da confermare. Le richieste in più non vanno perse e non diventano mai approvate da sole: aspettano
in coda e arrivano nei giorni successivi, nell'ordine in cui sono nate. Il proprietario può comunque guardarne una
subito, se lo vuole. Il tetto lo cambia solo lui, con una nuova versione della policy.

## Prompt ottimizzati

### Prompt 1 — Tetto giornaliero delle richieste di consenso

Origine: richiesta del proprietario del 21/11/2026 («Ok, continuiamo», scelto «Tetto giornaliero delle decisioni»).
Riferimenti:
- regola 6 di CLAUDE.md: 5 decisioni ordinarie al giorno, parametro proposto e applicato comunque come tetto;
- baseline, sezione «Vincoli iniziali proposti»: il limite non sopprime incidenti, scadenze critiche o revoche urgenti;
  le richieste eccedenti restano in coda con owner e scadenza e non diventano automaticamente approvate;
- `docs/DECISIONI.md`, D11: i numeri sono proposti e da approvare;
- lo stato di CLAUDE.md: «Mancano `POST /actions` e il tetto giornaliero delle decisioni».

Valgono le regole 1, 3, 6, 10 e 12. Il progetto di dettaglio lo ha scritto l'assistente. Esegue un agente con il
modello Opus 5.5.

```text
Applica il tetto giornaliero delle richieste di consenso sottoposte al proprietario. Nessuna chiamata vera.

1. Il tetto sta nella policy a versioni, valore proposto 5. Una policy che non lo indica usa 5.
   - Alzarlo è un allentamento: solo il proprietario, con motivo.
   - Abbassarlo è una restrizione.
   - Il calcolo è codice puro e deterministico nel Governor, con le prove.
2. Quando nasce una richiesta di consenso (L2), il codice decide se presentarla oggi, nel fuso di Roma, o metterla in
   coda. La decisione avviene sotto un lock per azienda, così due richieste in contemporanea non superano il tetto.
   - Una richiesta in coda non è approvata e non scade.
   - Un controllo periodico presenta le richieste in coda nei giorni successivi, in ordine di arrivo, fino al tetto.
   - L'avviso Telegram «consenso in attesa» parte solo quando la richiesta viene presentata.
   - Le operazioni urgenti, cioè incidenti, scadenze critiche e revoche, non contano nel tetto. Oggi nessuna operazione
     del registro è urgente: la classificazione resta nel codice.
3. Il proprietario può guardare subito una richiesta in coda. È una sua scelta esplicita, che la presenta oltre il tetto
   e resta nell'audit. Su una richiesta non ancora presentata la decisione è rifiutata con un codice chiaro.
4. Interfaccia:
   - `/approvazioni`: quante richieste sono presentate oggi rispetto al tetto, e quelle in coda con il giorno previsto;
   - nella scheda di una richiesta in coda, «Guarda adesso» con conferma;
   - in Impostazioni, il tetto in uso, detto «proposto».

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Troppe richieste stancano: la regola dei cinque al giorno.
- **1:00–3:00** · Dove sta il tetto: nella policy a versioni. Alzarlo lo decide solo il proprietario.
- **3:00–5:00** · Presentata oggi o in coda: il conto nel fuso di Roma, sotto un lock.
- **5:00–7:00** · La coda: nessuna approvazione automatica, presentazione nei giorni dopo, Telegram solo all'arrivo.
- **7:00–9:30** · Nel browser: il conteggio di oggi, la coda e «Guarda adesso».
- **9:30–10:00** · Meno richieste al giorno, ma nessuna persa.

## Testo completo

Ogni richiesta di consenso chiede attenzione al proprietario. Se ne arrivano troppe in un giorno, si finisce per
approvare senza leggere. Per questo la regola dice: al massimo cinque decisioni ordinarie al giorno. Cinque è un valore
proposto, da confermare, ma il sistema lo applica comunque.

Il tetto sta nella policy, quella a versioni che cambia solo dalla dashboard. Abbassarlo è una restrizione. Alzarlo è un
allentamento, e lo può fare solo il proprietario, con un motivo.

Quando nasce una richiesta di consenso, il codice conta quante ne sono già state presentate oggi, nel fuso di Roma. Se
siamo sotto il tetto, la presenta. Altrimenti la mette in coda. Il conto avviene sotto un lock: due richieste nello
stesso istante non possono superare il limite insieme.

Una richiesta in coda non è approvata e non scade. Nei giorni successivi un controllo periodico le presenta in ordine di
arrivo, fino al tetto. L'avviso su Telegram parte solo quando la richiesta arriva davvero davanti al proprietario.

Il proprietario resta libero: se vuole guardare subito una richiesta in coda, preme «Guarda adesso». La richiesta viene
presentata anche oltre il tetto e la scelta resta registrata. Le urgenze, come incidenti, scadenze critiche e revoche,
non contano nel tetto. Oggi non c'è ancora nessuna operazione urgente nel registro.

Nel browser vediamo il conteggio di oggi, la coda con il giorno previsto e la scheda di una richiesta in coda. Meno
richieste al giorno, e nessuna persa.
