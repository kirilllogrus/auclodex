"""Loopback HTTP bridge to the existing AI UPDATE Hermes transport."""

import os
from hmac import compare_digest

from agent.aiupdate_cascade import build_client
from fastapi import FastAPI, Request
from fastapi.responses import Response, StreamingResponse

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
OPENROUTER = "https://openrouter.ai"
BRIDGE_TOKEN = os.environ["AIUPDATE_HERMES_BRIDGE_TOKEN"]
if len(BRIDGE_TOKEN) < 32 or not BRIDGE_TOKEN.isascii():
    raise RuntimeError("AIUPDATE_HERMES_BRIDGE_TOKEN must contain at least 32 ASCII characters")


@app.api_route("/api/v1/key", methods=["GET"])
@app.api_route("/api/v1/chat/completions", methods=["POST"])
async def forward(request: Request):
    supplied = request.headers.get("x-aiupdate-bridge", "")
    if not supplied.isascii() or not compare_digest(supplied, BRIDGE_TOKEN):
        return Response(status_code=401)

    url = OPENROUTER + request.url.path
    content = await request.body() if request.method == "POST" else None
    if content and len(content) > 16 * 1024 * 1024:
        return Response(status_code=413)

    client = build_client(OPENROUTER, async_mode=True)
    try:
        upstream = await client.send(
            client.build_request(request.method, url, content=content, headers={
                "Authorization": request.headers.get("authorization", ""),
                "Content-Type": "application/json",
            }),
            stream=True,
        )
    except Exception:
        await client.aclose()
        return Response(status_code=502)

    async def stream():
        try:
            async for chunk in upstream.aiter_bytes():
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(
        stream(),
        status_code=upstream.status_code,
        media_type=upstream.headers.get("content-type", "application/json"),
        headers={"X-Accel-Buffering": "no"},
    )
