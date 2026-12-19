export async function request(message) {
  const reply = await chrome.runtime.sendMessage({trails: message})
  if (reply.error) throw new Error(reply.error)
  return reply.data
}

export function pattern(url) {
  const {protocol, hostname} = new URL(url)
  return protocol + "//" + hostname + "/*"
}

// Runs in the top frame's isolated world. Never read input values or rich editors.
export function scan() {
  function clean(value) {
    let url
    try { url = new URL(value) } catch { return }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return
    if (url.searchParams.has("access") || url.pathname.startsWith("/@/") ||
        (url.hash && /^\/(space|join)\//.test(url.pathname))) return
    url.hash = ""
    return url.href
  }
  const url = clean(location.href)
  if (!url || url.length > 8192 || !document.body || document.designMode === "on") return
  const root = document.querySelector("article, main, [role=main]") || document.body
  const links = new Set()
  for (const anchor of root.querySelectorAll("a[href]")) {
    const href = clean(anchor.href)
    if (href && href !== url && href.length <= 800) links.add(href)
    if (links.size === 100) break
  }
  const parts = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let size = 0
  while (walker.nextNode() && size < 30000) {
    const node = walker.currentNode
    const parent = node.parentElement
    if (!parent || parent.isContentEditable ||
        parent.closest("form, textarea, script, style, noscript, select, [hidden], [aria-hidden=true]") ||
        !parent.checkVisibility({visibilityProperty: true, opacityProperty: true})) continue
    const text = node.textContent.trim()
    if (text) {
      parts.push(text)
      size += text.length
    }
  }
  const body = parts.join(" ").replace(/\s+/g, " ").slice(0, 30000)
  const selection = getSelection()
  let quote = "", prefix = "", suffix = ""
  if (selection.rangeCount && !selection.isCollapsed &&
      !document.activeElement?.closest("input, textarea, [contenteditable]")) {
    const range = selection.getRangeAt(0)
    quote = selection.toString().trim().slice(0, 3000)
    const readable = node => {
      const parent = node.parentElement
      return parent && !parent.isContentEditable &&
        !parent.closest("form, textarea, script, style, noscript, select, [hidden], [aria-hidden=true]") &&
        parent.checkVisibility({visibilityProperty: true, opacityProperty: true})
    }
    const around = (node, offset, back) => {
      if (!document.body.contains(node)) return ""
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      let text = ""
      if (node.nodeType === Node.TEXT_NODE) {
        text = back ? node.data.slice(0, offset) : node.data.slice(offset)
        walk.currentNode = node
      } else {
        const edge = back ? node.childNodes[offset - 1] : node.childNodes[offset]
        if (!edge) walk.currentNode = node
        else {
          walk.currentNode = edge
          if (edge.nodeType === Node.TEXT_NODE && readable(edge)) text = edge.data
        }
      }
      while (text.replace(/\s+/g, " ").length < 48) {
        const next = back ? walk.previousNode() : walk.nextNode()
        if (!next) break
        if (!readable(next)) continue
        text = back ? next.data + text : text + next.data
      }
      const compact = text.replace(/\s+/g, " ")
      if (compact.length <= 48) return compact
      if (back) return compact.slice(-48).replace(/^\S+\s+/, "")
      return compact.slice(0, 48).replace(/\s+\S+$/, "")
    }
    prefix = around(range.startContainer, range.startOffset, true)
    suffix = around(range.endContainer, range.endOffset, false)
  }
  if (!globalThis.trailsListening) {
    globalThis.trailsListening = true
    let previous = selection.toString()
    const notify = () => {
      const next = getSelection().toString()
      if (previous === next || !chrome.runtime.id) return
      previous = next
      chrome.runtime.sendMessage("selection").then(handled => {
        if (!handled && next.trim()) return chrome.runtime.sendMessage("selectionPreview")
      }).catch(() => {})
    }
    document.addEventListener("mouseup", notify)
    let timer
    document.addEventListener("selectionchange", () => {
      clearTimeout(timer)
      timer = setTimeout(notify, 180)
    })
  }
  const cleanMedia = value => {
    if (!value) return ""
    try {
      const parsed = new URL(value, location.href)
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return ""
      return parsed.href.length <= 2048 ? parsed.href : ""
    } catch { return "" }
  }
  const meta = selector => document.querySelector(selector)?.getAttribute("content")?.trim() || ""
  const site = (
    meta('meta[property="og:site_name"]') ||
    meta('meta[name="application-name"]') ||
    new URL(url).hostname.replace(/^www\./, "")
  ).slice(0, 120)
  const iconLink = document.querySelector(
    'link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]'
  )
  const icon = cleanMedia(iconLink?.getAttribute("href")) || cleanMedia("/favicon.ico")
  let image = ""
  if (selection.rangeCount && !selection.isCollapsed) {
    const ancestor = selection.getRangeAt(0).commonAncestorContainer
    const container = ancestor.nodeType === Node.ELEMENT_NODE ? ancestor : ancestor.parentElement
    for (const img of container?.querySelectorAll?.("img[src]") || []) {
      if (selection.containsNode(img, true) && img.naturalWidth >= 120 && img.naturalHeight >= 80) {
        image = cleanMedia(img.currentSrc || img.src)
        if (image) break
      }
    }
  }
  if (!image) {
    image = cleanMedia(
      meta('meta[property="og:image"]') ||
      meta('meta[property="og:image:url"]') ||
      meta('meta[name="twitter:image"]') ||
      meta('meta[name="twitter:image:src"]')
    )
  }
  if (!image) {
    for (const img of root.querySelectorAll("img[src]")) {
      if (img.naturalWidth >= 480 && img.naturalHeight >= 280) {
        image = cleanMedia(img.currentSrc || img.src)
        if (image) break
      }
    }
  }
  return {page: {url, title: document.title.slice(0, 500), links: [...links], body, site, icon, image},
          selection: {quote, prefix, suffix}}
}

export async function capture(tabId) {
  const [frame] = await chrome.scripting.executeScript({target: {tabId}, func: scan})
  if (!frame.result) throw new Error("Open a readable web page.")
  return {...frame.result, documentId: frame.documentId}
}

async function freezePage(maxBytes) {
  if (typeof globalThis.__trailsFreezeDry !== "function") return null
  const decode = b64 => {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }
  const fetchResource = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url
    if (!url || !/^https?:\/\//i.test(url)) throw Error("Unsupported URL")
    try {
      const response = await fetch(url, {credentials: "omit", redirect: "follow", signal: init?.signal})
      if (response.ok) {
        const blob = await response.blob()
        if (blob.size <= 2 * 1024 * 1024) return {blob, url: response.url || url}
      }
    } catch {}
    if (init?.signal?.aborted) throw Error("Aborted")
    const reply = await chrome.runtime.sendMessage({snapshotResource: url})
    if (!reply?.data) throw Error("Resource unavailable")
    return {
      blob: new Blob([decode(reply.data.base64)], {type: reply.data.type}),
      url: reply.data.url || url
    }
  }
  const html = await globalThis.__trailsFreezeDry(document, {
    addMetadata: true,
    timeout: 6000,
    fetchResource,
    dryResource(resource, isRoot) {
      resource.dry()
      if (isRoot && resource.doc?.documentElement) {
        for (const child of [...resource.doc.documentElement.children]) {
          if (child.tagName === "DIV" && !child.childNodes.length && child.style?.pointerEvents === "none") {
            child.remove()
          }
        }
      }
    }
  })
  if (typeof html !== "string" || !html.length) return null
  if (new TextEncoder().encode(html).length > maxBytes) return null
  return {html, captured: new Date().toISOString()}
}

export async function captureSnapshot(tabId, maxBytes = 12 * 1024 * 1024) {
  try {
    await chrome.scripting.executeScript({target: {tabId}, files: ["library/freeze-dry.js"]})
    const [frame] = await chrome.scripting.executeScript({
      target: {tabId},
      func: freezePage,
      args: [maxBytes]
    })
    return frame?.result || null
  } catch {
    return null
  }
}
