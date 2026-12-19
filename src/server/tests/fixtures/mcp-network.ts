import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import { syncBuiltinESMExports } from 'node:module'

const publicAddress = { address: '93.184.216.34', family: 4 }
dns.lookup = (async (host: string) => {
  assert.ok(['bun.sh', 'docs.ollama.com'].includes(host), 'Host DNS inatteso: ' + host)
  return [publicAddress]
}) as typeof dns.lookup
syncBuiltinESMExports()

globalThis.fetch = async (input, options) => {
  const url = new URL(String(input))
  if (url.origin === 'https://gmail.googleapis.com') {
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer test-token')
    assert.equal(options?.method ?? 'GET', 'GET')
    const messages = '/gmail/v1/users/me/messages'
    if (url.pathname === messages) {
      assert.equal(url.searchParams.get('q'), 'from:test@example.test')
      assert.equal(url.searchParams.get('maxResults'), '2')
      return Response.json({ messages: [{ id: 'mail/1' }] })
    }
    if (url.pathname === messages + '/missing')
      return new Response('Messaggio assente', { status: 404 })
    assert.equal(url.pathname, messages + '/mail%2F1')
    const headers = [{ name: 'Subject', value: 'Messaggio di prova' }]
    if (url.searchParams.get('format') === 'metadata') {
      assert.ok(url.searchParams.getAll('metadataHeaders').includes('Subject'))
      return Response.json({ id: 'mail/1', snippet: 'Anteprima', payload: { headers } })
    }
    assert.equal(url.searchParams.get('format'), 'full')
    return Response.json({
      id: 'mail/1',
      payload: {
        headers,
        parts: [
          {
            mimeType: 'text/plain',
            body: { data: Buffer.from('Testo è leggibile').toString('base64url') },
          },
          {
            mimeType: 'text/html',
            body: { data: Buffer.from('<p>HTML</p>').toString('base64url') },
          },
        ],
      },
    })
  }
  assert.equal(url.origin, 'https://docs.ollama.com')
  if (url.pathname === '/redirect')
    return new Response(null, { status: 302, headers: { location: '/' } })
  if (url.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /')
  const pages = {
    '/': '<title>Indice</title><script>scartami</script><p>Pagina iniziale</p><a href="/guida">Guida</a>',
    '/guida': '<title>Guida</title><p>Testo della guida</p>',
  }
  assert.ok(Object.hasOwn(pages, url.pathname), 'Pagina inattesa: ' + url.pathname)
  return new Response(pages[url.pathname as keyof typeof pages], {
    headers: { 'content-type': 'text/html' },
  })
}
