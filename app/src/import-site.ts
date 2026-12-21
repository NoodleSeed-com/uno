// Adapted from Duo's public origin validation and Runtime's bounded fetch,
// DNS pinning and HTML evidence roots. Copyright 2026 TheNoodleSeed Corporation.
// Apache-2.0. Single-page previews and opt-in site crawls share this transport.
import dns from 'node:dns'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import { Problem, check } from './contracts.ts'
import { parseWebsiteOrigin } from './origin.ts'

const limit = 1024 * 1024
const badURL = 'Enter a public HTTPS page without credentials, a custom port or a query string.'
const unsupported = 'This page is not readable HTML. Paste the text instead.'
const failed = 'Could not read this public page. Check the address or paste the text instead.'
const tooLarge = 'This page exceeds 1 MB. Choose a smaller page or paste the text.'

export type Page = { url: string; title: string; text: string; description: string }

export function target(raw: string, current?: URL): URL {
  check(typeof raw === 'string' && raw.length <= 2048, badURL)
  const value = raw.trim()
  check(value.length && !/[\u0000-\u0020\u007f\\]/.test(value), badURL)
  const address = current || /^[a-z][\w+.-]*:/i.test(value) ? value : 'https://' + value
  check(current || /^https:\/\/[^/]/i.test(address), badURL)
  check(!/^(?:https:)?\/\/[^/?#]*@/i.test(address) && URL.canParse(address, current), badURL)
  const url = new URL(address, current)
  check(
    url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      url.hostname.length <= 253 &&
      !/(?:^|\.)(?:localdomain|onion|test|invalid|arpa)$/.test(url.hostname),
    badURL,
  )
  try {
    parseWebsiteOrigin(url.origin)
  } catch {
    throw new Problem(400, badURL)
  }
  const host = (u: URL) => u.hostname.replace(/^www\./, '')
  check(
    !current || host(url) === host(current),
    'That page redirects to a different site. Review and enter the destination directly.',
  )
  url.hash = ''
  url.search = ''
  return url
}

// Reject special-use IPv4, including provider infrastructure and the shared address space.
// For IPv6, only global unicast is eligible, excluding transition and reserved prefixes.
const blocked = new BlockList()
for (const range of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '168.63.129.16/32',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.31.196.0/24',
  '192.52.193.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '192.175.48.0/24',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
  '2001::/23',
  '2001:db8::/32',
  '2002::/16',
  '2620:4f:8000::/48',
  '3fff::/20',
]) {
  const [address, bits] = range.split('/')
  blocked.addSubnet(address, Number(bits), address.includes(':') ? 'ipv6' : 'ipv4')
}
function publiclyRoutable({ address, family }: dns.LookupAddress) {
  if (isIP(address) !== family || address.includes('%')) return false
  if (family === 4) return !blocked.check(address, 'ipv4')
  return family === 6 && /^[23][a-f0-9]{3}:/i.test(address) && !blocked.check(address, 'ipv6')
}

// Validate at the socket's only lookup. Reject mixed private/public answers entirely.
// Keep the original hostname for TLS and start a fresh connection on every redirect.
const pinned: LookupFunction = (host, options, done) => {
  dns.lookup(host, { all: true, verbatim: true }, (error, list) => {
    if (error || !list.length || !list.every(publiclyRoutable)) {
      done(new Error('Public DNS resolution required'), [])
      return
    }
    if (options.all) done(null, list)
    else done(null, list[0].address, list[0].family)
  })
}

export type ResourceKind = 'page' | 'robots' | 'sitemap'
type Hop = { location: string } | { html: string; robots: string; status: number }
export async function readResource(
  url: URL,
  signal: AbortSignal,
  kind: ResourceKind = 'page',
): Promise<Hop> {
  signal.throwIfAborted()
  url = target(url.href)
  const maxBytes = kind === 'robots' ? 512 * 1024 : limit
  const media = {
    page: 'text/html',
    robots: 'text/plain',
    sitemap: 'application/xml, text/xml',
  }
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const req = https.request(
      url,
      {
        agent: false,
        method: 'GET',
        lookup: pinned,
        servername: url.hostname,
        rejectUnauthorized: true,
        signal,
        maxHeaderSize: 16384,
        headers: {
          Accept: media[kind],
          'Accept-Encoding': 'identity',
          'User-Agent': 'Uno-Page-Importer/1.0',
        },
      },
      resolve,
    )
    req.once('error', reject)
    req.end()
  })
  try {
    const { statusCode, headers } = response
    if ([301, 302, 303, 307, 308].includes(statusCode ?? 0)) {
      check(headers.location, 'This page returned an incomplete redirect.', 422)
      return { location: headers.location }
    }
    if (kind !== 'page' && (statusCode === 404 || statusCode === 410))
      return { html: '', robots: '', status: statusCode }
    check(statusCode === 200, failed + (statusCode ? ' HTTP ' + statusCode + '.' : ''), 422)
    const type = headers['content-type'] ?? ''
    check(
      (kind === 'page'
        ? /^text\/html(?:\s*;|$)/i
        : kind === 'robots'
          ? /^text\/plain(?:\s*;|$)/i
          : /^(?:application\/(?:[a-z0-9.-]+\+)?xml|text\/xml)(?:\s*;|$)/i
      ).test(type.trim()) &&
        (!headers['content-encoding'] || /^identity$/i.test(headers['content-encoding'])),
      unsupported,
      415,
    )
    const charset = type.match(/;\s*charset\s*=\s*["']?([^;"'\s]+)/i)?.[1] ?? 'utf-8'
    check(Number(headers['content-length'] ?? 0) <= maxBytes, tooLarge, 413)
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.byteLength
      check(size <= maxBytes, tooLarge, 413)
      chunks.push(chunk)
    }
    try {
      return {
        html: new TextDecoder(charset, { fatal: true }).decode(Buffer.concat(chunks)),
        robots: String(headers['x-robots-tag'] ?? ''),
        status: statusCode,
      }
    } catch {
      throw new Problem(415, unsupported)
    }
  } finally {
    response.destroy()
  }
}

