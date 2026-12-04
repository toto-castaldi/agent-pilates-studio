# REQ-OPS-013 — Diagnosi dei tempi di risposta

**State:** Active

Per ogni messaggio autenticato che produce un turno dell'agente, in produzione e in sviluppo, il sistema registra insieme alle metriche d'uso (REQ-OPS-011) i dati necessari a spiegare un tempo di risposta elevato, in particolare per il primo messaggio dopo un periodo di inattività:

- **Consegna:** istante di invio del messaggio dichiarato da WhatsApp e ritardo tra quell'istante e la ricezione da parte del gateway.
- **Stato alla ripresa:** inattività della conversazione dell'utilizzatore (tempo dall'ultimo messaggio persistito), inattività del gateway (tempo dall'ultimo turno di qualsiasi utilizzatore), tempo dall'avvio del gateway, se la sessione e l'agente erano già pronti in memoria o sono stati caricati o ricostruiti, numero di messaggi in cronologia prima del turno.
- **Fasi del turno, ciascuna con la propria durata:** ammissione da parte del broker, attesa prima dell'avvio del turno, preparazione del turno fino alla prima richiesta al modello, compattazioni, richieste al modello, esecuzione dei tool, invio della risposta a WhatsApp con il numero di tentativi. La parte del tempo complessivo non attribuita a nessuna fase è registrata esplicitamente.
- **Compattazioni:** per ciascuna il motivo (ripresa dopo inattività o soglia), la durata, i token stimati prima e dopo e l'esito (eseguita, nulla da riassumere, fallita).
- **Richieste al modello:** per ciascuna il tipo (risposta, riassunto di compattazione, titolo o altra richiesta ausiliaria), l'inizio, la durata, il tempo al primo token, i token in ingresso, in uscita e serviti dalla cache del provider, il fornitore che l'ha servita se il provider lo restituisce, i ritentativi e il codice degli errori del provider.

Un dato che Hermes, OpenRouter o WhatsApp non restituiscono resta vuoto, senza stime. I dati valgono come le metriche d'uso: niente numeri di telefono, testi dei messaggi, riassunti, nomi, messaggi d'errore liberi o credenziali (REQ-NFR-002, REQ-NFR-005); non si cancellano né si riscrivono, con divieto imposto dal database; l'agente non può leggerli, modificarli né dichiararne i valori; la registrazione osserva soltanto e, se fallisce, il turno prosegue normalmente. Sono inclusi nei backup e nei ripristini e consultabili dall'operatore nella dashboard delle metriche (REQ-OPS-012), con la scomposizione del tempo di risposta per fase e il confronto tra i primi turni dopo inattività e gli altri.
