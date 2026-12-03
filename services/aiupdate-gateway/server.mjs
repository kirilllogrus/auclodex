import { timingSafeEqual, createHash } from "node:crypto"

const digest = (key) => createHash("sha256").update(key).digest()
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } })
const error = (code, status) => json({ error: { code, message: code } }, status)

function publicCompletion(value, requestedModel) {
  if ("error" in value) return { error: { message: "model_unavailable", code: "model_unavailable" } }
  const { model, provider, ...completion } = value
  return { ...completion, model: requestedModel }
}

function publicEvents(body, requestedModel) {
  let pending = ""
  function event(line) {
    if (!line.startsWith("data:")) return line
    const data = line.slice(5).trim()
    if (data === "[DONE]") return "data: [DONE]"
    try {
      return "data: " + JSON.stringify(publicCompletion(JSON.parse(data), requestedModel))
    } catch {
      return 'data: {"error":{"message":"model_unavailable","code":"model_unavailable"}}'
    }
  }
  return body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({
    transform(chunk, controller) {
      pending += chunk
      const lines = pending.split("\n")
      pending = lines.pop()
      for (const line of lines) controller.enqueue(event(line) + "\n")
    },
    flush(controller) {
      if (pending) controller.enqueue(event(pending))
    },
  })).pipeThrough(new TextEncoderStream())
}

// Phase one uses a single, pre-provisioned account. Billing will replace this
// lookup with the AI-UPDATE account store.
export function createGateway(account, upstream = fetch) {
  const expected = digest(account.key)
  return async (request) => {
    const path = new URL(request.url).pathname
    if (path === "/health" && request.method === "GET") return json({ status: "ok" })
    const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]
    if (!bearer || !timingSafeEqual(digest(bearer), expected)) return error("invalid_key", 401)
    if (path === "/v1/me" && request.method === "GET") {
      try {
        const reply = await upstream("https://openrouter.ai/api/v1/key", {
          headers: { authorization: `Bearer ${account.providerKey}` },
          redirect: "error",
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
        })
        if (!reply.ok) return error("profile_unavailable", 502)
        const { data } = await reply.json()
        if (typeof data.limit !== "number" || typeof data.limit_remaining !== "number")
          return error("profile_unavailable", 502)
        return json({
          name: account.name,
          email: account.email,
          plan: account.plan,
          balance: Math.max(0, data.limit_remaining),
          currency: "USD",
        })
      } catch {
        return error("profile_unavailable", 502)
      }
    }
    if (path !== "/v1/chat/completions" || request.method !== "POST") return error("unknown_route", 404)
    const body = await request.json().catch(() => undefined)
    if (!body || typeof body.model !== "string" || !Array.isArray(body.messages)) return error("invalid_request", 400)
    if (body.model !== "default" && !/^[\w.-]+\/[\w.:-]+$/.test(body.model)) return error("invalid_request", 400)
    if (account.enabled === false) return error("access_disabled", 403)
    try {
      const reply = await upstream("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${account.providerKey}`, "content-type": "application/json" },
        body: JSON.stringify({ ...body, model: body.model === "default" ? account.model : body.model, models: undefined, provider: undefined }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(300000)]),
        redirect: "error",
      })
      if (!reply.ok) {
        await reply.body?.cancel()
        if (reply.status === 402) return error("limit_exhausted", 402)
        if (reply.status === 429) return error("rate_limited", 429)
        return error("model_unavailable", 502)
      }
      const type = reply.headers.get("content-type") ?? ""
      if (!type.includes("text/event-stream")) return json(publicCompletion(await reply.json(), body.model))
      if (!reply.body) return error("model_unavailable", 502)
      return new Response(publicEvents(reply.body, body.model), {
        headers: {
          "content-type": reply.headers.get("content-type") ?? "application/json",
          "cache-control": "no-store",
          "x-accel-buffering": "no",
        },
      })
    } catch {
      return error("model_unavailable", 502)
    }
  }
}

if (import.meta.main) {
  const { AIUPDATE_AGENT_KEY, AIUPDATE_OPENROUTER_KEY, AIUPDATE_MODEL, AIUPDATE_TEST_EMAIL, AIUPDATE_HERMES_BRIDGE_TOKEN } = process.env
  if (!AIUPDATE_AGENT_KEY || !AIUPDATE_OPENROUTER_KEY || !AIUPDATE_MODEL || !AIUPDATE_TEST_EMAIL || !AIUPDATE_HERMES_BRIDGE_TOKEN)
    throw new Error("Missing gateway account configuration")
  Bun.serve({
    hostname: "127.0.0.1",
    port: 18082,
    maxRequestBodySize: 16 * 1024 * 1024,
    idleTimeout: 255,
    fetch: createGateway({
      key: AIUPDATE_AGENT_KEY,
      providerKey: AIUPDATE_OPENROUTER_KEY,
      model: AIUPDATE_MODEL,
      name: "AI UPDATE",
      email: AIUPDATE_TEST_EMAIL,
      plan: "Test",
    }, (url, init) => fetch("http://127.0.0.1:18083" + new URL(url).pathname, {
      ...init,
      headers: { ...init.headers, "x-aiupdate-bridge": AIUPDATE_HERMES_BRIDGE_TOKEN },
      redirect: "error",
    })),
  })
}