type Element = DefaultTreeAdapterTypes.Element
type Node = DefaultTreeAdapterTypes.Node
const ignore = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'canvas',
  'iframe',
  'form',
  'nav',
  'dialog',
  'button',
  'select',
  'textarea',
  'input',
  'object',
  'embed',
  'audio',
  'video',
  'aside',
  'head',
])
const block = new Set([
  'p',
  'div',
  'br',
  'li',
  'ul',
  'ol',
  'tr',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'section',
  'article',
  'header',
  'footer',
  'blockquote',
  'pre',
  'address',
  'main',
  'dl',
  'dt',
  'dd',
])
const attr = (el: Element, key: string) => el.attrs.find((a) => a.name === key)?.value ?? ''
function hidden(el: Element) {
  return (
    el.attrs.some((a) => a.name === 'hidden' || a.name === 'inert') ||
    attr(el, 'aria-hidden').trim().toLowerCase() === 'true' ||
    /^(navigation|dialog)$/i.test(attr(el, 'role').trim()) ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\s*(?:!important\s*)?(?:;|$)/i.test(
      attr(el, 'style'),
    )
  )
}
function clean(text: string, max: number) {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, '')
}

type Parsed = { page: Page; links: string[]; directives: string; oversized: boolean }
const maxCrawlBytes = 256 * 1024
function extract(html: string, url: URL, crawl: boolean): Parsed {
  const max = crawl ? maxCrawlBytes + 1 : 16000
  const doc = parse(html, { scriptingEnabled: true })
  const articles: Element[] = []
  const footers: { element: Element; inMain: boolean; inArticle: boolean }[] = []
  const omitted = new WeakSet<Element>()
  let title = '',
    heading = '',
    description = '',
    social = '',
    main: Element | undefined,
    body: Element | undefined
  function render(node: Node, captureHeading = false): string {
    const pieces: string[] = []
    const stack: Array<Node | string> = [node]
    while (stack.length) {
      const n = stack.pop()!
      if (typeof n === 'string') {
        pieces.push(n)
        continue
      }
      if (n.nodeName === '#text' && 'value' in n) {
        pieces.push(n.value)
        continue
      }
      if ('tagName' in n) {
        if (ignore.has(n.tagName) || omitted.has(n)) continue
        if (captureHeading && n.tagName === 'h1' && !heading) heading = clean(render(n), 120)
        if (block.has(n.tagName)) {
          pieces.push('\n')
          stack.push('\n')
        }
      }
      if ('childNodes' in n)
        for (let i = n.childNodes.length - 1; i >= 0; i--) stack.push(n.childNodes[i])
    }
    return pieces
      .join('')
      .split('\n')
      .map((line) => clean(line, max))
      .filter(Boolean)
      .join('\n')
  }
  // Navigation anchors are useful for discovery, never as answer text.
  // Parse only plain links. No CSS, scripts, forms, iframes or remote assets run.
  const links = new Set<string>()
  const robots: string[] = []
  if (crawl) {
    const walk: Node[] = [doc]
    let base: string | undefined
    while (walk.length) {
      const n = walk.pop()!
      if ('tagName' in n) {
        if (
          ['template', 'script', 'style', 'noscript', 'form', 'svg', 'iframe', 'object'].includes(
            n.tagName,
          ) ||
          n.attrs.some((a) => a.name === 'hidden' || a.name === 'inert') ||
          attr(n, 'aria-hidden') === 'true'
        )
          continue
        if (n.tagName === 'meta' && /^(?:robots|uno-page-importer)$/i.test(attr(n, 'name').trim()))
          robots.push(attr(n, 'content'))
        if (n.tagName === 'base' && base === undefined && attr(n, 'href')) base = attr(n, 'href')
        if (
          n.tagName === 'a' &&
          links.size < 1000 &&
          !n.attrs.some((a) => a.name === 'download') &&
          !/(?:^|\s)(?:nofollow|ugc|sponsored)(?:\s|$)/i.test(attr(n, 'rel'))
        ) {
          const link = attr(n, 'href').trim()
          if (link.length && link.length <= 2048 && !link.startsWith('#')) links.add(link)
        }
      }
      if ('childNodes' in n)
        for (let i = n.childNodes.length - 1; i >= 0; i--) walk.push(n.childNodes[i])
    }
    if (base !== undefined) {
      try {
        const origin = target(base, url)
        const raw = [...links]
        links.clear()
        for (const ref of raw) if (URL.canParse(ref, origin)) links.add(new URL(ref, origin).href)
      } catch {
        links.clear()
      }
    }
  }
  // Keep the first main region, otherwise visible articles, otherwise body.
  // Track ancestry during the walk so nested sections and footers render once.
  type Visit = { node: Node; inArticle: boolean; inMain: boolean; inFooter: boolean; inContent: boolean }
  const stack: Visit[] = [
    { node: doc, inArticle: false, inMain: false, inFooter: false, inContent: false },
  ]
  while (stack.length) {
    const visit = stack.pop()!
    const { node } = visit
    let { inArticle, inMain, inFooter, inContent } = visit
    if ('tagName' in node) {
      const tag = node.tagName,
        role = attr(node, 'role').trim().toLowerCase()
      const pageHeader = (tag === 'header' || role === 'banner') && !inContent
      if (pageHeader || hidden(node) || (tag !== 'head' && ignore.has(tag))) {
        omitted.add(node)
        continue
      }
      if (tag === 'title') title ||= clean(render(node), 120)
      if (tag === 'meta') {
        if (attr(node, 'name').toLowerCase() === 'description')
          description ||= clean(attr(node, 'content'), 500)
        if (attr(node, 'property').toLowerCase() === 'og:description')
          social ||= clean(attr(node, 'content'), 500)
      }
      if (tag === 'body') body = node
      if (tag === 'main' || role === 'main') {
        main ??= node
        inMain ||= node === main
        inContent = true
      }
      if (tag === 'article') {
        if (!inArticle) articles.push(node)
        inArticle = inContent = true
      }
      if (tag === 'footer') {
        if (!inFooter) footers.push({ element: node, inMain, inArticle })
        inFooter = true
      }
    }
    if ('childNodes' in node)
      for (let i = node.childNodes.length - 1; i >= 0; i--)
        stack.push({ node: node.childNodes[i], inArticle, inMain, inFooter, inContent })
  }
  const roots = main ? [main] : articles.length ? articles : body ? [body] : []
  const sections = roots.map((root) => render(root, true))
  if (main || articles.length)
    for (const footer of footers) {
      if (!(main ? footer.inMain : footer.inArticle)) sections.push(render(footer.element))
    }
  const text = [...new Set(sections.flatMap((s) => s.split('\n')).filter(Boolean))]
    .join('\n')
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim()
  return {
    links: [...links],
    directives: robots.join(','),
    oversized: crawl && Buffer.byteLength(text) > maxCrawlBytes,
    page: {
      url: url.href,
      title: title || heading || url.hostname.slice(0, 120),
      description: description || social,
      text,
    },
  }
}

