import test, { beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  configured,
  searchProducts,
  productIntent,
  parseMeta,
  verifyChallenge,
  sendText,
} from './index.ts'

// Fake, process-local credentials. Every test blocks network access.
const fake = {
  SHOPIFY_STORE_DOMAIN: 'demo.myshopify.com',
  SHOPIFY_STOREFRONT_PRIVATE_TOKEN: 'test-storefront-secret',
  SHOPIFY_API_VERSION: '2026-07',
  WHATSAPP_APP_SECRET: 'test-meta-app-secret',
  WHATSAPP_VERIFY_TOKEN: 'test-verification-token',
  WHATSAPP_ACCESS_TOKEN: 'test-cloud-api-token',
  WHATSAPP_PHONE_NUMBER_ID: '11111111',
  WHATSAPP_BUSINESS_ACCOUNT_ID: '22222222',
  WHATSAPP_GRAPH_VERSION: 'v25.0',
}
const fetchOriginal = globalThis.fetch
const env = { ...process.env }
beforeEach(() => {
  Object.assign(process.env, fake)
  globalThis.fetch = async () => {
    throw new Error('Unexpected network call')
  }
})
afterEach(() => {
  globalThis.fetch = fetchOriginal
  for (const name of Object.keys(fake)) {
    if (env[name] === undefined) delete process.env[name]
    else process.env[name] = env[name]
  }
})

test('providers independently fail closed on missing, malformed or unsafe configuration', () => {
  assert.deepEqual(configured(), { shopify: true, whatsapp: true })
  for (const host of [
    'https://fake.myshopify.com',
    'example.org',
    'shop.myshopify.com.evil',
    'x.myshopify.com/path',
    'u@x.myshopify.com',
    '127.0.0.1',
  ]) {
    process.env.SHOPIFY_STORE_DOMAIN = host
    assert.deepEqual(configured(), { shopify: false, whatsapp: true })
  }
  process.env.SHOPIFY_STORE_DOMAIN = fake.SHOPIFY_STORE_DOMAIN
  process.env.WHATSAPP_VERIFY_TOKEN = fake.WHATSAPP_APP_SECRET
  assert.deepEqual(configured(), { shopify: true, whatsapp: false })
  delete process.env.SHOPIFY_STOREFRONT_PRIVATE_TOKEN
  assert.deepEqual(configured(), { shopify: false, whatsapp: false })
})

test('product intent extracts short commerce requests only', async () => {
  for (const message of [
    '/product navy jacket',
    'Do you have the navy jacket in medium?',
    'What is the price of a navy jacket?',
    'Is a size M available?',
    '/product کالی قمیض',
  ]) {
    assert.equal(productIntent(message), true, message)
  }
  for (const message of [
    'Hello',
    'What are the hours?',
    'What do you have for delivery?',
    'How much is shipping?',
    'Order 232612',
    'Price for customer ab@example.com',
    'available on 213-555-0111?',
    'Is my order in stock?',
    '/product',
    'do you have a b c d e f g h i j',
  ]) {
    assert.equal(productIntent(message), false, message)
    assert.deepEqual(await searchProducts(message), [])
  }
})

const jacket = {
  id: 'gid://shopify/Product/47',
  title: 'Field Jacket',
  onlineStoreUrl: 'https://store.example/products/field-jacket?campaign=demo',
  variants: {
    nodes: [
      {
        id: 'gid://shopify/ProductVariant/8',
        title: 'Navy / S',
        availableForSale: true,
        selectedOptions: [
          { name: 'Color', value: 'Navy' },
          { name: 'Size', value: 'S' },
        ],
        price: { amount: '99.95', currencyCode: 'CAD' },
      },
      {
        id: 'gid://shopify/ProductVariant/9',
        title: 'Navy / M',
        availableForSale: false,
        selectedOptions: [
          { name: 'Color', value: 'Navy' },
          { name: 'Size', value: 'M' },
        ],
        price: { amount: '100.00', currencyCode: 'CAD' },
      },
    ],
  },
}
function storefront(nodes: unknown[]) {
  return Response.json({
    data: { shop: { primaryDomain: { host: 'store.example' } }, search: { nodes } },
  })
}

