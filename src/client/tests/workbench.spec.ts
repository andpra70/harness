import { test, expect } from '@playwright/test'
import WebSocket from 'ws'

test('il terminale rifiuta origini esterne', async () => {
  const status = await new Promise<number>((resolve, reject) => {
    const socket = new WebSocket('ws://127.0.0.1:5187/api/harness/terminal', {
      origin: 'https://example.com',
    })
    socket.on('unexpected-response', (_, response) => {
      response.resume()
      socket.terminate()
      resolve(response.statusCode || 0)
    })
    socket.on('open', () => {
      socket.close()
      reject(new Error('Origine esterna accettata'))
    })
    socket.on('error', () => {})
  })
  expect(status).toBe(403)
})

test('chat fissata, log scrollabili, splitter e shell Bash persistente', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.route('**/api/harness/models', (route) =>
    route.fulfill({ json: { models: [{ name: 'test-model' }] } }),
  )
  await page.route('**/api/harness', (route) =>
    route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        [
          ...Array.from({ length: 60 }, (_, i) => ({
            title: 'Operazione ' + i,
            detail: 'Prompt leggibile\nDettaglio',
            time: '12:00',
          })),
          { end: true, ok: true, answer: 'Risposta di verifica' },
        ]
          .map((entry) => JSON.stringify(entry))
          .join('\n') + '\n',
    }),
  )
  await page.goto('http://127.0.0.1:5187')
  const chat = page.locator('.ai-chat')
  await expect(chat).toBeVisible()
  expect((await chat.boundingBox())!.y + (await chat.boundingBox())!.height).toBeCloseTo(900, 0)
  await page.locator('.ai-chat textarea').fill('Verifica layout')
  await page.getByRole('button', { name: 'Invia richiesta' }).click()
  await expect(page.locator('.activity-panel li')).toHaveCount(60)
  expect(
    await page.locator('.activity-panel').evaluate((el) => el.scrollHeight > el.clientHeight),
  ).toBe(true)
  expect((await chat.boundingBox())!.y + (await chat.boundingBox())!.height).toBeCloseTo(900, 0)
  const splitter = await page.locator('.right-resizer').boundingBox()
  const width = (await page.locator('.right-rail').boundingBox())!.width
  await page.mouse.move(splitter!.x + 3, splitter!.y + 90)
  await page.mouse.down()
  await page.mouse.move(splitter!.x - 90, splitter!.y + 90)
  await page.mouse.up()
  expect((await page.locator('.right-rail').boundingBox())!.width).toBeGreaterThan(width + 50)
  await page.screenshot({ path: '/tmp/atlante-logs.png' })
  await page.getByRole('button', { name: 'TERMINALE', exact: true }).click()
  const screen = page.locator('.xterm-screen')
  await expect(screen).not.toContainText('disconnesso')
  await expect(screen).toContainText('$', { timeout: 10000 })
  const input = page.locator('.xterm-helper-textarea')
  await input.focus()
  await page.keyboard.type('cd /tmp')
  await page.keyboard.press('Enter')
  await page.keyboard.type('export ATLANTE_TEST=funziona')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Progetto', exact: true }).click()
  await page.getByRole('button', { name: 'TERMINALE', exact: true }).click()
  await input.focus()
  await page.keyboard.type('pwd; printenv ATLANTE_TEST; ls -d /tmp')
  await page.keyboard.press('Enter')
  await expect(screen).toContainText('funziona')
  await expect(screen).toContainText('/tmp')
  await page.keyboard.type('printf "STATE_%s_%s\\n" "$PWD" "$ATLANTE_TEST"')
  await page.keyboard.press('Enter')
  await expect(screen).toContainText('STATE_/tmp_funziona')
  await page.keyboard.type('sleep 30')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+c')
  await page.keyboard.type('printf "INTERROTTO_%s\\n" "OK"')
  await page.keyboard.press('Enter')
  await expect(screen).toContainText('INTERROTTO_OK')
  await page.screenshot({ path: '/tmp/atlante-terminal.png' })
  expect((await page.locator('.fullscreen-terminal').boundingBox())!.width).toBe(1440)
  expect((await page.locator('.fullscreen-terminal').boundingBox())!.height).toBe(852)
  await page.getByRole('button', { name: 'Progetto', exact: true }).click()
  await page.setViewportSize({ width: 1100, height: 700 })
  expect((await chat.boundingBox())!.y + (await chat.boundingBox())!.height).toBeCloseTo(700, 0)
})

