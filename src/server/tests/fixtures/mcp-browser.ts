import { chromium } from 'playwright'

const launch = chromium.launch.bind(chromium)
chromium.launch = async (options) => {
  const browser = await launch(options)
  const newPage = browser.newPage.bind(browser)
  browser.newPage = async (pageOptions) => {
    const page = await newPage(pageOptions)
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== 'https://mcp.test') return route.abort()
      const capability =
        url.pathname === '/tools'
          ? `
        <script>
          Object.defineProperty(navigator, 'modelContext', {
            value: {
              listTools: async () => [{ name: 'echo' }],
              callTool: async (name, args) => ({ name, value: args.value })
            }
          })
        </script>`
          : ''
      await route.fulfill({
        contentType: 'text/html',
        body:
          `
          <title>Modulo MCP</title>
          <label>Nome <input></label>
          <button type="button">Conferma</button>
          <output></output>
          <script>
            const input = document.querySelector('input')
            const output = document.querySelector('output')
            document.querySelector('button').onclick = () => {
              output.textContent = 'Confermato: ' + input.value
            }
            document.addEventListener('keydown', (event) => {
              if (event.key === 'Escape') output.textContent = 'Annullato'
            })
          </script>
        ` + capability,
      })
    })
    return page
  }
  return browser
}
