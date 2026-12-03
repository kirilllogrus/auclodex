import { spawn, type ChildProcess } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { createReadStream } from "node:fs"
import { readFile } from "node:fs/promises"
import { connect, createServer } from "node:net"
import { join } from "node:path"
import { setTimeout } from "node:timers/promises"
import { SocksProxyAgent } from "socks-proxy-agent"

const binaryDigest = "1ca7a2cf61ba2c5d20b21a80d405b57933939751081cb289f07bd8ddf7cc3185"

async function loopbackPort() {
  const reservation = createServer()
  await new Promise<void>((resolve, reject) => {
    reservation.once("error", reject)
    reservation.listen(0, "127.0.0.1", resolve)
  })
  const address = reservation.address()
  await new Promise<void>((resolve, reject) => reservation.close((error) => error ? reject(error) : resolve()))

  if (!address || typeof address === "string") throw new Error("Tunnel port unavailable")

  return address.port
}

function listening(port: number) {
  return new Promise<boolean>((resolve) => {
    const probe = connect(port, "127.0.0.1")
    probe.once("connect", () => { probe.destroy(); resolve(true) })
    probe.once("error", () => resolve(false))
  })
}

export function createModelTunnel(directory: string) {
  let child: ChildProcess | undefined
  let pending: Promise<SocksProxyAgent> | undefined
  let agent: SocksProxyAgent | undefined
  let closed = false

  async function start() {
    const binary = join(directory, "xray.exe")
    const hash = createHash("sha256")

    for await (const chunk of createReadStream(binary)) hash.update(chunk)

    if (hash.digest("hex") !== binaryDigest) throw new Error("Tunnel integrity check failed")

    const profile = JSON.parse(await readFile(join(directory, "profile.json"), "utf8"))
    const port = await loopbackPort()
    const password = randomBytes(32).toString("hex")

    const config = {
      ...profile,
      inbounds: [{
        listen: "127.0.0.1", port, protocol: "socks",
        settings: { auth: "password", accounts: [{ user: "auclaudex", pass: password }], udp: false },
      }],
    }

    if (closed) throw new Error("Tunnel closed")

    const worker = spawn(binary, ["run", "-config", "stdin:"], {
      env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP },
      windowsHide: true,
      stdio: ["pipe", "ignore", "ignore"],
    })

    child = worker

    const reset = () => {
      if (child !== worker) return
      child = undefined
      agent?.destroy()
      agent = undefined
    }

    worker.once("error", reset)
    worker.once("exit", reset)
    worker.stdin.on("error", () => worker.kill())
    worker.stdin.end(JSON.stringify(config))

    const deadline = Date.now() + 8000

    while (child === worker && !closed && Date.now() < deadline) {
      if (await listening(port)) {
        if (closed || child !== worker) break
        agent = new SocksProxyAgent(`socks5h://auclaudex:${password}@127.0.0.1:${port}`, { keepAlive: true })

        return agent
      }

      await setTimeout(50)
    }

    worker.kill()
    throw new Error("AI UPDATE tunnel unavailable")
  }

  return {
    connect() {
      if (closed) return Promise.reject(new Error("Tunnel closed"))

      if (agent) return Promise.resolve(agent)

      return pending ??= start().finally(() => { pending = undefined })
    },
    close() {
      closed = true
      agent?.destroy()
      child?.kill()
    },
  }
}
