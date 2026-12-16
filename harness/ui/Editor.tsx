import { isExcludedName } from '../mcp/source-name'
import React, { useEffect, useState } from 'react'

type Branch = { name: string; directory: boolean }
type Document = { path: string; content: string; saved: string; version: string | null }
async function request(action: string, path: string, extra: Record<string, unknown> = {}) {
  const res = await fetch(import.meta.env.BASE_URL + 'api/harness/editor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, path, ...extra }),
  })
  if (!res.ok) throw Error(await res.text())
  return res.json()
}
export default function Editor() {
  const [tree, setTree] = useState<Record<string, Branch[]>>({}),
    [folder, setFolder] = useState('')
  const [doc, setDoc] = useState<Document>(),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false)
  const dirty = !!doc && (doc.content !== doc.saved || doc.version === null)
  async function load(path: string) {
    const children = await request('list', path || '.')
    setTree((old) => ({ ...old, [path]: children }))
  }
  useEffect(() => {
    load('').catch((e) => setStatus(String(e)))
  }, [])
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = ''
    }
    if (dirty) window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  async function perform(action: () => Promise<void>) {
    setBusy(true)
    setStatus('')
    try {
      await action()
    } catch (e) {
      setStatus(String(e))
    } finally {
      setBusy(false)
    }
  }
  const discard = () => !dirty || window.confirm('Abbandonare le modifiche a ' + doc?.path + '?')
  function create(directory: boolean) {
    if (!directory && !discard()) return
    const name = window.prompt(directory ? 'Nome della nuova cartella' : 'Nome del nuovo file')
    if (!name) return
    if (name.includes('/') || isExcludedName(name)) {
      setStatus('Nome non valido')
      return
    }
    const path = folder ? folder + '/' + name : name
    if (directory) {
      if (window.confirm('Creare la cartella ' + path + '?'))
        perform(async () => {
          await request('mkdir', path, { confirmed: true })
          await load(folder)
        })
    } else setDoc({ path, content: '', saved: '', version: null })
  }
  async function save() {
    if (
      !doc ||
      !window.confirm(
        (doc.version ? 'Sostituire il contenuto di ' : 'Creare il file ') +
          doc.path +
          ' con il testo visualizzato?',
      )
    )
      return
    await perform(async () => {
      await request('write', doc.path, {
        content: doc.content,
        version: doc.version,
        confirmed: true,
      })
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(doc.content))
      setDoc({
        ...doc,
        saved: doc.content,
        version: Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join(''),
      })
      await load(doc.path.split('/').slice(0, -1).join('/'))
      setStatus('Salvato')
    })
  }
  function branches(parent: string): React.ReactNode {
    return (
      <ul>
        {tree[parent]?.map((entry) => {
          const path = parent ? parent + '/' + entry.name : entry.name
          return (
            <li key={path}>
              <button
                disabled={busy}
                type="button"
                aria-expanded={entry.directory ? !!tree[path] : undefined}
                className={doc?.path === path ? 'active' : ''}
                onClick={() =>
                  perform(async () => {
                    if (entry.directory) {
                      setFolder(path)
                      if (tree[path])
                        setTree((old) => {
                          const next = { ...old }
                          delete next[path]
                          return next
                        })
                      else await load(path)
                    } else if (discard()) {
                      const file = await request('read', path)
                      setDoc({ path, ...file, saved: file.content })
                      setFolder(parent)
                    }
                  })
                }
              >
                {entry.directory ? (tree[path] ? '▾ ' : '▸ ') : '· '}
                {entry.name}
              </button>
              {entry.directory && tree[path] && branches(path)}
            </li>
          )
        })}
      </ul>
    )
  }
  return (
    <div className="source-editor">
      <div className="source-tree">
        <button
          onClick={() => {
            setFolder('')
            perform(() => load(''))
          }}
        >
          Sorgenti /
        </button>
        {branches('')}
      </div>
      <div className="source-pane">
        <div className="source-tools">
          <strong>
            {doc?.path || 'Nessun file aperto'}
            {dirty ? ' •' : ''}
          </strong>
          <button disabled={busy} onClick={() => create(false)}>
            Nuovo file
          </button>
          <button disabled={busy} onClick={() => create(true)}>
            Nuova cartella
          </button>
          <button disabled={busy || !dirty} onClick={save}>
            Salva
          </button>
        </div>
        <small>Cartella selezionata · {folder || '.'}</small>
        {doc ? (
          <textarea
            aria-label={'Codice di ' + doc.path}
            spellCheck={false}
            disabled={busy}
            value={doc.content}
            onChange={(e) => setDoc({ ...doc, content: e.target.value })}
          />
        ) : (
          <p>Apri un sorgente dall’albero o crea un file.</p>
        )}
        <output role="status">{status}</output>
      </div>
    </div>
  )
}
