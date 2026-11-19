# Puntata 35 — Lo smistamento della posta

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il CMO propone un'etichetta per ogni candidato letto dalla posta: richiesta d'offerta,
supporto tecnico, amministrazione, candidatura, spam o altro, con il motivo e quanto è sicuro. È solo una proposta:
accettare il candidato come lead o scartarlo resta un clic del proprietario, e il CMO non cambia nulla. I dati sono
personali, quindi vanno solo a un modello locale o europeo, salvo forzatura.

## Prompt ottimizzati

### Prompt 1 — Etichetta proposta dal CMO per i candidati della posta

Origine: richiesta del proprietario del 19/11/2026 («Ok, continuiamo», scelto «Smistamento della posta»). La baseline
(sezioni 17 e 22) prevede che il commerciale smisti la posta in arrivo in sola lettura; il compito `cmo.mail_triage`
e le etichette del caso di confronto esistono già. Il progetto di dettaglio lo ha scritto l'assistente. Eseguito da un
agente con il modello Opus 5.5.

```text
Aggiungi lo smistamento dei candidati letti dalla posta da parte del CMO. Nessuna chiamata vera durante lo sviluppo.

1. Compito del CMO già previsto (smistamento della posta), dati personali, risposta strutturata. Stessa strada della
   qualificazione dei lead: un rapporto per candidato, preflight, coda, porta dei modelli, tetto di spesa, nessun
   secondo tentativo.
2. Dati minimi preparati dal codice: oggetto, estratto, data, dominio del mittente con l'indicazione se è una casella
   generica, e i controlli del codice (mittente già tra clienti o lead, per dominio, solo come conteggi). Mai
   l'indirizzo intero.
3. Risposta: un'etichetta da un elenco chiuso (le stesse del confronto tra modelli), sicurezza, motivo breve e
   un'azione suggerita da un elenco chiuso (accettare come lead, scartare, guardare a mano). Controlli del codice sugli
   errori gravi.
4. Pagina Posta: «Smista con il CMO» per un candidato e per tutti quelli in attesa senza etichetta (con un tetto),
   con la conferma che dice modello, regione, quanti candidati, dati e costo massimo. Etichetta e motivo accanto a
   ogni candidato come testo semplice con l'avvertenza, filtro per etichetta. Accettare e scartare restano clic del
   proprietario; il CMO non cambia mai lo stato del candidato.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · La posta porta candidati: offerte, fornitori, spam. Oggi li smista il proprietario, uno per uno.
- **1:00–3:00** · Che cosa parte: oggetto, estratto, dominio. Che cosa no: l'indirizzo intero.
- **3:00–4:30** · La risposta: etichetta da un elenco chiuso, sicurezza, motivo, azione suggerita. I controlli del
  codice.
- **4:30–5:30** · Uno per uno o tutti insieme, con un tetto; conferma con il costo massimo.
- **5:30–9:00** · Nel browser: «Smista con il CMO», le etichette accanto ai candidati, il filtro, accettare e scartare.
- **9:00–10:00** · Che cosa resta.

## Testo completo

La lettura della posta trova i possibili lead: messaggi da mittenti che non sono già clienti, fornitori o referenti.
Ma tra questi ci sono richieste d'offerta vere, candidature, fatture di qualcuno che non conosciamo e parecchio spam.
Oggi il proprietario li apre uno per uno. Da oggi il CMO li legge prima di lui e propone un'etichetta.

Il codice prepara i dati e ne manda il meno possibile: l'oggetto, l'estratto già salvato, la data e il dominio del
mittente, con l'indicazione se è una casella generica come Gmail. L'indirizzo intero no. Se il dominio è già tra i
clienti o tra i lead, al modello arriva solo il conteggio. Sono dati personali: solo un modello locale o europeo, come
quello di LM Studio sul nostro Mac.

Il CMO risponde con un'etichetta scelta da un elenco chiuso, le stesse sei del confronto tra modelli, quanto è sicuro,
un motivo breve e un'azione suggerita: accettare come lead, scartare, oppure guardare a mano. Se scrive di aver già
fatto qualcosa, o se l'etichetta non è nell'elenco, il codice lo segnala come errore.

Si può smistare un candidato alla volta o tutti quelli in attesa, con un tetto. La conferma dice quale modello, dove
tratta i dati, quanti candidati partono e quanto può costare al massimo.

Vediamolo nel browser. Accanto a ogni candidato compare l'etichetta proposta, con il motivo e l'avvertenza che l'ha
scritta un modello. Si filtra per etichetta, così lo spam si guarda in un colpo. Ma accettare un lead o scartarlo
resta un clic del proprietario: il CMO propone, non decide.

Che cosa resta? Lasciare che lo smistamento parta da solo dopo ogni lettura della posta, quando ci fideremo dei numeri.
