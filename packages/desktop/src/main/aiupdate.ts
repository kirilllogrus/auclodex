import { randomBytes } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { request } from "node:https"
import { pipeline } from "node:stream/promises"
import { app, ipcMain, safeStorage } from "electron"
import updater from "electron-updater"
import { isRendererUrl } from "./windows/scheme"
import { createModelTunnel } from "./aiupdate-tunnel"

const modelURL = "https://openrouter.ai/api/v1/chat/completions"
const originKey = (value: string) => /^sk-or-[A-Za-z0-9_-]{8,500}$/.test(value)

// The desktop and its bundled prod CLI share this private service registration.
export const pathForAiupdateState = () => join(app.getPath("userData"), "state")
export const aiupdateServiceFile = () => join(pathForAiupdateState(), "opencode", "service-prod.json")

let key: string | undefined
const keyFile = () => join(app.getPath("userData"), "aiupdate-key.enc")
const access = randomBytes(32).toString("hex")
let updateVersion: string | undefined
let updateBusy = false

/* Restore when the profile and payment APIs are deployed.
async function request(path: string, method: "GET" | "POST" = "GET", credential = key) {
  if (!credential) return { status: 401 }
  try {
    const response = await fetch(origin + path, {
      method,
      headers: { authorization: `Bearer ${credential}` },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    })
    return { status: response.status, data: response.ok ? await response.json() as unknown : undefined }
  } catch {
    return { status: 503 }
  }
}

*/

export async function initializeAiupdate() {
  for (const dir of ["DATA", "CONFIG", "CACHE", "STATE"]) {
    process.env[`XDG_${dir}_HOME`] = join(app.getPath("userData"), dir.toLowerCase())
  }
  const { Service } = await import("@opencode/client/service")
  await Service.stop({ file: aiupdateServiceFile(), pty: "clear" }).catch(() => undefined)
  if (safeStorage.isEncryptionAvailable()) {
    key = await readFile(keyFile()).then((value) => safeStorage.decryptString(value)).catch(() => undefined)
  }
  const tunnel = createModelTunnel(app.isPackaged
    ? join(process.resourcesPath, "aiupdate-tunnel")
    : process.env.AUCLAUDEX_XRAY_RESOURCES ?? join(app.getAppPath(), "resources", "aiupdate-tunnel"))
  const relay = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/chat/completions" || req.headers.authorization !== `Bearer ${access}`) {
      res.writeHead(404).end()
      return
    }
    const credential = key
    if (!credential || !originKey(credential)) {
      res.writeHead(401).end()
      return
    }
    const agent = await tunnel.connect().catch(() => undefined)
    if (res.destroyed || (req.destroyed && !req.complete)) return
    if (!agent) {
      res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "AI UPDATE tunnel unavailable" } }))
      return
    }
    const upstream = request(modelURL, {
      agent,
      rejectUnauthorized: true,
      method: "POST",
      headers: { authorization: `Bearer ${credential}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(300000),
    }, (reply) => {
      res.writeHead(reply.statusCode ?? 502, { "content-type": reply.headers["content-type"] ?? "application/json" })
      void pipeline(reply, res).catch(() => res.destroy())
    })

    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502).end()
      else res.destroy()
    })
    res.once("close", () => upstream.destroy())
    req.once("error", () => upstream.destroy())
    req.pipe(upstream)
  })
  await new Promise<void>((resolve, reject) => {
    relay.once("error", reject)
    relay.listen(0, "127.0.0.1", resolve)
  })
  const address = relay.address()
  if (!address || typeof address === "string") throw new Error("AI UPDATE relay unavailable")
  process.env.AUCLAUDEX_RELAY = `http://127.0.0.1:${address.port}/v1`
  process.env.AUCLAUDEX_RELAY_TOKEN = access
  app.once("will-quit", () => {
    tunnel.close()
    relay.closeAllConnections()
    relay.close()
  })

  ipcMain.handle("aiupdate:request", async (event, action: unknown, input?: unknown) => {
    if (!isRendererUrl(event.senderFrame?.url, true) || event.senderFrame !== event.sender.mainFrame) return { status: 403 }
    if (action === "update" || action === "installUpdate") {
      if (!app.isPackaged || updateBusy) return { status: 503 }
      updateBusy = true
      const { autoUpdater } = updater
      autoUpdater.allowDowngrade = false
      autoUpdater.autoDownload = false
      autoUpdater.autoInstallOnAppQuit = false
      try {
        if (action === "update") {
          const result = await autoUpdater.checkForUpdates()
          updateVersion = result?.isUpdateAvailable ? result.updateInfo.version : undefined
          return { status: 200, data: updateVersion }
        }
        if (!updateVersion) return { status: 404 }
        await autoUpdater.downloadUpdate()
        autoUpdater.quitAndInstall()
        return { status: 200 }
      } catch {
        return { status: 503 }
      } finally {
        updateBusy = false
      }
    }

    /* Restore when these server endpoints are deployed.
    if (action === "profile") return request("/v1/me")
    if (action === "payment") return request("/v1/payments", "POST")
    if (action === "order" && typeof input === "string" && /^[a-z0-9-]{1,80}$/i.test(input))
      return request(`/v1/payments/${input}`)
    if (action !== "connect" || typeof input !== "string" || !/^\S{8,512}$/.test(input)) return { status: 400 }
    const result = await request("/v1/me", "GET", input)
    if (result.status !== 200) return result
    */

    if (action === "key-status") return key && originKey(key) ? { status: 200, data: key.slice(-4) } : { status: 404 }

    if (action === "sign-out") {
      await rm(keyFile(), { force: true })
      key = undefined
      return { status: 200 }
    }

    if (action !== "save-key" || typeof input !== "string" || !originKey(input)) return { status: 400 }
    if (!safeStorage.isEncryptionAvailable()) return { status: 500 }
    try {
      await mkdir(app.getPath("userData"), { recursive: true })
      await writeFile(keyFile(), safeStorage.encryptString(input))
      key = input
    } catch {
      return { status: 500 }
    }
    return { status: 200, data: input.slice(-4) }
  })
}
