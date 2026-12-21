import assert from 'node:assert/strict'
import dns, { type LookupAddress } from 'node:dns'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { importSite } from '../src/import-site.ts'

type Response = {
  status?: number
  headers?: Record<string, string>
  body?: string | Buffer
  ips?: string[]
  all?: boolean
}
function offline(t: TestContext, fixtures: Response[]) {
  const requests: string[] = []
  const connections: string[] = []
  const options: https.RequestOptions[] = []
  t.mock.method(
    dns,
    'lookup',
    (_host: string, _opts: unknown, callback: (e: Error | null, list: LookupAddress[]) => void) => {
      const ips = fixtures[requests.length - 1]?.ips ?? ['93.184.216.34']
      callback(
        null,
        ips.map((address) => ({ address, family: isIP(address) })),
      )
    },
  )
  t.mock.method(
    https,
    'request',
    (url: URL, opts: https.RequestOptions, respond: (source: Readable) => void) => {
      const fixture = fixtures[requests.length]
      requests.push(url.href)
      options.push(opts)
      if (!fixture) throw Error('Unexpected request')
      const req = Object.assign(new EventEmitter(), {
        end() {
          if (!opts.lookup) throw Error('No pinned lookup')
          const all = fixture.all ?? false
          opts.lookup(url.hostname, { all }, (error, addresses) => {
            if (error) {
              req.emit('error', error)
              return
            }
            if (typeof addresses === 'string') connections.push(addresses)
            else connections.push(...addresses.map((item) => item.address))
            const page = Buffer.from(fixture.body ?? '<p>Open every weekday</p>')
            const response = Object.assign(Readable.from([page.subarray(0, 12), page.subarray(12)]), {
              statusCode: fixture.status ?? 200,
              headers: { 'content-type': 'text/html; charset=utf-8', ...fixture.headers },
            })
            respond(response)
          })
        },
      })
      return req
    },
  )
  return { requests, connections, options }
}

test('public website input, pinned TLS and static readable content with no extra network calls', async (t) => {
  const { requests, connections, options } = offline(t, [
    {
      body:
        '<!doctype html><html><head><title>Books &amp; More</title>' +
        '<meta name="description" content="The local shop &amp; café"><script src="/track.js">secret()</script></head>' +
        '<body><header>HEADER</header><nav>Links</nav><main><h1>Welcome</h1><article>Read <em>books</em>.</article>' +
        '<p>Weekdays &middot; 9–5</p><form>Account info</form><template>Hidden</template><p hidden>Secret</p>' +
        '<div aria-hidden="true">Pop-up</div><p style=" color:red; display : none !important">Ghost</p>' +
        '<style>css</style><noscript>Enable scripts</noscript><iframe src="https://127.0.0.1">Frame</iframe>' +
        '<img src="/load.png"></main><footer>12 Reading Road</footer></body></html>',
    },
  ])
  const page = await importSite('books-store.com/catalog#visit')
  assert.deepEqual(requests, ['https://books-store.com/catalog'])
  assert.deepEqual(connections, ['93.184.216.34'])
  assert.equal(options[0].agent, false)
  assert.equal(options[0].servername, 'books-store.com')
  assert.equal(options[0].rejectUnauthorized, true)
  assert.equal(options[0].auth, undefined)
  assert.deepEqual(page, {
    url: requests[0],
    title: 'Books & More',
    description: 'The local shop & café',
    text: 'Welcome\nRead books.\nWeekdays · 9–5\n12 Reading Road',
  })
})

test('refuse non-HTTPS, IPs, userinfo, private hostnames and nonstandard origins before any request', async (t) => {
  const { requests } = offline(t, [])
  const invalid = [
    'http://books-store.com',
    'https://u:p@books-store.com',
    'file:///etc/passwd',
    'https://books-store.com:8443',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://0x7f000001',
    'https://2130706433',
    'localhost',
    'local.internal',
    'https://example.local',
    'https://example.invalid',
    'https://bad.lan',
    'https://x.home.arpa',
    'https://host./',
    'https://@books-store.com',
    'https://books-store.com/?token=abc',
    'javascript:alert(1)',
    'https://books-store.com\\@private',
    'https://bad\n.host.com',
  ]
  for (const input of invalid) await assert.rejects(importSite(input), /public HTTPS page/)
  assert.equal(requests.length, 0)
})

test('reject mixed and special-purpose DNS responses at socket lookup before connecting', async (t) => {
  const invalid = [
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.100.1.2',
    '168.63.129.16',
    '169.254.169.254',
    '172.16.10.11',
    '192.168.0.1',
    '198.18.12.34',
    '192.0.2.2',
    '203.0.113.6',
    '224.2.3.4',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:7f00:1',
    '64:ff9b::7f00:1',
    'fe80::1',
    'fc00::2',
    '2001:db8::2',
    '2002:7f00:1::',
    '3fff::1',
    'ff00::2',
    'bad ip',
  ]
  const sets = [[], ...invalid.map((ip) => [ip]), ['93.184.216.34', '::ffff:10.1.2.3']]
  const { connections } = offline(
    t,
    sets.map((ips) => ({ ips, all: true })),
  )
  for (const _ of sets) await assert.rejects(importSite('https://books-store.com'), /Could not read/)
  assert.deepEqual(connections, [])
})

