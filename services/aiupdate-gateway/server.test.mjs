import { expect, test } from "bun:test"
import { createGateway } from "./server.mjs"

const account = { key: "test-agent", providerKey: "test-provider", model: "test/model", plan: "Test" }
const prompt = (key = account.key, signal) =>
  new Request("http://localhost/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: "default", messages: [{ role: "user", content: "Hi" }], stream: true, tools: [] }),
    signal,
  })

test("authenticated chat streams tool calls using the server-side model and credential", async () => {
  const chunk = 'data: {"model":"test/model","provider":"test-provider","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"read"}}]}}]}\n\n'
  const gateway = createGateway(account, async (url, init) => {
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions")
    expect(init.headers.authorization).toBe("Bearer test-provider")
    expect(JSON.parse(init.body)).toMatchObject({ model: "test/model", stream: true, tools: [] })
    return new Response(chunk, { headers: { "content-type": "text/event-stream" } })
  })
  expect((await gateway(prompt("incorrect"))).status).toBe(401)
  const reply = await gateway(prompt())
  expect(reply.headers.get("content-type")).toBe("text/event-stream")
  expect(await reply.text()).toBe('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"read"}}]}}],"model":"default"}\n\n')
})

test("budget exhaustion and disconnect are propagated", async () => {
  const exhausted = createGateway(account, async () => new Response(null, { status: 402 }))
  expect((await exhausted(prompt())).status).toBe(402)
  const controller = new AbortController()
  let upstreamSignal
  const request = createGateway(account, async (_, init) => {
    upstreamSignal = init.signal
    return new Response(new ReadableStream(), { headers: { "content-type": "text/event-stream" } })
  })
  const reply = await request(prompt(account.key, controller.signal))
  controller.abort()
  expect(upstreamSignal.aborted).toBe(true)
  await reply.body.cancel()
})
