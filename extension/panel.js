import "./library/prose-editor.js"
import {threads} from "./threads.js"
import {passageLink} from "./board.js"
import {preview} from "./previews.js"
import {capture, captureSnapshot, pattern, request} from "./trails.js"

const $ = selector => document.querySelector(selector)
const spaces = $("#spaces"), setup = $("#setup"), status = $("#status")
const comment = $("textarea"), results = $("#results")
const windowId = (await chrome.windows.getCurrent()).id
let active, version = 0, catalog = []
const drafts = new Map()

function render(data) {
  active.indexed = data.indexed
  label()
  $("#library").textContent = "Saved pages · " + data.count
  status.textContent = (data.indexed ? "Indexed" : "Not indexed") + (data.state === "local only" ? " · local only" : "")
  preview(active, data).catch(() => {})
  results.replaceChildren()
  for (const [key, title] of Object.entries({
    notes: "On this page", matches: "Related to your selection", similar: "Similar pages",
    backlinks: "Links here", shared: "Shared references"
  })) {
    const items = data[key]
    if (!items.length) continue
    const heading = document.createElement("h2")
    heading.textContent = title + " · " + items.length
    results.append(heading)
    for (const item of items) {
      const row = document.createElement("article")
      const link = document.createElement("a")
      const detail = document.createElement("div")
      if (key === "notes") {
        if (item.quote) {
          const {quote} = item
          link.href = passageLink(active.page.url,item)
          link.textContent = "“" + previewText(quote) + "”"
        }
        detail.textContent = item.comment
        if (!item.quote && !item.comment) {
          detail.append(snapshotLink(active.space, active.subject, item.id))
        }
      } else {
        link.href = item.url
        link.textContent = item.title || item.url
        detail.textContent = item.detail
      }
      link.target = "_blank"
      link.rel = "noopener"
      row.append(link, detail)
      results.append(row)
    }
  }
  if (data.searchError) results.append(data.searchError)
  else if (!results.childElementCount) results.textContent = "No connections yet in this space."
}

function label() {
  $("#save").textContent = comment.value.trim() || active?.selection.quote ? "Save annotation" : active?.indexed ? "Update page" : "Index page"
}
comment.oninput = label

async function refresh() {
  const id = ++version
  if (active) {
    if (active.space !== spaces.value) preview(active, {previews: {}, shared: []}).catch(() => {})
    if (comment.value) drafts.set(active.key, comment.value)
    else drafts.delete(active.key)
  }
  active = null
  $("main").hidden = true
  const row = catalog.find(row => row.name === spaces.value)
  clearSearch()
  $("#library").textContent = "Saved pages"
  if (!spaces.value) { results.replaceChildren(); return }
  const [tab] = await chrome.tabs.query({active: true, windowId})
  let snapshot
  try {
    if (!tab || tab.incognito) throw Error()
    snapshot = await capture(tab.id)
  } catch {
    if (id === version) status.textContent = tab?.incognito
      ? "Trails is paused in private tabs."
      : "Trails can’t read this tab. You can still search saved pages."
    return
  }
  const {dialogSites: sites = {}} = await chrome.storage.local.get("dialogSites")
  if (id !== version) return
  const {page, selection} = snapshot
  const origin = pattern(page.url)
  const key = JSON.stringify([spaces.value, tab.id, page.url])
  active = {...snapshot, key, tabId: tab.id, space: spaces.value,
    subject: catalog.find(row => row.name === spaces.value).subject, origin, auto: sites[origin]}
  comment.value = drafts.get(key) || ""
  $("#host").textContent = new URL(page.url).hostname
  $("h1").textContent = page.title || page.url
  $("blockquote").textContent = selection.quote
  $("blockquote").hidden = !selection.quote
  $("#auto").textContent = active.auto ? "Stop indexing this site into " + (catalog.find(r => r.subject === active.auto.subject)?.label || "previous space") :
    "Auto-index " + new URL(page.url).hostname + " into " + row.label
  label()
  results.replaceChildren()
  $("main").hidden = false
  status.textContent = "Checking this page…"
  try {
    const data = await request({action: "read", space: active.space, subject: active.subject,
      page, query: selection.quote})
    if (id === version) render(data)
  } catch (error) {
    if (id === version) status.textContent = error.message
  }
}