test('il cestino elimina la sessione selezionata dopo conferma', async ({ page }) => {
  await page.goto('http://127.0.0.1:5187/harness/')
  const switcher = page.getByLabel('Sessione', { exact: true })
  await expect(switcher).not.toHaveValue('')
  const previous = await switcher.inputValue()
  await page.getByTitle('Nuova sessione').click()
  await expect(switcher).not.toHaveValue(previous)
  const created = await switcher.inputValue()
  const trash = page.getByRole('button', { name: 'Elimina sessione' })

  page.once('dialog', (dialog) => dialog.dismiss())
  await trash.click()
  await expect(switcher).toHaveValue(created)

  page.once('dialog', (dialog) => dialog.accept())
  const deleted = page.waitForResponse(
    (response) => response.request().method() === 'DELETE' && response.url().endsWith('/' + created),
  )
  await trash.click()
  expect((await deleted).status()).toBe(204)
  await expect(switcher.locator('option[value="' + created + '"]')).toHaveCount(0)
  await expect(switcher).toHaveValue(previous)
})

test('il selettore Skill inserisce il comando nel turno corrente', async ({ page }) => {
  await page.goto('http://127.0.0.1:5187/harness/')
  const composer = page.locator('.ai-chat textarea')
  const skill = page.getByRole('combobox', { name: 'Skill', exact: true })
  await composer.fill('Verifica i test')
  await skill.selectOption('developer')
  await expect(composer).toHaveValue('/skill:developer Verifica i test')
  await skill.selectOption('')
  await expect(composer).toHaveValue('Verifica i test')
})

test('il thinking di Ollama viene mostrato separatamente nella cronologia', async ({ page }) => {
  await page.route('**/api/harness/models', (route) =>
    route.fulfill({ json: { models: [{ name: 'test-model' }] } }),
  )
  const thinking = 'Prima controllo i file.'
  let completed = false
  await page.route('**/api/harness/sessions/*', async (route) => {
    if (!completed) return route.continue()
    const id = route.request().url().split('/').at(-1)
    return route.fulfill({
      json: { id, turns: [{ user: 'Controlla i file', thinking, assistant: 'Verifica completata.' }] },
    })
  })
  await page.route('**/api/harness', (route) => {
    completed = true
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body: [
        { thinkingDelta: thinking },
        { delta: 'Verifica completata.' },
        { end: true, ok: true, answer: 'Verifica completata.' },
      ].map((event) => JSON.stringify(event)).join('\n') + '\n',
    })
  })
  await page.goto('http://127.0.0.1:5187/harness/')
  await page.locator('.ai-chat textarea').fill('Controlla i file')
  await page.getByRole('button', { name: 'Invia messaggio' }).click()
  const activity = page.locator('.activity-panel')
  await expect(activity.getByText('Thinking di Ollama')).toBeVisible()
  await expect(activity.getByText(thinking)).toBeAttached()
  await expect(activity.getByText('Risposta AI')).toBeVisible()
})

test('il flag Thinking viene conservato quando si ricarica la console', async ({ page }) => {
  await page.route('**/api/harness/models', (route) =>
    route.fulfill({ json: { models: [{ name: 'test-model' }] } }),
  )
  await page.goto('http://127.0.0.1:5187/harness/')
  await page.getByRole('button', { name: 'Settings' }).click()
  const thinking = page.getByRole('checkbox', { name: 'Thinking' })
  const original = await thinking.isChecked()
  const save = page.getByRole('button', { name: 'Salva e verifica' })
  try {
    await thinking.setChecked(!original)
    await save.click()
    await expect(page.getByText('Impostazioni salvate · Connessione riuscita')).toBeVisible()
    await page.reload()
    if (!(await thinking.isVisible())) await page.getByRole('button', { name: 'Settings' }).click()
    await expect(thinking).toBeChecked({ checked: !original })
  } finally {
    await thinking.setChecked(original)
    await save.click()
    await expect(page.getByText('Impostazioni salvate · Connessione riuscita')).toBeVisible()
  }
})
