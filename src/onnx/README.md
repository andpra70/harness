# Esploratore ONNX

Il componente Explorer carica un modello locale o un link Hugging Face, decodifica il grafo e mostra nodi e tensori tramite LiteGraph. L’ispettore spiega il nodo selezionato. Il comando WebGPU prepara una sessione di ONNX Runtime nel browser.

Avvia Vite dalla radice con `bun run dev` e apri `/`. Il download remoto passa da `/api/model`, registrato in vite.config.ts per sviluppo e preview. Il solo hosting statico richiede un backend equivalente.