test('read-only search is bounded and uses fixed GraphQL and exact variant data', async () => {
  const seen: Array<{ url: string; options?: RequestInit }> = []
  globalThis.fetch = async (url, options) => {
    seen.push({ url: String(url), options })
    return storefront([jacket])
  }
  const rows = await searchProducts('Do you have the navy jacket in medium?', undefined, '192.0.2.1')
  assert.equal(seen.length, 1)
  const call = seen[0]
  assert.equal(call.url, 'https://demo.myshopify.com/api/2026-07/graphql.json')
  assert.equal(call.options?.method, 'POST')
  assert.equal(call.options?.redirect, 'error')
  assert.equal(
    new Headers(call.options?.headers).get('Shopify-Storefront-Private-Token'),
    fake.SHOPIFY_STOREFRONT_PRIVATE_TOKEN,
  )
  assert.equal(new Headers(call.options?.headers).get('Shopify-Storefront-Buyer-IP'), '192.0.2.1')
  const payload = JSON.parse(String(call.options?.body))
  assert.match(payload.query, /^query UnoSearch/)
  assert.doesNotMatch(payload.query, /mutation|navy|orders|customers/i)
  assert.deepEqual(payload.variables, { query: '"navy" OR "jacket" OR "m"' })
  assert.deepEqual(rows, [
    {
      id: jacket.id,
      variantId: jacket.variants.nodes[1].id,
      title: 'Field Jacket · Navy / M',
      price: '100.00 CAD',
      available: false,
      url: 'https://store.example/products/field-jacket?variant=9',
    },
  ])
  assert.equal((await searchProducts('/product navy jacket small'))[0].available, true)
  assert.deepEqual(await searchProducts('/product green jacket'), [])
  assert.deepEqual(await searchProducts('/product bike'), [])
})

test('never invent missing availability, substitute untrusted links or conceal a failed query', async () => {
  globalThis.fetch = async () =>
    storefront([
      {
        ...jacket,
        onlineStoreUrl: 'https://store.example.evil/products/fake',
        variants: { nodes: [{ ...jacket.variants.nodes[0], availableForSale: undefined }] },
      },
    ])
  const rows = await searchProducts('/product jacket')
  assert.equal(rows[0].available, null)
  assert.equal(rows[0].url, '')
  for (const response of [
    new Response('provider detail', { status: 429 }),
    Response.json({
      errors: [{ message: fake.SHOPIFY_STOREFRONT_PRIVATE_TOKEN }],
      data: { search: { nodes: [] } },
    }),
    new Response('x'.repeat(1_048_577)),
    new Response('not json'),
  ]) {
    globalThis.fetch = async () => response
    await assert.rejects(searchProducts('/product jacket'), {
      message: 'The provider did not return a confirmed result.',
    })
  }
})

test('follow an opaque variant cursor only for the returned product', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return calls === 1
      ? storefront([
          {
            ...jacket,
            variants: {
              nodes: [jacket.variants.nodes[0]],
              pageInfo: { hasNextPage: true, endCursor: 'page2' },
            },
          },
        ])
      : Response.json({
          data: { product: { id: jacket.id, variants: { nodes: [jacket.variants.nodes[1]] } } },
        })
  }
  assert.equal(
    (await searchProducts('/product jacket medium'))[0].variantId,
    jacket.variants.nodes[1].id,
  )
  assert.equal(calls, 2)
})

const challenge = () =>
  new URLSearchParams({
    'hub.mode': 'subscribe',
    'hub.verify_token': fake.WHATSAPP_VERIFY_TOKEN,
    'hub.challenge': '654321',
  })
