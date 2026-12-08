# Requirements — agent-pilates-studio

**Target version:** v0.6.0

**State:** baseline

Il *cosa* del progetto, un file per requisito (`docs/process/docs.md` §1). Il *come* è in `docs/design/`. Ogni cambiamento di scope o di comportamento si registra qui prima di aggiornare backlog e implementazione (`docs/PROCESS.md` §3, `docs/process/docs.md`). L'elenco dei requisiti si ottiene con `python3 .agents/tools/backlog.py docs`; `docs --for <ID>` elenca i file necessari per un item.

| File | Contenuto |
| --- | --- |
| `README.md` | obiettivo, attori, scope della versione aperta, aree dei requisiti |
| `glossary.md` | termini usati in requisiti, backlog e codice |
| `acceptance.md` | accettazione della release della versione aperta |
| `REQ-<AREA>-NNN.md` | un requisito; copiare `_TEMPLATE.md` |

## Goal

Un assistente WhatsApp dello studio Pilates per il titolare e i collaboratori, basato su Hermes con database relazionale, modello tramite OpenRouter e comunicazione WhatsApp Business; installazione, aggiornamento e prova sono riproducibili.

Gli utilizzatori registrano, consultano e aggiornano via WhatsApp le abitudini settimanali di allenamento dei clienti, salvate come regole in linguaggio naturale con autore e storico; le partecipazioni previste fuori dalle regole, come lezioni extra e recuperi; le presenze e le assenze effettive dei clienti alle singole lezioni, comprese le assenze giustificate annunciate prima della lezione; gli insegnanti dello studio, le loro regole settimanali e i cambi puntuali, come le sostituzioni, per ricavare chi ha tenuto ogni lezione. Le registrazioni hanno autore e storico, si correggono senza cancellazioni e sono consultabili con riepiloghi e statistiche. L'anagrafica degli insegnanti è l'unica fonte dell'identità degli utilizzatori: telefono, nome e cognome nel database, gestione guidata riservata a un solo gestore e accesso revocabile senza modificare lo storico.

## Actors

- **Operatore:** ruolo generico che configura, installa, aggiorna e gestisce l'ambiente.
- **Interlocutore autorizzato (utilizzatore):** insegnante censito nel database con un numero WhatsApp univoco e accesso abilitato, che comunica con l'agente. Gli utilizzatori hanno gli stessi permessi sulle normali operazioni dello studio, anche relative agli altri insegnanti; solo il gestore mantiene l'anagrafica. Non esiste un'anagrafica separata degli utilizzatori e i clienti non usano l'agente.
- **Gestore:** unico utilizzatore il cui numero è indicato nella configurazione privata. Può censire e mantenere gli insegnanti tramite un percorso guidato nella chat. Se non ancora censito, accede soltanto al percorso iniziale per completare la propria identità, prima di usare i dati dello studio.
- **Insegnante:** persona che tiene le lezioni dello studio, registrata nell'anagrafica unica (REQ-STUDIO-011 e REQ-STUDIO-015). Ogni nuovo insegnante ha un numero di telefono; quelli preesistenti senza numero restano nelle lezioni come eccezione transitoria, senza accesso all'agente. Revocare l'accesso non disattiva l'insegnante dalle lezioni.
- **Cliente:** persona che si allena nello studio; non interagisce con l'agente.
- **Agente:** Hermes, che elabora le richieste tramite il modello e accede ai dati con i privilegi assegnati.

## Scope

### In scope for v0.6.0

- Diagnosi dei tempi di risposta per ogni turno dell'agente: consegna, stato alla ripresa, fasi del turno, compattazioni e richieste al modello, registrati con le metriche d'uso e consultabili nella dashboard (REQ-OPS-013).
- Accesso diretto alla dashboard Grafana di produzione dalla rete Tailscale dell'operatore, oltre al tunnel SSH (REQ-OPS-012).
- Riduzione del costo dei turni dell'agente rendendo riutilizzabile la cache del prompt del modello, senza cambiare i comportamenti richiesti (REQ-AGENT-002, REQ-OPS-011).
- Ricerca, con prove conversazionali reali su dati sintetici, di un modello e livello di thinking più economici con qualità sufficiente (SPIKE-005; REQ-AGENT-002, REQ-NFR-006).
- Istruzioni dell'agente più affidabili con il modello predefinito, a partire dagli errori sullo stato del database, verificate con prove conversazionali reali su dati sintetici (REQ-AGENT-008, REQ-NFR-006).
- Le capacità delle versioni precedenti restano disponibili e i loro requisiti restano vincolanti.

### Out of scope for v0.6.0

Non introdurre queste capacità senza concordare e registrare un cambio di scope:

- Richiesta automatica delle presenze da parte dell'agente dopo la lezione, job cron e messaggi pianificati diversi dal backup di REQ-OPS-010; copia dei backup fuori dal server.
- Disattivazione degli insegnanti dalla pianificazione, dati di profilo oltre a nome, cognome e telefono, compensi e ore lavorate, permessi differenziati sulle operazioni dello studio; sale, attrezzature e capienza. La sola revoca dell'accesso e la gestione dell'anagrafica riservata al gestore sono invece in scope.
- Pacchetti di lezioni, conteggio delle lezioni residue e pagamenti.
- Presenze future, assenze future non giustificate, collegamento tra un recupero e l'assenza che compensa, chiusure e altre eccezioni della pianificazione settimanale diverse dalle partecipazioni previste di REQ-STUDIO-018.
- Anagrafica degli utilizzatori separata dagli insegnanti, più gestori, ruoli configurabili e uso dell'agente da parte di clienti o altre categorie di persone.
- Dati dei clienti oltre a nome, cognome, regole di allenamento, presenze e assenze.
- Modifica del nome visualizzato del profilo WhatsApp Business su Meta, creazione del server e installazione dei suoi prerequisiti Docker/Compose, DNS, certificati e deploy automatico.
- Avvisi automatici e monitoraggio oltre alle metriche d'uso e alla diagnosi di REQ-OPS-011 e REQ-OPS-013; accesso alla dashboard dall'hostname pubblico; ricostruzione dello storico delle metriche precedente alla loro attivazione.
- Adozione in produzione o come predefinito di un altro modello o livello di thinking: SPIKE-005 si ferma alla raccomandazione.

## Areas

Requisiti funzionali: `REQ-<AREA>-NNN`; non funzionali: `REQ-NFR-NNN`. Aree usate nel progetto:

| Area | Meaning |
| ---- | ------- |
| `DB` | database e migrazioni |
| `AGENT` | ambiente agente e modello |
| `WA` | comunicazione WhatsApp Business |
| `OPS` | operatività e continuità |
| `STUDIO` | pianificazione, presenze e identità degli insegnanti dello studio |
| `NFR` | requisiti non funzionali |
