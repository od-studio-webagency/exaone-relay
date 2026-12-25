// EXAONE allows one request per second per key, while some clients open each new task with two
// concurrent requests (title + main turn) and never retry rate-limit errors. This relay
// spaces request starts and retries transient 429s. It forwards the client's Authorization
// header and stores no key.

const UPSTREAM = Bun.env.EXAONE_RELAY_UPSTREAM ?? "https://api.exaone.ai";
const PORT = Number(Bun.env.EXAONE_RELAY_PORT ?? "18780");
const MIN_GAP_MS = 1100;
const MAX_ATTEMPTS = 6;
const MAX_WAIT_MS = 60_000;

let nextStartAt = 0;
let queue: Promise<void> = Promise.resolve();

function log(message: string): void {
  console.log(`${new Date().toISOString()} ${message}`);
}

function waitForSlot(): Promise<void> {
  const slot = queue.then(async () => {
    const delay = nextStartAt - Date.now();
    if (delay > 0) await Bun.sleep(delay);
    nextStartAt = Date.now() + MIN_GAP_MS;
  });
  queue = slot;
  return slot;
}

function transientRetryDelayMs(response: Response, body: string, attempt: number): number | undefined {
  if (/day limit/i.test(body)) return undefined;
  if (/busy/i.test(body)) return Math.min(2000 * 2 ** (attempt - 1), 16_000);
  const hintedMs = Number(response.headers.get("retry-after-ms") ?? Number.NaN);
  if (Number.isFinite(hintedMs)) return hintedMs + 100;
  const hintedSeconds = Number(response.headers.get("retry-after") ?? Number.NaN);
  return Number.isFinite(hintedSeconds) ? hintedSeconds * 1000 + 100 : 1000;
}

function clientHeaders(upstream: Headers): Headers {
  const headers = new Headers(upstream);
  // fetch already decoded the body, so the original encoding headers no longer apply.
  headers.delete("content-encoding");
  headers.delete("content-length");
  return headers;
}

async function relay(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/healthz") return new Response("ok\n");

  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  const headers = new Headers(request.headers);
  headers.delete("host");
  const startedAt = Date.now();

  for (let attempt = 1; ; attempt++) {
    await waitForSlot();
    const upstream = await fetch(UPSTREAM + url.pathname + url.search, {
      method: request.method,
      headers,
      body,
      signal: request.signal,
    });

    if (upstream.status === 429 && attempt < MAX_ATTEMPTS) {
      const text = await upstream.text();
      const delay = transientRetryDelayMs(upstream, text, attempt);
      if (delay !== undefined && Date.now() - startedAt + delay <= MAX_WAIT_MS) {
        log(`${request.method} ${url.pathname} 429 attempt ${attempt}, retry in ${delay}ms: ${text.slice(0, 160)}`);
        await Bun.sleep(delay);
        continue;
      }
      log(`${request.method} ${url.pathname} 429 attempt ${attempt}, passed to client: ${text.slice(0, 160)}`);
      return new Response(text, { status: 429, headers: clientHeaders(upstream.headers) });
    }

    log(`${request.method} ${url.pathname} ${upstream.status} attempt ${attempt} after ${Date.now() - startedAt}ms`);
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: clientHeaders(upstream.headers),
    });
  }
}

Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  // Reasoning models can stay silent for a long time before the first token.
  idleTimeout: 0,
  fetch: relay,
  error(error) {
    log(`relay error: ${error.message}`);
    return new Response(JSON.stringify({ error: { message: `exaone-relay: ${error.message}`, type: "relay_error" } }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
  },
});

log(`exaone-relay listening on http://127.0.0.1:${PORT} -> ${UPSTREAM}`);