test('re-resolve each hop, preserve strict HTTPS and detect rebinding', async (t) => {
  const { requests, connections } = offline(t, [
    {
      status: 301,
      headers: { location: 'https://www.books-store.com/shop' },
      ips: ['2606:4700:4700::1111'],
      all: true,
    },
    { status: 302, headers: { location: '/more' } },
    { ips: ['127.0.0.1'] },
  ])
  await assert.rejects(importSite('books-store.com'), /Could not read/)
  assert.deepEqual(requests, [
    'https://books-store.com/',
    'https://www.books-store.com/shop',
    'https://www.books-store.com/more',
  ])
  assert.deepEqual(connections, ['2606:4700:4700::1111', '93.184.216.34'])
})

test('block cross-site, local, credentialed, downgrade and looping redirects', async (t) => {
  const locations = [
    'https://unrelated-store.com',
    'http://books-store.com',
    'https://a:b@books-store.com',
    'https://[::1]',
    '//169.254.169.254',
    '/loop',
    '/loop',
    '/loop',
    '/loop',
  ]
  const { requests } = offline(
    t,
    locations.map((location) => ({ status: 302, headers: { location } })),
  )
  for (let i = 0; i < 5; i++)
    await assert.rejects(importSite('books-store.com'), /different site|public HTTPS page/)
  await assert.rejects(importSite('books-store.com'), /redirects too many/)
  assert.equal(requests.length, 9)
  assert(requests.every((url) => new URL(url).hostname === 'books-store.com'))
})

test('reject incorrect type, response code, encoded data, oversized declarations and actual byte overflow', async (t) => {
  offline(t, [
    { status: 404 },
    { headers: { 'content-type': 'application/pdf' } },
    { headers: { 'content-encoding': 'gzip' } },
    { headers: { 'content-length': '1048577' } },
    { body: 'x'.repeat(1048577) },
    { body: Buffer.from([255, 254, 255]) },
    { body: '<title>Shop</title><script>untrusted()</script>' },
  ])
  for (const pattern of [
    /Could not read/,
    /readable HTML/,
    /readable HTML/,
    /exceeds/,
    /exceeds/,
    /readable HTML/,
    /No readable/,
  ]) {
    await assert.rejects(importSite('books-store.com'), pattern)
  }
})
test('fallback heading, metadata and assistant-compatible draft bounds', async (t) => {
  offline(t, [
    {
      body:
        '<meta property="og:description" content="Welcome"><h1>' +
        'a'.repeat(150) +
        '</h1><p>' +
        'b'.repeat(18000) +
        '</p>',
    },
  ])
  const page = await importSite('books-store.com')
  assert.equal(page.title.length, 120)
  assert.equal(page.description, 'Welcome')
  assert.equal(page.text.length, 16000)
})

test('article-only pages preserve embedded headers and omit page chrome or unrelated headings', async (t) => {
  offline(t, [
    {
      body:
        '<header><h1>Site brand</h1></header><h1>Unrelated promotion</h1><div>Featured campaign</div>' +
        '<article hidden><h1>Hidden teaser</h1></article><article><header role=" banner "><h1>Studio hours</h1>' +
        '<p>Open Monday to Friday.</p></header><article><p>Visits by appointment.</p></article>' +
        '<footer>Last updated in June</footer></article><div>Join our mailing list</div>' +
        '<article><h2>Saturday</h2><p>Open until noon.</p></article><footer>42 Reading Road</footer>',
    },
  ])
  const page = await importSite('books-store.com')
  assert.equal(page.title, 'Studio hours')
  assert.equal(
    page.text,
    'Studio hours\nOpen Monday to Friday.\nVisits by appointment.\nLast updated in June\nSaturday\nOpen until noon.\n42 Reading Road',
  )
})
test('main wins over sibling articles, with visible internal headings and no login overlay', async (t) => {
  offline(t, [
    {
      body:
        '<article><h1>Other story</h1></article><main><article><header role="banner"><h1>Clay workshop</h1>' +
        '<p>Two sessions every week.</p></header><footer>Book ahead.</footer></article></main>' +
        '<div role=" DIALOG "><form><input type="password"></form>Sign in</div><footer>Call the studio</footer>',
    },
  ])
  const page = await importSite('books-store.com')
  assert.equal(page.title, 'Clay workshop')
  assert.equal(page.text, 'Clay workshop\nTwo sessions every week.\nBook ahead.\nCall the studio')
})
test('body fallback excludes global headers and an empty primary region never imports unrelated promotions', async (t) => {
  offline(t, [
    {
      body: '<header><h1>Header only</h1></header><div role="banner">Special offer</div><h1>Directions</h1><p>Opposite the library.</p>',
    },
    { body: '<div>Sale ends soon</div><main><form><input type="password"></form></main>' },
  ])
  const page = await importSite('books-store.com')
  assert.equal(page.title, 'Directions')
  assert.equal(page.text, 'Directions\nOpposite the library.')
  await assert.rejects(importSite('books-store.com'), /No readable page text/)
})
