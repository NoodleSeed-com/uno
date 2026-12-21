import { storefrontConfig } from './shopify.ts'
import { metaConfig } from './whatsapp.ts'

export { productIntent, searchProducts, type StoreProduct } from './shopify.ts'
export { parseMeta, sendText, verifyChallenge, type MetaBatch } from './whatsapp.ts'

/** Local setup only. A positive result makes no claim about upstream authorization. */
export function configured(): { shopify: boolean; whatsapp: boolean } {
  return { shopify: !!storefrontConfig(), whatsapp: !!metaConfig() }
}
