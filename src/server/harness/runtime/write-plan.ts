export type WriteTarget = { tool: 'file_write' | 'file_mkdir'; path: string }
export const planSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['targets'],
  properties: {
    targets: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['tool', 'path'],
        properties: {
          tool: { type: 'string', enum: ['file_write', 'file_mkdir'] },
          path: { type: 'string', minLength: 1 },
        },
      },
    },
  },
}
export const planPrompt =
  'Estrai le creazioni o modifiche di file e cartelle richieste nel workspace. Rispondi con targets in ordine di esecuzione (file_write crea automaticamente le directory genitrici; pianifica file_mkdir solo per cartelle richieste esplicitamente), usando i percorsi relativi richiesti. Per domande informative, esempi da mostrare in chat, analisi o operazioni negate restituisci targets vuoto. Non aggiungere file arbitrari.'
