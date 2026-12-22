# Lavorare su Atlante

## Organizzazione

- Mantieni il frontend in `src/client` e il backend in `src/server`.
- Metti UI, editor Monaco, terminale xterm e file tree in `src/client/harness`.
- Metti API HTTP, runtime, MCP, skill e test server in `src/server/harness`, `src/server/skills` e `src/server/tests`.
- Mantieni entrypoint pubblici in `src/server/mcp-server.ts` e `src/server/serve.ts`.
- Crea ogni progetto utente in `workspace/<nome-progetto>`; editor, MCP e shell devono lavorare nella directory del progetto selezionato.
- Docker deve avviare Ollama e Harness nello stesso container. In Docker Playwright resta headless. Usa Compose solo per il servizio documentato nel README, con volumi persistenti per workspace e modelli.
- I modelli disponibili provengono da Ollama. Non aggiungere gestione di modelli ONNX o download di modelli nell’interfaccia.

## Clean code

- Usa nomi che descrivano l’operazione e il dato. Separa rendering, chiamate al modello e accesso al filesystem.
- Riutilizza la stessa implementazione per operazioni equivalenti di editor e MCP.
- Verifica gli input al confine del modulo e conserva la causa degli errori.
- Un risultato MCP positivo deve precedere qualsiasi dichiarazione di scrittura riuscita.
- I server MCP indipendenti risiedono in `src/server/mcp`; le istruzioni degli agenti sono in `src/server/skills`.

## Formato e pulizia

- Usa TypeScript e TSX, indentazione di due spazi, virgolette singole e le regole di `.prettierrc.json`.
- Mantieni le skill in Markdown e i comandi riproducibili dalla directory indicata.
- Non versionare modelli, log delle sessioni, dipendenze installate o build.
- Evita modifiche di formato fuori dal lavoro richiesto.

## Verifica

- Esegui `bun run build` dalla radice.
- Per modifiche a MCP prova creazione, rifiuto della sovrascrittura e percorsi non validi in un workspace temporaneo.
- Per modifiche all’orchestrazione verifica il flusso web con autorizzazione singola e controlla i file prodotti.
- Per modifiche al container verifica la configurazione Compose e l’avvio dei servizi quando Docker è disponibile.


## tests

Per ogni mcp fai test che lo verifica.
Lancia sempre i tests prima di rilasciare.
Crea una batteria di test sempre aggiornata alle funzioni mcp, che verificano le funzioni.

## ambiente

usa bun


## test integrazione

fai test integrato con ollama che dato un prompt semplice verifica che funzioni correttamente almeno il set di mcp.

