# Lavorare su Atlante

## Organizzazione

Mantieni i componenti dell’esploratore in `src/onnx`, l’interfaccia agenti in `harness/ui`, il trasporto HTTP in `harness/web`, l’orchestrazione in `harness/runtime` e gli strumenti locali in `harness/mcp`. Conserva gli entry point pubblici CLI e stdio. Aggiorna il README del sottoprogetto quando cambiano comandi, dipendenze o comportamento osservabile.

## Clean code

Usa nomi che descrivano l’operazione e il dato. Separa rendering, chiamate al modello e accesso al filesystem. Riutilizza la stessa implementazione per operazioni equivalenti di editor e MCP. Verifica gli input al confine del modulo e conserva la causa degli errori. Un risultato MCP positivo deve precedere qualsiasi dichiarazione di scrittura riuscita.

## Formato e pulizia

Usa TypeScript e TSX, indentazione di due spazi, virgolette singole e le regole di `.prettierrc.json`. Mantieni le skill in Markdown e i comandi riproducibili dalla directory indicata. Non versionare modelli, log delle sessioni, dipendenze installate o build. Evita modifiche di formato fuori dal lavoro richiesto.

## Verifica

Esegui `bun run build` dalla radice. Per modifiche a MCP prova creazione, rifiuto della sovrascrittura e percorsi non validi in un workspace temporaneo. Per modifiche all’orchestrazione verifica anche il percorso CLI o web con autorizzazione singola e controlla i file prodotti.
