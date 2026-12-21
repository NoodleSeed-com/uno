// Provider responses and access credentials stay in this process.
export type JsonObject = Record<string, unknown>

export function object(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function field(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value)
}

export function secret(value: unknown): value is string {
  return field(value, /^[\x21-\x7e]{16,4096}$/)
}

/** One attempt. Never redirect a credential or include upstream payloads in errors. */
export async function providerRequest(
  url: string,
  auth: Record<string, string>,
  payload: JsonObject,
  signal?: AbortSignal,
): Promise<JsonObject> {
  const timeout = AbortSignal.timeout(10_000)
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    stop.throwIfAborted()
    const response = await fetch(url, {
      method: 'POST',
      signal: stop,
      redirect: 'error',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...auth },
      body: JSON.stringify(payload),
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      throw new Error()
    }

    // Bound actual bytes, including decompressed responses with no Content-Length.
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > 1_048_576) {
        await reader.cancel()
        throw new Error()
      }
      chunks.push(part.value)
    }
    const data: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    )
    if (!object(data) || data.error || data.errors) throw new Error()
    stop.throwIfAborted()
    return data
  } catch {
    throw new Error('The provider did not return a confirmed result.')
  }
}