async function load(preferred) {
  const account = await request({action:"account"})
  $("#login").hidden = !!account
  $("#logout").hidden = !account
  $("#refreshAccount").hidden = !account
  $("#identity").textContent = account
    ? "Signed in · " + account.rootDid.slice(-12) + (account.accountState === "ready" ? "" : " · Account sync pending")
    : "Approve Trails as a device to open your account spaces. Spaces already in Trails will join your account."
  $("#local-info").textContent = account
    ? "Check the space selector for sync status after creation."
    : "Local spaces stay in this browser until you sign in. Removing the extension deletes local data."
  catalog = await request({action: "list"})
  spaces.replaceChildren(...catalog.map(row =>
    new Option(row.label + " · " + (row.local ? "local" : "connected"), row.name)))
  if (catalog.some(row => row.name === preferred)) spaces.value = preferred
  else if (account && catalog.length) {
    spaces.prepend(new Option("Choose a space…", "", true, true))
    spaces.options[0].disabled = true
  }
  spaces.hidden = !catalog.length
  setup.hidden = !!catalog.length
  $("nav").hidden = !spaces.value
  if (!spaces.value && catalog.length) status.textContent = "Choose a space to start indexing."
  if (!catalog.length) status.textContent = "Connect or create a space to start indexing pages."
  await chrome.storage.local.set({space: spaces.value})
  syncSpace()
  refreshMentions()
  await refresh()
}

function run(element, event, task) {
  element.addEventListener(event, async e => {
    e.preventDefault()
    const button = element.querySelector("button") || element
    button.disabled = true
    status.textContent = "Working…"
    try { await task() }
    catch (error) { status.textContent = error.message }
    finally { button.disabled = false }
  })
}

for (const action of ["login", "logout"]) {
  const button = $("#" + action)
  button.onclick = async () => {
    button.disabled = true
    $("#auth").textContent = action === "login" ? "Approve Trails in the Tonk window…" : "Signing out…"
    try {
      await request({action})
      $("#auth").textContent = ""
    } catch (error) {
      $("#auth").textContent = error.message
    } finally {
      button.disabled = false
    }
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.accountChange) return
  drafts.clear()
  comment.value = ""
  $("#saved").replaceChildren()
  spaces.replaceChildren()
  catalog = []
  $("nav").hidden = true
  status.textContent = "Opening spaces…"
  refresh()
  load().catch(error => { status.textContent = error.message })
})

run($("#refreshAccount"), "click", async () => {
  await request({action:"refreshAccount"})
  await load(spaces.value)
})

$("#manage").onclick = () => { setup.hidden = !setup.hidden }
spaces.onchange = async () => {
  $("nav").hidden = !spaces.value
  await chrome.storage.local.set({space: spaces.value})
  syncSpace()
  refreshMentions()
  await refresh()
}
for (const action of ["create", "join"]) {
  const element = $("#" + action)
  run(element, "submit", async () => {
    const input = element.querySelector("input")
    const value = input.value.trim()
    input.value = ""
    const joining = action === "join"
    status.textContent = joining ? "Joining the space…" : "Creating space…"
    const selected = await request(joining ? {action, invite:value} : {action, space:value})
    await load(selected)
    if (spaces.value !== selected) {
      setup.hidden = false
      throw Error("Could not open this space.")
    }
  })
}

function destination() {
  const {name:space, subject} = catalog.find(row => row.name === spaces.value)
  return {space, subject}
}

const sync = $("#sync")
function indicate(state) {
  sync.dataset.state = state
  sync.disabled = state === "syncing"
  sync.querySelector("span").textContent = sync.disabled ? "syncing…" : state
}

function syncSpace() {
  const row = catalog.find(row => row.name === spaces.value)
  sync.hidden = !row || row.local
  if (!row) return
  const dest = destination()
  if (!row.local) indicate("syncing")
  const ready = row.local ? Promise.resolve("local only") : request({action:"sync", ...dest})
  ready.then(state => {
    if (state !== "synced" && state !== "local only") return
    return request({action:"upgradeBoard", ...dest}).catch(() =>
      console.warn("Could not update the Trails view. The existing board is still available."))
  }).catch(() => {
    if (spaces.value === row.name) indicate("sync pending")
  })
}
sync.onclick = syncSpace
window.addEventListener("online", syncSpace)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "session" || sync.hidden) return
  const update = changes["sync:" + spaces.value]?.newValue
  if (!update) return
  indicate(update.state)
  if (update.state !== "synced") return
  // Keep the current draft, selection and search intact during a pull.
  refreshMentions()
  if (!saved.hidden) showPages(input.value.trim(), true, saved.dataset.mode)
  const target = active
  if (!target || target.space !== spaces.value) return
  chrome.tabs.sendMessage(target.tabId, {refreshClips:true}).catch(() => {})
  request({action:"read", space:target.space, subject:target.subject,
    page:target.page, query:target.selection.quote}).then(data => {
    if (active === target) render(data)
  }).catch(() => {})
})
let searchVersion = 0
const input = $("#search input"), saved = $("#saved")
function clearSearch() {
  ++searchVersion
  saved.hidden = true
  saved.replaceChildren()
  input.value = ""
}

