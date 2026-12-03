import { createEffect, createSignal, onCleanup, onMount, Show, type ParentProps } from "solid-js"
import { useLanguage } from "@opencode/app/desktop"
import { aiupdateCopy } from "./aiupdate-copy"
import logo from "./aiupdate-logo.png"

export function AiupdateDesktop(props: ParentProps<{ onKeyChange: (saved: boolean) => void }>) {
  const language = useLanguage()
  const t = () => aiupdateCopy[language.locale() === "ru" ? "ru" : "en"]
  const bridge = window.electron.aiupdate
  const [key, setKey] = createSignal("")
  const [suffix, setSuffix] = createSignal("")
  const saved = () => !!suffix()
  createEffect(() => props.onKeyChange(saved()))
  const [logoutFailed, setLogoutFailed] = createSignal(false)
  const [editing, setEditing] = createSignal(false)
  const [checking, setChecking] = createSignal(false)
  const [error, setError] = createSignal(false)

  const [version, setVersion] = createSignal<string>()
  const [ignored, setIgnored] = createSignal<string>()
  const [installing, setInstalling] = createSignal(false)
  const [updateFailed, setUpdateFailed] = createSignal(false)

  const [loadingKey, setLoadingKey] = createSignal(true)

  onMount(() => {
    const refresh = () => void bridge("key-status").catch(() => undefined).then((result) => {
      setSuffix(result?.status === 200 && typeof result.data === "string" ? result.data : "")
      setLoadingKey(false)
    })
    refresh()
    window.addEventListener("focus", refresh)
    onCleanup(() => window.removeEventListener("focus", refresh))

    async function checkUpdate() {
      const result = await bridge("update").catch(() => undefined)

      if (typeof result?.data === "string") setVersion(result.data)
    }

    void checkUpdate()
    const updates = setInterval(checkUpdate, 6 * 60 * 60 * 1000)
    onCleanup(() => clearInterval(updates))
  })

  async function saveKey(event: SubmitEvent) {
    event.preventDefault()
    if (checking() || !key().trim()) return

    setChecking(true)
    setError(false)
    const result = await bridge("save-key", key().trim()).catch(() => undefined)

    if (result?.status === 200 && typeof result.data === "string") {
      setSuffix(result.data)
      setEditing(false)
      setKey("")
    }

    setError(result?.status !== 200)
    setChecking(false)
  }

  const button = "rounded-md border border-border-base px-3 py-1.5 disabled:opacity-50"
  const showKeyForm = () => editing()

  return (
    <>
      {/* Keep the desktop shell mounted so the local startup sequence can finish. */}
      <div class="contents" inert={showKeyForm()} aria-hidden={showKeyForm() || undefined}>
        {props.children}
      </div>
      <Show when={!loadingKey() && !saved() && !editing()}>
        <div class="au-key-warning" role="alert">
          <button type="button" onClick={() => setEditing(true)}>{t().missingKey}</button>
        </div>
      </Show>
      <Show when={showKeyForm()}>
        <div class="fixed inset-0 z-[90] grid place-items-center bg-background-base">
          <main class="w-[min(440px,90vw)] space-y-4 rounded-xl border border-border-base bg-background-base p-6 text-text-base shadow-lg">
            <img src={logo} class="max-h-14 max-w-36 object-contain" alt="AI UPDATE" />
            <h1 class="text-xl">AuClaudex</h1>
            <Show when={!loadingKey()}>
              <Show when={!saved() || editing()}>
                <form class="space-y-4" onSubmit={saveKey}>
                  <label class="block">
                    {t().subscriptionKey}
                    <input
                      class="block w-full rounded-md border border-border-base p-2"
                      type="password"
                      value={key()}
                      placeholder={t().subscriptionKeyPlaceholder}
                      onInput={(event) => setKey(event.currentTarget.value)}
                      autocomplete="off"
                    />
                  </label>
                  <Show when={error()}><p role="alert">{t().keySaveFailed}</p></Show>
                  <div class="flex flex-wrap gap-2">
                    <button type="submit" class={button} disabled={checking() || !key().trim()}>{t().saveKey}</button>
                      <button type="button" class={button} disabled={checking()} onClick={() => {
                        setEditing(false)
                        setKey("")
                        setError(false)
                      }}>{t().close}</button>
                  </div>
                </form>
              </Show>
            </Show>
          </main>
        </div>
      </Show>
      <Show when={!loadingKey() && !editing()}>
        <button type="button" class="au-account-trigger" popovertarget="au-account-panel" aria-label={t().profile} title={t().profile}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="9.5" r="2.8" />
            <path d="M5.8 18.2a6.8 6.8 0 0 1 12.4 0" />
          </svg>
        </button>
        <section id="au-account-panel" class="au-account-panel" popover="auto" aria-label={t().profile}>
          <h2>{t().settings}</h2>
          <div class="au-account-key">
            <span>{t().subscriptionKey}</span>
            <span>{saved() ? "••••…" + suffix() : t().unset}</span>
          </div>
          <button type="button" onClick={() => setEditing(true)}>{saved() ? t().change : t().add}</button>
          <Show when={saved()}>
            <button type="button" class="au-logout" onClick={async (event) => {
              const panel = event.currentTarget.closest("[popover]")
              const result = await bridge("sign-out").catch(() => undefined)
              setLogoutFailed(result?.status !== 200)
              if (result?.status !== 200) return
              setSuffix("")
              if (panel instanceof HTMLElement) panel.hidePopover()
            }}>{t().logout}</button>
            <Show when={logoutFailed()}><p role="alert">{t().logoutFailed}</p></Show>
          </Show>
        </section>
      </Show>
      <Show when={version() && version() !== ignored()}>
        <div class="fixed inset-0 z-[96] grid place-items-center bg-black/50">
          <section class="w-[min(440px,90vw)] space-y-3 rounded-xl border border-border-base bg-background-base p-6 text-text-base shadow-lg" role="dialog" aria-modal="true" aria-label={t().newVersion}>
            <h2>{t().newVersion} {version()}</h2>
            <Show when={updateFailed()}><p role="alert">{t().updateFailed}</p></Show>
            <button class={button} disabled={installing()} onClick={async () => {
              setInstalling(true)
              setUpdateFailed(false)
              const result = await bridge("installUpdate").catch(() => undefined)
              if (result?.status !== 200) setUpdateFailed(true)
              setInstalling(false)
            }}>{t().update}</button>
            <button class={button} disabled={installing()} onClick={() => setIgnored(version())}>{t().later}</button>
          </section>
        </div>
      </Show>
    </>
  )
}

