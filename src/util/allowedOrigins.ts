/**
 * The pages the SDK talks to.
 *
 * Web Studio shows a site in a frame inside Content Manager, and the two talk with
 * `postMessage`. The SDK only accepts messages from, and only sends messages to, a
 * parent page on one of these origins.
 *
 * Where the list comes from:
 * - `https://app.agilitycms.com` is Content Manager. It is the origin the Web Studio docs
 *   tell a site to allow in its `frame-ancestors` header:
 *   https://agilitycms.com/docs/developers/content-security-policy-and-network-allowlist
 * - The other three are Agility's own pre-release and development builds of Content
 *   Manager (UAT, QA and a developer's machine).
 *
 * A site can allow more origins for its own testing by listing them on the body element,
 * separated by spaces or commas:
 *
 *   <body data-agility-guid="..." data-agility-studio-origins="http://localhost:8080">
 */
const CONTENT_MANAGER_ORIGINS: readonly string[] = [
  "https://app.agilitycms.com",
  "https://app-uat.agilitycms.com",
  "https://app-qa.publishwithagility.com",
  "https://app-local.publishwithagility.com:5680",
]

const EXTRA_ORIGINS_ATTRIBUTE = "data-agility-studio-origins"

// the parent's origin, once a message from it has been accepted
let confirmedParentOrigin: string | null = null

// "https://example.com/some/page" and "https://example.com" both give "https://example.com".
// Anything that isn't an http(s) URL gives null.
const toOrigin = (value: string): string | null => {
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" && url.protocol !== "http:") return null
    return url.origin
  } catch {
    return null
  }
}

const getExtraOrigins = (): string[] => {
  const attribute = document.body?.getAttribute(EXTRA_ORIGINS_ATTRIBUTE)
  if (!attribute) return []

  const origins: string[] = []
  attribute.split(/[\s,]+/).forEach((entry) => {
    if (!entry) return
    const origin = toOrigin(entry)
    if (origin) {
      origins.push(origin)
    } else {
      console.warn(
        `%cWeb Studio SDK\n - ignoring "${entry}" in ${EXTRA_ORIGINS_ATTRIBUTE}: it must be a full origin such as https://example.com`,
        "font-weight: bold"
      )
    }
  })
  return origins
}

export const getAllowedOrigins = (): string[] => {
  const origins = [...CONTENT_MANAGER_ORIGINS]
  getExtraOrigins().forEach((origin) => {
    if (!origins.includes(origin)) origins.push(origin)
  })
  return origins
}

export const isAllowedOrigin = (origin: string): boolean =>
  getAllowedOrigins().includes(origin)

/**
 * The origin of the page that frames this one, where the browser tells us
 * (`location.ancestorOrigins`: Chromium and Safari, not Firefox). `undefined` means the
 * browser doesn't say.
 */
const getParentOriginFromBrowser = (): string | undefined => {
  const ancestors = window.location.ancestorOrigins
  if (!ancestors || ancestors.length === 0) return undefined
  // "null" is the browser declining to say (an opaque origin, or a referrer policy that hides it)
  if (ancestors[0] === "null") return undefined
  return ancestors[0]
}

/**
 * False only when the browser says the page that frames this one is not on the list.
 */
export const canParentBeContentManager = (): boolean => {
  const parentOrigin = getParentOriginFromBrowser()
  if (parentOrigin === undefined) return true
  return isAllowedOrigin(parentOrigin)
}

/**
 * Remember the parent's origin once a message from it has been accepted, so later
 * messages go to that origin only.
 */
export const confirmParentOrigin = (origin: string) => {
  if (isAllowedOrigin(origin)) confirmedParentOrigin = origin
}

/**
 * The origins to use as `targetOrigin` when posting to the parent. The browser delivers a
 * message only if the parent really is on that origin, so nothing reaches any other page.
 */
export const getParentTargetOrigins = (): string[] => {
  if (confirmedParentOrigin && isAllowedOrigin(confirmedParentOrigin)) {
    return [confirmedParentOrigin]
  }

  const parentOrigin = getParentOriginFromBrowser()
  if (parentOrigin !== undefined) {
    return isAllowedOrigin(parentOrigin) ? [parentOrigin] : []
  }

  // the browser doesn't say who the parent is: offer the message to each allowed origin
  return getAllowedOrigins()
}