async function refreshMentions() {
  const button = $("#mentions")
  if (!spaces.value) {
    button.textContent = "@ Mentions"
    delete button.dataset.unread
    return
  }
  try {
    const items = await request({action:"allMentions", space:spaces.value})
    button.textContent = items.length ? "@ Mentions · " + items.length : "@ Mentions"
    if (items.length) button.dataset.unread = String(items.length)
    else delete button.dataset.unread
  } catch {
    // Keep the last known indicator when a board is temporarily unreachable.
  }
}

function readerURL(space,subject,reference) {
  return chrome.runtime.getURL("snapshot.html") + "#" + new URLSearchParams({space,subject,...reference})
}

function snapshotLink(space, subject, clip) {
  const link = document.createElement("a")
  link.href = readerURL(space,subject,{clip})
  link.textContent = "Open snapshot"
  link.target = "_blank"
  link.rel = "noopener"
  return link
}

function previewText(text) {
  return text.length > 240 ? text.slice(0,237).trimEnd() + "…" : text
}

function removal(item, destination, label) {
  const button = document.createElement("button")
  button.className = "remove"
  button.textContent = label
  button.onclick = async () => {
    if (!button.dataset.confirm) {
      button.dataset.confirm = "true"
      button.textContent = "Confirm " + label.toLowerCase()
      button.onblur = () => { delete button.dataset.confirm; button.textContent = label }
      return
    }
    button.disabled = true
    try {
      await request({action:"remove", ...destination, clipId:item.id, count:1 + (item.replies?.length || 0)})
      if (spaces.value !== destination.space) return
      await refresh()
      await showPages("", false, "clips")
      refreshMentions()
      status.textContent = "Deleted from this space."
    } catch (error) {
      status.textContent = error.message
      button.disabled = false
    }
  }
  return button
}

function showThread(row, item, space) {
  if (item.quote && (item.markdown || item.quote.length > 240)) {
    const passage = document.createElement("details")
    const summary = document.createElement("summary")
    summary.textContent = "Full passage"
    const text = document.createElement(item.markdown ? "prose-editor" : "div")
    text.setAttribute("readonly","")
    text.textContent = item.markdown || item.quote
    passage.append(summary,text)
    row.append(passage)
  }
  if (item.replies.length) {
    const discussion = document.createElement("details")
    const summary = document.createElement("summary")
    summary.textContent = item.replies.length + (item.replies.length === 1 ? " reply" : " replies")
    discussion.append(summary)
    for (const reply of item.replies) {
      const line = document.createElement("div")
      line.className = "reply"
      const author = document.createElement("strong")
      author.textContent = reply.byline
      const time = document.createElement("time")
      time.dateTime = reply.created
      time.textContent = new Date(reply.created).toLocaleDateString(undefined,{month:"short",day:"numeric"})
      const body = document.createElement("prose-editor")
      body.setAttribute("readonly","")
      body.textContent = reply.comment
      line.append(author,time,removal(reply,space,"Delete reply"),body)
      discussion.append(line)
    }
    row.append(discussion)
  }
  row.append(removal(item,space,item.replies.length ? "Delete thread" : "Delete clip"))
}

