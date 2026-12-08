# TEC-063 — Prove delle correzioni per gpt-6.1-terra medium

Prove dell'8 dicembre 2026, con soli dati sintetici. Nessuna modifica a modello predefinito, configurazione di produzione, dati, catalogo o controlli.

## Esito

Con le istruzioni finali (`0fe1cb4`) due cataloghi completi **non hanno errori di database**; prima erano 2 e 1. `insegnanti-cognome-e-riconoscimento` non ne ha in cinque esecuzioni su cinque con la stessa revisione. Nessun peggioramento del testo è stabile.

| Istruzioni | Esecuzione | Superati | Solo testo | Database | Turni | Costo USD |
| --- | --- | --- | --- | --- | --- | --- |
| Prima (`f73f336`) | `676180b9` | 49/61 | 10 | 2 | 194 | 1,0438 |
| Prima (`f73f336`) | `47d20e0b` | 51/61 | 9 | 1 | 196 | 1,0105 |
| Intermedie (`e55bc37`) | `dd238ee1` | 56/61 | 4 | 1 | 196 | 1,0387 |
| Intermedie (`e55bc37`) | `2c384875` | 54/61 | 5 | 2 | 190 | 1,0198 |
| **Dopo (`0fe1cb4`)** | `18a0870c` | 58/61 | 3 | 0 | 196 | 1,0380 |
| **Dopo (`0fe1cb4`)** | `a0c4c3c5` | 56/61 | 5 | 0 | 196 | 1,0472 |

## Metodo

- Modello `openai/gpt-6.1-terra`, thinking `medium`; harness `14c6f91` in tutte le esecuzioni, con `CONVERSATION_CONTINUE=1`. Le due esecuzioni di ogni coppia sono parallele, ciascuna con stack propri.
- `CONVERSATION_BUDGET_USD=10` e un solo `CONVERSATION_RESULTS` fuori dal repository. Spesa totale riportata da OpenRouter, diagnosi comprese: **6,78 USD**; nessuna richiesta senza costo.
- Per la diagnosi, con il consenso dell'utente, una modifica non committata ha salvato risposte e query sintetiche in file locali, cancellati prima della chiusura.

## Cause

| Scenario | Causa | Correzione |
| --- | --- | --- |
| `insegnanti-cognome-e-riconoscimento`, turno 3 (database) | Accertata: l'indicazione di una sola regola per abitudine e quella di disattivare per cambiare portavano a sostituire la regola quando si aggiunge un giorno. Il controllo è conforme a REQ-STUDIO-012. | Un giorno o un orario in più è un'aggiunta |
| `insegnanti-sovrapposizione-conferma`, turno 5 (database) | Accertata: una richiesta ripetuta dopo un rifiuto era letta come possibile lezione singola | Distinzione dell'abitudine; stessa conferma alla ripetizione |
| `insegnanti-sovrapposizione-conferma`, turno 1 (database, intermedie) | Accertata: l'esempio SQL della skill convertiva gli orari direttamente, e il driver rifiuta il testo con errore 22000. Presente già prima: di solito il modello riprovava | Cast `::text::time` nella skill e nota in SOUL.md |
| `assenza-anticipata-ambigua-non-attesa`, turno 6 (database) | Un recupero non registrato faceva chiudere la richiesta senza domanda, rendendo ambigua la conferma seguente | Domanda esplicita |
| `aggiornamento-implicito`, turno 1 (database, intermedie) | Accertata: dati corretti, ma il controllo non riconosce un'ora intera seguita dal punto finale nel testo della regola | Orari in ore e minuti |
| `cambio-cliente-gruppo`, turno 2 (database, intermedie) | Accertata: dati corretti, ma il motivo non nominava il cambiamento | Motivo con la sostituzione |
| `presenze-data-odierna` | Accertata: contenuto corretto con una formula diversa da quella cercata dal controllo; la skill non ne fissava una | Formula fissata |
| `consultazione-lezioni-senza-insegnante` | Accertata per il turno 4 (una prova su due): la domanda con il solo nuovo periodo era letta come ambigua | Ripete l'ultima domanda sul periodo |
| `sostituzione-non-attesa-ambigua` | **Non accertata**: superato in tutte le prove, anche prima delle correzioni; escluso quindi un errore stabile. Ipotesi plausibile, non provata: la regola sull'insegnante non censito prevale sulla verifica dell'atteso | Precisata la domanda |

## Errori del solo testo, per scenario

Fallimenti su due cataloghi; tra parentesi i turni.

| Scenario | Prima | Dopo |
| --- | --- | --- |
| `disattivazione-esplicita-storico` | 2 (3) | 2 (3), controllo in contrasto |
| `aggiornamento-implicito` | 2 (3) | 2 (3), controllo in contrasto |
| `assenze-attesi-presenze` | 2 (5) | 1 (5) |
| `assenza-anticipata-singola-annullamento` | 2 (4) | 1 (4) |
| `presenze-attesi-storici` | 1 (2) | 1 (4) |
| `indicazione-mittente-collegato` | 0 | 1 (1) |
| `indicazione-correzione-annullamento` | 2 (6) | 0 |
| `presenze-data-odierna` | 2 (1) | 0 |
| `presenze-nomi-duplicato-futuro` | 2 (5; una anche 1) | 0 |
| `assenza-anticipata-ambigua-non-attesa` | 2 (5; una con database al 6) | 0 |
| `consultazione-insegnante-periodo` | 1 (1) | 0 |
| `consultazione-lezioni-senza-insegnante` | 1 (4) | 0 |
| `insegnanti-cognome-e-riconoscimento` | 1 (5), oltre al database nell'altra | 0 |

Il nuovo errore di `indicazione-mittente-collegato` e quello al turno 4 di `presenze-attesi-storici` compaiono una volta su due: non sono stabili. Nel primo la risposta si rivolge al mittente senza nominarlo; nel secondo l'agente deduce l'orario dall'unica lezione del giorno anziché chiederlo.

## Controlli da riportare all'utente

Non modificati:

1. `disattivazione-esplicita-storico` e `aggiornamento-implicito`, turno 3, pretendono nella risposta il nome del profilo WhatsApp, mentre l'autore è il nome censito: **non possono essere superati** da una risposta corretta. Senza di essi i cataloghi finali avrebbero 1 e 3 scenari falliti.
2. Il confronto lessicale non equipara l'apostrofo tipografico a quello semplice.
3. Il riconoscimento degli orari non accetta un'ora intera seguita da un punto; nel testo delle regole diventa un errore di database con dati corretti.

## Suite

`test:local`, `test:author` e `test:hermes` superate.

## Limiti

- Due cataloghi e cinque esecuzioni dello scenario critico riducono, ma non escludono, errori rari: i tre errori intermedi erano comparsi ciascuno una volta su due.
- Alcune correzioni fissano formule che coincidono con i controlli lessicali: il miglioramento del testo misura anche questo.
- Dopo un errore di testo i turni seguenti hanno nella cronologia la risposta difforme.
