import React, { useEffect, useState } from 'react'

type Branch = { name: string; directory: boolean }
async function list(path: string) {
  const response = await fetch(import.meta.env.BASE_URL + 'api/harness/editor', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'list', path: path || '.' }),
  })
  if (!response.ok) throw Error(await response.text())
  return response.json() as Promise<Branch[]>
}
export default function FileTree() {
  const [tree, setTree] = useState<Record<string, Branch[]>>({}), [error, setError] = useState('')
  useEffect(() => { list('').then((items) => setTree({ '': items })).catch((e) => setError(String(e))) }, [])
  async function toggle(path: string) {
    if (tree[path]) { setTree((old) => { const next = { ...old }; delete next[path]; return next }) ; return }
    try { setTree((old) => ({ ...old, [path]: [] })); const items = await list(path); setTree((old) => ({ ...old, [path]: items })) } catch (e) { setError(String(e)) }
  }
  function branches(parent: string): React.ReactNode {
    return <ul>{tree[parent]?.map((entry) => { const path = parent ? parent + '/' + entry.name : entry.name; return <li key={path}>
      <button className={entry.directory ? 'directory' : 'file'} onClick={() => entry.directory ? toggle(path) : window.dispatchEvent(new CustomEvent('atlante:open-file', { detail: path }))}>
        <span>{entry.directory ? (tree[path] ? '⌄' : '›') : '·'}</span>{entry.name}
      </button>{entry.directory && tree[path] && branches(path)}
    </li> })}</ul>
  }
  return <div className="file-tree"><div className="tree-root">EXPLORER <small>WORKSPACE</small></div>{error ? <p className="tree-error">{error}</p> : branches('')}</div>
}