async function showPages(query, background = false, mode = query ? "search" : "library") {
  saved.dataset.mode = mode
  const space = destination()
  const id = ++searchVersion
  saved.hidden = false
  if (!background) {
    saved.textContent = query ? "Searching…" : "Loading pages…"
    status.textContent = ""
  }
  let pages
  try {
    pages = await request({action:mode === "mentions" ? "allMentions" : mode, ...space, query})
    if (mode === "clips" || mode === "mentions") {
      if (mode === "clips") pages = threads(pages)
      pages = pages.map(item => ({
        item, url:passageLink(item.url,item),title:previewText(item.quote || item.title),
        detail:[item.summary,item.comment,[item.byline,item.board,item.title].filter(Boolean).join(" · ")].filter(Boolean).join("\n"),
        space:item.space, snapshotId:item.snapshotAsset && item.id
      }))
    }
  } catch (error) {
    if (id === searchVersion) saved.textContent = error.message
    return
  }
  if (id !== searchVersion || space.space !== spaces.value) return
  saved.replaceChildren()
  const heading = document.createElement("h2")
  const title = {search:"Search results",library:"Saved pages",clips:"Clippings",mentions:"Mentions"}
  heading.textContent = title[mode] + " · " + pages.length
  saved.append(heading)
  if (mode === "clips" && pages.length && !catalog.find(row => row.name === space.space)?.local) {
    const board = document.createElement("a")
    board.href = "https://tonk.network/space/" + space.subject + "/trail-clip"
    board.textContent = "Open board in Tonk ↗"
    board.target = "_blank"
    board.rel = "noopener noreferrer"
    saved.append(board)
  }
  for (const {item,url,title,detail,kind,snapshotId,space:board} of pages) {
    const row = document.createElement("article")
    const link = document.createElement("a")
    const subject = catalog.find(r => r.name === board)?.subject || space.subject
    link.href = readerURL(board || space.space,subject,item ? {clip:item.id} : {page:url})
    link.textContent = title || url
    link.target = "_blank"
    link.rel = "noopener"
    row.append(link)
    if (snapshotId) {
      row.append(" · ", snapshotLink(board || space.space, subject, snapshotId))
    }
    if (detail && detail !== link.textContent) {
      const excerpt = document.createElement("div")
      excerpt.textContent = (kind === "comment" ? "Note · " : kind === "quote" ? "Quote · " : "") + detail
      row.append(excerpt)
    }
    if (mode === "clips") showThread(row,item,space)
    saved.append(row)
  }
  if (!pages.length && mode === "mentions") saved.append("No one has mentioned you yet.")
  else if (!pages.length && mode === "clips") saved.append("Select a passage on a page to save your first clip.")
  else if (!pages.length) saved.append(query ? "No matches in this space." : "No pages indexed yet.")
}

run($("#search"), "submit", () => showPages(input.value.trim()))
input.oninput = () => {
  ++searchVersion
  saved.hidden = true
  saved.replaceChildren()
}
for (const [selector,mode] of [["#library","library"],["#board","clips"],["#mentions","mentions"]]) {
  run($(selector), "click", () => {
    if (!saved.hidden && saved.dataset.mode === mode) return clearSearch()
    clearSearch()
    return showPages("",false,mode)
  })
}

async function save(target, annotate, archive = false) {
  const {page, selection, space, tabId} = target
  const latest = await capture(tabId, true)
  if (latest.page.url !== page.url || latest.documentId !== target.documentId || target !== active) throw Error("Page changed. Check the selection.")
  const text = comment.value
  const note = archive ? {quote:"", prefix:"", suffix:"", comment:""}
    : annotate && (selection.quote || text.trim()) ? {...selection, comment: text} : null
  if (note) status.textContent = "Archiving page…"
  const snapshot = note ? await captureSnapshot(tabId, latest.documentId) : null
  if (archive && !snapshot?.html) throw Error(snapshot?.error || "Could not archive this page. Try reloading it.")
  if (target !== active) return
  const data = await request({action: "save", space, subject: target.subject, page: latest.page, note, snapshot, archive, query: selection.quote})
  if (target !== active) return
  if (annotate && note && comment.value === text) {
    comment.value = ""
    drafts.delete(target.key)
  }
  label()
  render(data)
  refreshMentions()
  if (!saved.hidden && ["library", "clips"].includes(saved.dataset.mode)) await showPages("", true, saved.dataset.mode)
  if (target !== active) return
  status.textContent = data.state === "local only" ? "Saved · local only" : "Saved locally"
  if (data.snapshotId) status.append(" · ", snapshotLink(space, target.subject, data.snapshotId))
  else if (note) status.append(" · ", snapshot?.error || "Page snapshot unavailable.")
}
run($("#archive"), "click", () => save(active, false, true))
run($("#save"), "click", () => save(active, true))
run($("#auto"), "click", async () => {
  const target = active
  const {dialogSites: sites = {}} = await chrome.storage.local.get("dialogSites")
  if (target.auto) {
    delete sites[target.origin]
  } else {
    await save(target, false)
    sites[target.origin] = {space: target.space, subject: target.subject}
  }
  await chrome.storage.local.set({dialogSites: sites})
  await refresh()
})

chrome.tabs.onActivated.addListener(info => { if (info.windowId === windowId) refresh() })
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (tab.active && tab.windowId === windowId && (change.url || change.status === "complete")) refresh()
})
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.refreshTab) { refresh(); refreshMentions() }
  if (message === "selection" && sender.tab?.active && sender.tab.windowId === windowId) {
    reply(true)
    refresh()
  }
})
load((await chrome.storage.local.get("space")).space).catch(error => {
  status.textContent = error.message
})