test('strict subscription challenge rejects mismatches and ambiguous parameters', () => {
  assert.equal(verifyChallenge(challenge()), '654321')
  for (const key of ['hub.mode', 'hub.verify_token', 'hub.challenge']) {
    const params = challenge()
    params.append(key, 'mismatch')
    assert.equal(verifyChallenge(params), null)
    params.delete(key)
    assert.equal(verifyChallenge(params), null)
  }
  const invalid = challenge()
  invalid.set('hub.verify_token', fake.WHATSAPP_ACCESS_TOKEN)
  assert.equal(verifyChallenge(invalid), null)
})

const inbound = {
  id: 'wamid.test==',
  timestamp: '1711111111',
  from: '15551234567',
  type: 'text',
  text: { body: 'Jacket price?' },
}
function webhook(phone = fake.WHATSAPP_PHONE_NUMBER_ID, account = fake.WHATSAPP_BUSINESS_ACCOUNT_ID) {
  return Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: account,
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: phone },
                messaging_product: 'whatsapp',
                messages: [inbound, inbound, { ...inbound, id: 'wamid.media', type: 'image' }],
                statuses: [{ id: 'wamid.response', status: 'delivered' }],
              },
            },
          ],
        },
      ],
    }),
  )
}
const sign = (body: Buffer) =>
  'sha256=' + createHmac('sha256', fake.WHATSAPP_APP_SECRET).update(body).digest('hex')

test('authenticate exact bytes before decoding, then enforce both account and number', () => {
  const body = webhook()
  for (const invalid of ['', 'sha1=00000', sign(Buffer.from('tampered'))]) {
    assert.throws(() => parseMeta(body, invalid), /authentication failed/)
  }
  assert.throws(
    () => parseMeta(Buffer.concat([body, Buffer.from(' ')]), sign(body)),
    /authentication failed/,
  )
  const broken = Buffer.from('invalid upstream payload')
  assert.throws(() => parseMeta(broken, sign(body)), /authentication failed/)
  assert.throws(() => parseMeta(broken, sign(broken)), /Malformed webhook/)
  for (const unmatched of [webhook('999'), webhook(undefined, '999')]) {
    assert.deepEqual(parseMeta(unmatched, sign(unmatched)), { messages: [], statuses: [] })
  }
  assert.deepEqual(parseMeta(body, sign(body)), {
    messages: [{ id: inbound.id, from: inbound.from, text: 'Jacket price?', at: 1711111111000 }],
    statuses: [{ id: 'wamid.response', status: 'delivered' }],
  })
})

test('Meta sends only plain text to the bound channel and returns a provider ID', async () => {
  let captured: { url: string; options?: RequestInit } | undefined
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options }
    return Response.json({ messages: [{ id: 'wamid.received=' }] })
  }
  assert.equal(await sendText(inbound.from, 'The price is 100 CAD.'), 'wamid.received=')
  assert.equal(captured?.url, 'https://graph.facebook.com/v25.0/11111111/messages')
  assert.equal(captured?.options?.redirect, 'error')
  assert.equal(
    new Headers(captured?.options?.headers).get('Authorization'),
    'Bearer ' + fake.WHATSAPP_ACCESS_TOKEN,
  )
  assert.deepEqual(JSON.parse(String(captured?.options?.body)), {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: inbound.from,
    type: 'text',
    text: { body: 'The price is 100 CAD.', preview_url: false },
  })
})

test('ambiguous send outcome is never retried automatically, aborted and invalid calls are dropped', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return Response.json({ messages: [] })
  }
  await assert.rejects(sendText('https://evil.example', 'test'), /Invalid WhatsApp/)
  await assert.rejects(sendText(inbound.from, 'ok', AbortSignal.abort()), /provider/)
  assert.equal(calls, 0)
  await assert.rejects(sendText(inbound.from, 'Hello'), /unknown/)
  assert.equal(calls, 1)
})
