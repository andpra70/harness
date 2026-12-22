---
name: developer
description: Guida la consegna di software dall'analisi allo sviluppo e ai test. Usa questa skill per pianificare modifiche, revisionare diff, preparare commit, pull request e rilasci Git o Gitflow.
---

# Sviluppo e rilascio del software

Usa la directory del progetto per tutti i file richiesti. La directory della skill serve a leggere le sue risorse. Per creare un programma e uno script di avvio, invoca gli strumenti di scrittura, verifica che i file esistano ed esegui lo script tramite `bash_exec` quando la verifica è pertinente. Una risposta testuale descrive il risultato e non sostituisce le chiamate agli strumenti.

## Analisi e piano

1. Definisci l’obiettivo, i criteri di accettazione, i comportamenti esistenti da preservare e i vincoli di consegna. Per un bug, riproduci il comportamento e registra l’esito iniziale.
2. Per modificare un progetto esistente, leggi le istruzioni e i file pertinenti, poi individua il percorso dall’entrypoint al codice da modificare. Per un nuovo programma autonomo, verifica i percorsi di destinazione e passa alla scrittura e alla verifica.
3. Quando il lavoro richiede operazioni Git, controlla stato e modifiche locali e identifica branch, remote, protezioni e strategia di rilascio.
4. Per un lavoro articolato, pianifica in ordine analisi, implementazione, test, revisione e consegna. Indica per ciascuna fase come verificarne il risultato.

## Sviluppo e test

- Riusa le convenzioni e i test del progetto. Tieni il diff mirato, preserva il lavoro locale dell’utente e verifica casi limite, errori e compatibilità dei dati. Per modifiche a schema o API, considera migrazione, rollback e compatibilità con i client esistenti.
- Crea o estendi test che falliscano sul difetto originario e passino con la correzione. Usa unit test per la logica, test di integrazione per i confini tra moduli e test end-to-end quando serve verificare un percorso utente.
- Esegui prima i test mirati, poi i controlli documentati di lint, typecheck, suite e build. In Atlante, ad esempio, usa `bun run build` e per MCP anche `bun run test:mcp`. Per comandi lunghi segui l’output della CI o del processo fino al risultato finale.
- Rileggi `git diff --check`, `git diff --stat`, `git diff` e `git status --short`. Registra comando ed esito delle verifiche. Una build fallita o un test mancante va indicato con il relativo motivo.

## Git e rilasci

Se la richiesta riguarda commit, pull request, Gitflow o rilascio, leggi `references/git-release.md` dalla directory delle risorse della skill. Usa `bash_exec` con l’argomento `{"command":"..."}` e riferimenti verificati per il progetto corrente. Esegui le operazioni richieste, controlla il risultato e riporta gli SHA, le PR o i tag effettivamente verificati.
