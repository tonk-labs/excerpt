import {preview} from "./previews.js"
import {database} from "./database.js"
import {capture, captureSnapshot, pattern} from "./trails.js"

chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: false})
chrome.action.onClicked.addListener(tab => {
  chrome.sidePanel.open({windowId: tab.windowId})
  chrome.runtime.sendMessage({refreshTab: tab.id}).catch(() => {})
})
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.clip && sender.tab?.active && !sender.tab.incognito && sender.frameId === 0) {
    inline(message.clip, sender).then(data => reply({data}), error => {
      console.error("Trails inline clip failed:", message.clip?.action, error)
      reply({error: safeClipError(error)})
    })
    return true
  }
  if (typeof message?.snapshotResource === "string" && sender.tab?.active && !sender.tab.incognito && sender.frameId === 0) {
    fetchSnapshotResource(message.snapshotResource).then(data => reply({data}), () => reply({data: null}))
    return true
  }
  if (message === "selectionPreview" && sender.tab?.active && !sender.tab.incognito && sender.frameId === 0) {
    inspect(sender.tab, {selectionDocument:sender.documentId}).then(() => reply(true), () => reply(false))
    return true
  }
  const trustedPage = sender.url === chrome.runtime.getURL("panel.html") ||
    sender.url?.startsWith(chrome.runtime.getURL("snapshot.html"))
  if (!message?.trails || !trustedPage) return
  database(message.trails).then(data => reply({data}), error => reply({error: error.message}))
  return true
})
async function ensureSyncAlarm() {
  if ((await chrome.alarms.get("sync"))?.periodInMinutes !== 1) {
    await chrome.alarms.create("sync", {periodInMinutes: 1})
  }
}
async function sweep() {
  const {space} = await chrome.storage.local.get("space")
  const {lastSweep = 0} = await chrome.storage.session.get("lastSweep")
  const full = Date.now() - lastSweep >= 5 * 60000
  if (full) {
    await database({action:"refreshAccount"}).catch(() => {})
    await chrome.storage.session.set({lastSweep:Date.now()})
  }
  if (!full && !space) return
  let synced = false
  for (const row of await database({action:"list"})) {
    if (!row.local && (row.name === space || (full && row.mounted))) {
      const state = await database({action:"sync", space:row.name, subject:row.subject})
      if (state === "synced") synced = true
    }
  }
  if (synced) {
    for (const tab of await chrome.tabs.query({active:true})) {
      if (/^https?:/.test(tab.url || "")) chrome.tabs.sendMessage(tab.id, {refreshClips:true}).catch(() => {})
    }
  }
}
let sweeping
function backgroundSync() {
  sweeping ??= sweep().catch(() => console.warn("Trails will retry sync later."))
    .finally(() => { sweeping = undefined })
}
chrome.runtime.onInstalled.addListener(ensureSyncAlarm)
chrome.runtime.onStartup.addListener(() => { ensureSyncAlarm(); backgroundSync() })
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "sync") backgroundSync()
})
chrome.storage.local.setAccessLevel?.({accessLevel: "TRUSTED_CONTEXTS"})

// Only a completed navigation with an explicit per-site destination may
// save. Switching tabs and selecting text always use read-only lookups.
async function inspect(tab, {navigation = false, selectionDocument} = {}) {
  if (tab.incognito || !/^https?:/.test(tab.url)) return
  const origin = pattern(tab.url)
  const {dialogSites, space:selected} = await chrome.storage.local.get(["dialogSites", "space"])
  const grant = navigation && dialogSites?.[origin]
  const space = grant?.space || selected
  if (!space || (!grant && !tab.active)) return

  if (!grant && !selectionDocument) {
    // An open side panel already handles navigation and tab changes.
    const panels = await chrome.runtime.getContexts({
      windowIds:[tab.windowId], documentUrls:[chrome.runtime.getURL("panel.html")]
    })
    if (panels.length) return
  }

  let snapshot
  try {
    snapshot = await capture(tab.id, !!grant)
  } catch {
    // Browser-protected pages and sites with access withheld by Chrome.
    return
  }
  const {page, documentId, selection} = snapshot
  if (pattern(page.url) !== origin) return
  if (selectionDocument && (selectionDocument !== documentId || !selection.quote)) return
  if (grant) {
    const {dialogSites} = await chrome.storage.local.get("dialogSites")
    if (dialogSites?.[origin]?.subject !== grant.subject) return
  }
  const data = await database({
    action:grant ? "save" : "read", space, subject:grant ? grant.subject : space,
    page, query:selection.quote
  })
  if ((await chrome.storage.local.get("space")).space !== space) return
  await preview({tabId:tab.id, documentId, page, space, selection}, data)
  const count = data.backlinks.length + data.shared.length + data.notes.length +
    data.similar.length + data.matches.length
  await chrome.action.setBadgeText({tabId:tab.id, text:count ? String(count) : ""})
}

chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.status !== "complete") return
  inspect(tab, {navigation:true}).catch(() =>
    chrome.action.setBadgeText({tabId:id, text:"!"}).catch(() => {}))
})
chrome.tabs.onActivated.addListener(({tabId}) => {
  chrome.tabs.get(tabId).then(tab => {
    if (tab.status === "complete") return inspect(tab)
  }).catch(() => {})
})

async function fetchSnapshotResource(url) {
  if (!/^https?:\/\//i.test(url)) return null
  const response = await fetch(url, {
    credentials: "omit",
    redirect: "follow",
    signal: AbortSignal.timeout(4000)
  })
  if (!response.ok) return null
  const length = Number(response.headers.get("content-length") || 0)
  if (length > 2 * 1024 * 1024) return null
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) return null
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return {
    type: response.headers.get("content-type") || "application/octet-stream",
    base64: btoa(binary),
    url: response.url || url
  }
}

function normalizeUrl(value) {
  try {
    const parsed = new URL(value)
    parsed.hash = ""
    return parsed.href
  } catch { return "" }
}

function safeClipError(error) {
  const message = error?.message || ""
  if (/read.?only|permission|forbidden|unauthorized|denied/i.test(message)) {
    return "This board is read-only. Pick another board to save a copy."
  }
  if (/Page changed|Select the passage|Choose a space|Open a web page|Limit your note/i.test(message)) {
    return message
  }
  return "Could not access this board. Check your permissions or try again."
}

// Only isolated top-frame code can request a clip. Resolve authors, sources
// and destinations again here. Never take page text or a byline from the UI.
async function inline(message, sender) {
  const {space} = await chrome.storage.local.get("space")
  if (!space || space !== message.selected) throw Error("Choose a space in Trails first.")
  if (normalizeUrl(sender.url) !== normalizeUrl(message.url)) {
    throw Error("Page changed. Select the passage again.")
  }
  const boards = (await database({action:"list"})).filter(row => row.mounted || row.name === space)
  const board = boards.find(row => row.name === message.space)
  const onBoard = (row, action) => database({action, space:row.name, subject:row.subject, page:{url:message.url}})
  if (message.action === "load") {
    const clips = []
    for (const row of boards) {
      try {
        for (const clip of await onBoard(row,"clips")) clips.push({...clip,space:row.name})
      } catch {
        // One offline replica must not hide other boards.
      }
    }
    return {boards,clips}
  }
  if (!board) throw Error("Choose a space in Trails first.")
  if (message.action === "roster") return onBoard(board,"roster")
  if (message.action === "asset") {
    return database({action:"asset", space:board.name, subject:board.subject, asset:message.asset})
  }
  if (message.action === "openSnapshot") {
    if (typeof message.id !== "string") throw Error()
    const params = new URLSearchParams({space: board.name, subject: board.subject, clip: message.id})
    await chrome.tabs.create({url: chrome.runtime.getURL("snapshot.html") + "#" + params})
    return true
  }
  if (message.action !== "save") throw Error()
  const {page,documentId} = await capture(sender.tab.id)
  if (normalizeUrl(page.url) !== normalizeUrl(message.url) || documentId !== sender.documentId) {
    throw Error("Page changed. Select the passage again.")
  }
  let parent, copy
  if (message.source) {
    const from = boards.find(row => row.name === message.source.space)
    if (!from) throw Error()
    const clip = (await onBoard(from,"clips")).find(row => row.id === message.source.id)
    if (!clip) throw Error()
    if (from === board) parent = clip
    else copy = {...clip, space:from.name}
  }
  const {quote = "", prefix = "", suffix = "", markdown = ""} = parent || copy || message.selection || {}
  const comment = String(copy ? copy.comment : message.comment ?? "")
  if (!quote || quote.length > 3000 || comment.length > 3000 || (parent && !comment.trim())) throw Error()
  const snapshot = !parent && !copy ? await captureSnapshot(sender.tab.id, documentId) : null
  const result = await database({action:"save",inline:true,space:board.name,subject:board.subject,
    page, note:{quote,prefix,suffix,comment,markdown},parent,copy,snapshot})
  chrome.runtime.sendMessage({refreshTab:sender.tab.id}).catch(() => {})
  if (!parent && !copy && !result.snapshotId) return snapshot?.error || "Page snapshot unavailable."
  return result.state
}
