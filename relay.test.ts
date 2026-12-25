import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";

// 실제 EXAONE 서버 대신 쓰는 가짜 서버. 네트워크와 API 키가 필요 없다.
type Seen = { at: number; authorization: string | null; body: string };
let seen: Seen[] = [];
let replies: Response[] = [];
const upstream = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    seen.push({ at: Date.now(), authorization: request.headers.get("authorization"), body: await request.text() });
    return replies.shift() ?? new Response("done");
  },
});

const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
const port = probe.port;
probe.stop(true);
const base = `http://127.0.0.1:${port}`;
const relay = Bun.spawn([process.execPath, "relay.ts"], {
  cwd: import.meta.dir,
  env: { ...process.env, EXAONE_RELAY_PORT: String(port), EXAONE_RELAY_UPSTREAM: `http://127.0.0.1:${upstream.port}` },
  stdout: "pipe",
});

beforeAll(async () => {
  // 시작 로그가 나오면 요청을 받을 준비가 된 것이다.
  const reader = relay.stdout.getReader();
  await reader.read();
  reader.releaseLock();
});
beforeEach(() => {
  seen = [];
  replies = [];
});
afterAll(() => {
  relay.kill();
  upstream.stop(true);
});

const post = (body: string) =>
  fetch(`${base}/v1/chat/completions`, { method: "POST", body, headers: { authorization: "Bearer test" } });

test("동시에 온 요청을 1.1초 간격으로 보내고 인증 헤더와 본문을 그대로 넘긴다", async () => {
  const responses = await Promise.all([post("a"), post("b")]);
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  expect(seen.map((s) => s.body).sort()).toEqual(["a", "b"]);
  expect(seen.every((s) => s.authorization === "Bearer test")).toBe(true);
  expect(seen[1].at - seen[0].at).toBeGreaterThanOrEqual(1000);
});

test("초당 제한 429는 기다렸다가 다시 시도한다", async () => {
  replies = [new Response("rate limit", { status: 429, headers: { "retry-after-ms": "50" } })];
  const response = await post("a");
  expect(response.status).toBe(200);
  expect(seen).toHaveLength(2);
});

test("하루 한도 초과는 다시 시도하지 않고 그대로 돌려준다", async () => {
  replies = [new Response("day limit exceeded", { status: 429 })];
  const response = await post("a");
  expect(response.status).toBe(429);
  expect(await response.text()).toBe("day limit exceeded");
  expect(seen).toHaveLength(1);
});