// Parsing untrusted markup off-thread keeps the server responsive on pathological input.
if (!isMainThread && workerData?.operation === 'uno-extract') {
  parentPort?.postMessage(extract(workerData.html, new URL(workerData.url), workerData.crawl))
}
export function parseBounded(
  html: string,
  url: URL,
  signal: AbortSignal,
  crawl = false,
): Promise<Parsed> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { operation: 'uno-extract', html, url: url.href, crawl },
      execArgv: [],
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16 },
    })
    let complete = false
    const stop = () => {
      void worker.terminate()
      reject(new Error('Aborted'))
    }
    signal.addEventListener('abort', stop, { once: true })
    worker.once('message', (page: Parsed) => {
      complete = true
      resolve(page)
    })
    worker.once('error', reject)
    worker.once('exit', () => {
      signal.removeEventListener('abort', stop)
      if (!complete) reject(new Error('Page processing failed'))
    })
  })
}

export async function importSite(raw: string): Promise<Page> {
  let url = target(raw)
  const signal = AbortSignal.timeout(10_000)
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const result = await readResource(url, signal)
      if ('location' in result) {
        check(hop < 3, 'This page redirects too many times. Enter its final URL.', 422)
        url = target(result.location, url)
        continue
      }
      const { page } = await parseBounded(result.html, url, signal)
      check(page.text, 'No readable page text found. Paste the text instead.', 422)
      return page
    }
    throw new Problem(422, failed)
  } catch (error) {
    if (error instanceof Problem) throw error
    if (signal.aborted)
      throw new Problem(504, 'Page import timed out. Try a smaller page or paste the text.')
    throw new Problem(422, failed)
  }
}