/* Restore when the profile, payment, and login APIs are deployed.
type Profile = { name: string; email: string; plan: string; balance: number; currency: string }
type Order = { id: string; status: string; amount?: number; currency?: string; qrPng?: string; paymentUrl?: string }
const bridge = window.electron.aiupdate

function isProfile(value: unknown): value is Profile {
  const p = value as Partial<Profile> | undefined
  return !!p && typeof p.name === "string" && typeof p.email === "string" &&
    typeof p.plan === "string" && typeof p.balance === "number" && Number.isFinite(p.balance) &&
    typeof p.currency === "string" && /^[A-Z]{3}$/.test(p.currency)
}

export function AiupdateDesktop(props: ParentProps) {
  const language = useLanguage()
  const t = () => aiupdateCopy[language.locale() === "ru" ? "ru" : "en"]
  const [profile, setProfile] = createSignal<Profile>()
  const [checking, setChecking] = createSignal(true)
  const [changing, setChanging] = createSignal(false)
  const [key, setKey] = createSignal("")
  const [error, setError] = createSignal(false)
  const [order, setOrder] = createSignal<Order>()
  const [paymentFailed, setPaymentFailed] = createSignal(false)
  const [paying, setPaying] = createSignal(false)
  const [version, setVersion] = createSignal<string>()
  const [ignored, setIgnored] = createSignal<string>()
  const [installing, setInstalling] = createSignal(false)
  const [updateFailed, setUpdateFailed] = createSignal(false)

  async function loadProfile(credential?: string) {
    setChecking(true)
    setError(false)
    try {
      const response = await bridge(credential ? "connect" : "profile", credential)
      if (response.status === 200 && isProfile(response.data)) {
        setProfile(response.data)
        setKey("")
        setChanging(false)
      } else {
        if (response.status === 401 && !credential) setProfile(undefined)
        setError(response.status !== 401 || !!credential)
      }
    } catch {
      setError(true)
    } finally {
      setChecking(false)
    }
  }

  async function createOrder() {
    setPaying(true)
    try {
      const response = await bridge("payment")
      const value = response.data as Order | undefined
      if (response.status === 200 || response.status === 201) {
        if (value && typeof value.id === "string" && /^[a-z0-9-]{1,80}$/i.test(value.id)) {
          setOrder(value)
          setPaymentFailed(false)
          return
        }
      }
      setPaymentFailed(true)
    } catch {
      setPaymentFailed(true)
    } finally {
      setPaying(false)
    }
  }

  onMount(() => {
    void loadProfile()
    async function checkUpdate() {
      const result = await bridge("update").catch(() => undefined)
      if (typeof result?.data === "string") setVersion(result.data)
    }
    void checkUpdate()
    const updates = setInterval(checkUpdate, 6 * 60 * 60 * 1000)
    let polling = false
    const payments = setInterval(async () => {
      const current = order()
      if (!current || current.status !== "pending" || polling) return
      polling = true
      try {
        const reply = await bridge("order", current.id)
        const status = (reply.data as Partial<Order> | undefined)?.status
        if (order()?.id !== current.id || reply.status !== 200 || typeof status !== "string") return
        setOrder({ ...current, status })
        if (status === "confirmed") void loadProfile()
      } finally {
        polling = false
      }
    }, 3500)
    onCleanup(() => {
      clearInterval(updates)
      clearInterval(payments)
    })
  })

  const panel = "rounded-xl border border-border-base bg-background-base p-6 shadow-lg text-text-base"
  const button = "rounded-md border border-border-base px-3 py-1.5 disabled:opacity-50"
  const showKeyForm = () => loadingKey() || !saved() || editing()
  const overlay = "fixed inset-0 z-[90] grid place-items-center bg-background-base"
  return (
    <>
      {props.children}
      <Show when={!profile() || changing()}>
        <div class={overlay}>
          <form class={`${panel} w-[min(440px,90vw)] space-y-4`} onSubmit={(event) => {
            event.preventDefault()
            void loadProfile(key().trim())
          }}>
            <img src={logo} class="max-h-14 max-w-36 object-contain" alt="AI UPDATE" />
            <h1 class="text-xl">{t().connect}</h1>
            <p>{t().email} <a class="underline" target="_blank" rel="noopener noreferrer" href="https://aiupdate.ru/claude/register/">AI UPDATE</a>. <a class="underline" target="_blank" rel="noopener noreferrer" href="https://t.me/aidatasupport_bot">{t().support}</a></p>
            <label class="block">{t().key}<input class="block w-full rounded-md border border-border-base p-2" type="password" value={key()} onInput={(event) => setKey(event.currentTarget.value)} autocomplete="off" /></label>
            <Show when={error()}><p role="alert">{t().connectionFailed}</p></Show>
            <button type="submit" class={button} disabled={checking() || !key().trim()}>{t().connect}</button>
            <Show when={changing()}><button type="button" class={button} onClick={() => setChanging(false)}>{t().close}</button></Show>
          </form>
        </div>
      </Show>
      <Show when={profile()}>
        {(p) => <details class="fixed right-[150px] top-1 z-[80] text-text-base [app-region:no-drag]">
          <summary class="cursor-pointer list-none rounded p-1" aria-label={t().profile}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="12" cy="8" r="3" /><path d="M5 20v-1a7 7 0 0 1 14 0v1" /></svg>
          </summary>
          <div class={`${panel} absolute right-0 mt-1 min-w-56 space-y-2`}>
            <p>{p().name}</p><p>{p().email}</p><p>{p().plan}</p>
            <p>{t().balance} {new Intl.NumberFormat(language.locale(), { style: "currency", currency: p().currency }).format(p().balance)}</p>
            <button class={button} onClick={createOrder} disabled={paying()}>{t().pay}</button>
            <button class={button} onClick={() => void loadProfile()} disabled={checking()}>{t().refresh}</button>
            <button class={button} onClick={() => setChanging(true)}>{t().change}</button>
          </div>
        </details>}
      </Show>
      <Show when={order() || paymentFailed()}>
        <div class={`${overlay} !z-[95] bg-black/50`}>
          <section class={`${panel} space-y-3`} role="dialog" aria-modal="true" aria-label={t().pay}>
            <h2>{t().pay}</h2>
            <Show when={order()}>{(payment) => <>
              <p>{payment().amount} {payment().currency}</p>
              <Show when={payment().status === "pending" && payment().qrPng && /^[a-z0-9+/=]+$/i.test(payment().qrPng ?? "")}>
                <img class="size-56 bg-white p-2" alt={t().qr} src={`data:image/png;base64,${payment().qrPng}`} />
              </Show>
              <p>{payment().status === "confirmed" ? t().confirmed : payment().status === "pending" ? t().pending : t().paymentFailed}</p>
            </>}</Show>
            <Show when={paymentFailed()}><p role="alert">{t().paymentFailed}</p></Show>
            <a class="underline" href="https://aiupdate.ru/claude/account/" target="_blank" rel="noopener noreferrer">{t().site}</a>
            <button class={button} onClick={() => { setOrder(undefined); setPaymentFailed(false) }}>{t().close}</button>
          </section>
        </div>
      </Show>
      <Show when={version() && version() !== ignored()}>
        <div class={`${overlay} !z-[96] bg-black/50`}>
          <section class={`${panel} space-y-3`} role="dialog" aria-modal="true" aria-label={t().newVersion}>
            <h2>{t().newVersion} {version()}</h2>
            <Show when={updateFailed()}><p role="alert">{t().updateFailed}</p></Show>
            <button class={button} disabled={installing()} onClick={async () => {
              setInstalling(true)
              setUpdateFailed(false)
              const result = await bridge("installUpdate").catch(() => undefined)
              if (result?.status !== 200) setUpdateFailed(true)
              setInstalling(false)
            }}>{t().update}</button>
            <button class={button} disabled={installing()} onClick={() => setIgnored(version())}>{t().later}</button>
          </section>
        </div>
      </Show>
    </>
  )
}
*/
