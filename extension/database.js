import {boardSchema, schema, definition, boardSetup, boardHome, installProse, passageLink, people, mentions} from "./board.js"
import init, {activate, build, searchPassages} from "./runtime/index.js"
import {connections} from "./connections.js"

let runtime
async function boot() {
  try {
    await init()
  } catch (error) {
    console.error("Trails runtime failed to load", build, error)
    throw Error("Trails could not load its runtime. Reload Tonk Trails at chrome://extensions, then reopen the panel.")
  }
  return activate("trails-" + build, [])
}

function service() {
  runtime ??= boot().catch(error => { runtime = undefined; throw error })
  return runtime
}

// Dispatch directly to Tonk's in-process Axum router. The origin supplies the
// deployment context. No HTTP fetch of these synthetic API requests occurs.
async function apiRaw(path, method = "GET", body, headers = {}) {
  const worker = await service()
  const request = new Request("https://tonk.network/api/" + path, {method, body, headers})
  const event = new FetchEvent("fetch", {request})
  const response = await worker.onfetch(event)
  if (!response.ok) {
    const text = await response.text()
    let detail
    try { detail = JSON.parse(text).error } catch {}
    throw Error(detail?.message || text || "Tonk returned " + response.status)
  }
  return response
}

async function api(path, method = "GET", body) {
  const json = typeof body === "object"
  const response = await apiRaw(path, method, json ? JSON.stringify(body) : body,
    {"Content-Type": json ? "application/json" : "text/plain"})
  const text = await response.text()
  return text ? JSON.parse(text) : null
}

async function account() {
  const {status, rootDid, accountState} = await api("account")
  return status === "registered" ? {rootDid, accountState} : null
}

async function login() {
  if (await account()) throw Error("Already signed in. Reopen Trails to refresh.")
  const worker = await service()
  const approval = new URL(await worker.startSignIn("https://tonk.network", chrome.identity.getRedirectURL()))
  approval.searchParams.set("name", "Tonk Trails")
  const callback = approval.searchParams.get("callback")
  let answer
  try {
    answer = await chrome.identity.launchWebAuthFlow({url: approval.href, interactive: true})
  } catch {
    throw Error("Sign-in closed or unavailable. Try again from Spaces.")
  }
  if (!answer || answer.split("#")[0] !== callback) throw Error("Unexpected sign-in response.")
  const denied = new URLSearchParams(new URL(answer).hash.slice(1)).has("deny")
  try {
    await worker.finishSignIn(answer)
  } catch {
    // The returned URL contains the device grant. Never forward it or raw errors.
    throw Error(denied ? "Sign-in declined." : "Could not verify or attach the account. Try signing in again.")
  }
  return account()
}

async function catalog() {
  const worker = await service()
  const rows = await worker.directorySpaces()
  const mounted = new Set(((await api("profile")).space || []).map(row => row.key))
  return rows.filter(row => row.synced || mounted.has(row.key)).map(({key,name,synced}) =>
    ({name:key, subject:key, label:name || key.slice(-8), local:!synced, mounted:mounted.has(key)}))
}

function entity(value) {
  if (!/^(did:key:[a-zA-Z0-9]+|urn:uuid:[a-f0-9-]{36}|(?:asset|blob):[a-zA-Z0-9]+)$/.test(value)) {
    throw Error("Invalid Trails reference")
  }
  return value
}

function assertion(concept, id, values, fields = schema[concept]) {
  let doc = concept + "!:\n  this: " + entity(id) + "\n"
  for (const [key, type] of Object.entries(fields)) {
    const value = type === "entity" ? values[key] : String(values[key] ?? "")
    if (typeof value !== "string") throw Error("Missing " + key)
    doc += "  " + key + ": " + (type === "entity" ? entity(value) : JSON.stringify(value)) + "\n"
  }
  return doc
}

async function read(base, concept, source, fields = Object.keys(schema[concept]), filter = {}) {
  const keys = [...new Set([...fields, ...Object.keys(filter).filter(k => k !== "id")])]
  const query = concept + ":\n  this: " + (filter.id ? entity(filter.id) : "?id") + "\n" +
    keys.map(k => "  " + k + ": " + (filter[k] ? (k === "url" ? JSON.stringify(filter[k]) : entity(filter[k])) : "?" + k)).join("\n")
  try {
    const result = await api(base + "/evaluate?transact=false", "POST", query)
    if (source) {
      const tree = result.revision_after?.tree
      if (source.tree && JSON.stringify(source.tree) !== JSON.stringify(tree)) source.changed = true
      source.tree = tree
    }
    return result.matches_after[0].results.map(row => ({...row.fields, id: row.this, ...filter}))
  } catch (error) {
    if (/unknown concept|not found on the branch/i.test(error.message)) return null
    throw error
  }
}

function pageRows(rows) {
  return (rows || []).filter(row => /^https?:\/\//i.test(row.url)).map(row => {
    let links
    try { links = JSON.parse(row.links) } catch {}
    return {...row, links: Array.isArray(links) ? links.filter(s => /^https?:\/\//i.test(s)) : []}
  })
}

// Chrome keeps one opaque checkpoint per space. Dialog owns the index blocks.
// A new branch revision requires reconciling the resolved pages and notes.
async function search(space, base, revision, query, exclude, context) {
  // A miss (undefined) permits a local rebuild. An empty list is a
  // definitive answer from the shared index and needs no document scan.
  if (revision) {
    try {
      const hits = await (await service()).sharedSearch(space, query, exclude, context)
      if (hits !== undefined) return hits
    } catch {
      console.warn("Shared Trails search unavailable, using the local index.")
    }
  }
  const key = "search-v1-" + space
  // Keep the storage key stable so a successful rebuild replaces the old
  // checkpoint even when the space revision hasn't changed.
  const format = 2
  const cached = (await chrome.storage.local.get(key))[key]
  const saved = cached?.format === format ? cached : undefined
  const version = revision && JSON.stringify(revision)
  const current = version && saved?.revision === version && saved.snapshot
  let pages, notes
  async function run(snapshot, reuse) {
    if (!reuse) {
      pages ??= pageRows(await read(base, "trail-page"))
      notes ??= await read(base, "trail-note") || []
    }
    const [checkpoint, hits] = await searchPassages(space, reuse ? undefined : pages,
      reuse ? undefined : notes, snapshot, query, exclude, context)
    if (checkpoint) await chrome.storage.local.set({[key]:{format, revision:version, snapshot:checkpoint}})
    return hits
  }
  try {
    return await run(saved?.snapshot, current)
  } catch (error) {
    if (!saved) throw error
    // Missing local blocks or an obsolete checkpoint can be rebuilt from Dialog.
    return run(undefined, false)
  }
}

async function trackedSync(message) {
  const key = "sync:" + message.space
  const report = state => chrome.storage.session.set({[key]:{state, at:Date.now()}})
  await report("syncing")
  let state
  try {
    state = await dispatch(message)
  } catch {
    state = navigator.onLine ? "sync pending" : "offline"
  }
  await report(state)
  return state
}

async function identity(repo) {
  const self = repo?.members?.find(member => member.is_self)?.did
  return self || (await account())?.rootDid || (await api("identify")).did
}

async function mentionedClipIds(base, repo) {
  const rows = await read(base, "trail-mention", undefined, ["clip", "recipient"], {recipient:await identity(repo)})
  return new Set((rows || []).map(row => row.clip))
}

async function clipHasInlineMedia(base) {
  try {
    await api(base + "/evaluate?transact=false", "POST", "trail-clip:\n  this: ?id\n  site: ?site\n")
    return true
  } catch {
    return false
  }
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, "") } catch { return "" }
}

function assetName(url, fallback) {
  try {
    const seg = new URL(url).pathname.split("/").filter(Boolean).pop()
    if (seg && seg.length <= 120) return seg.replace(/[^\w.-]+/g, "_")
  } catch {}
  return fallback
}

function toBase64(bytes) {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

async function uploadBlob(base, bytes, contentType, name) {
  const response = await apiRaw(base + "/blob", "POST", bytes, {
    "Content-Type": contentType,
    "X-Tonk-Blob-Name": name
  })
  const {entity: ref} = await response.json()
  return ref
}

async function captureAsset(base, sourceUrl, maxBytes, fallbackName) {
  if (typeof sourceUrl !== "string" || !/^https?:\/\//i.test(sourceUrl)) return null
  try {
    const response = await fetch(sourceUrl, {
      credentials: "omit",
      redirect: "follow",
      signal: AbortSignal.timeout(5000)
    })
    if (!response.ok) return null
    const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
    if (!contentType.startsWith("image/")) return null
    const length = Number(response.headers.get("content-length") || 0)
    if (length > maxBytes) return null
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!bytes.length || bytes.length > maxBytes) return null
    return await uploadBlob(base, bytes, contentType, assetName(sourceUrl, fallbackName))
  } catch {
    return null
  }
}

async function copyAsset(fromBase, toBase, ref, fallbackName, maxBytes = 4 * 1024 * 1024) {
  if (typeof ref !== "string" || !/^(?:asset|blob):[a-zA-Z0-9]+$/.test(ref)) return null
  try {
    const response = await apiRaw(fromBase + "/blob/" + encodeURIComponent(ref))
    const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
    if (!contentType.startsWith("image/") && contentType !== "text/html") return null
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!bytes.length || bytes.length > maxBytes) return null
    return await uploadBlob(toBase, bytes, contentType, fallbackName)
  } catch {
    return null
  }
}

async function uploadSnapshot(base, html, title) {
  if (typeof html !== "string" || !html.length) return null
  try {
    const bytes = new TextEncoder().encode(html)
    if (!bytes.length || bytes.length > 12 * 1024 * 1024) return null
    const slug = (title || "snapshot").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "snapshot"
    return await uploadBlob(base, bytes, "text/html", slug + ".html")
  } catch {
    return null
  }
}

async function readSnapshotHtml(base, ref) {
  if (typeof ref !== "string" || !/^(?:asset|blob):[a-zA-Z0-9]+$/.test(ref)) return null
  try {
    const response = await apiRaw(base + "/blob/" + encodeURIComponent(ref))
    const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
    if (contentType !== "text/html") return null
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!bytes.length || bytes.length > 12 * 1024 * 1024) return null
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

async function readAssetDataUrl(base, ref) {
  if (typeof ref !== "string" || !/^(?:asset|blob):[a-zA-Z0-9]+$/.test(ref)) return null
  try {
    const response = await apiRaw(base + "/blob/" + encodeURIComponent(ref))
    const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
    if (!contentType.startsWith("image/")) return null
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!bytes.length || bytes.length > 4 * 1024 * 1024) return null
    return "data:" + contentType + ";base64," + toBase64(bytes)
  } catch {
    return null
  }
}

async function clips(base, filter, repo = null) {
  const rows = await read(base, "trail-clip", undefined, undefined, filter)
  const mine = repo && rows?.length ? await mentionedClipIds(base, repo) : null
  const result = []
  for (const row of rows || []) {
    const note = (await read(base, "trail-note", undefined, undefined, {id:row.id}))?.[0]
    if (note && /^https?:\/\//.test(row.url)) {
      const siteRow = (await read(base, "trail-site", undefined, undefined, {id:row.id}))?.[0]
      const imageRow = (await read(base, "trail-image", undefined, undefined, {id:row.id}))?.[0]
      const iconRow = (await read(base, "trail-icon", undefined, undefined, {id:row.id}))?.[0]
      const format = (await read(base, "trail-format", undefined, undefined, {id:row.id}))?.[0]
      const summaryRow = !note.quote && (await read(base, "trail-summary", undefined, undefined, {id:row.id}))?.[0]
      const snapRow = (await read(base, "trail-snapshot", undefined, undefined, {id:row.id}))?.[0]
      result.push({
        markdown:format?.markdown || "", accent:format?.accent || "", paper:format?.paper || "",
        summary: summaryRow?.summary || "",
        site: siteRow?.site || hostOf(row.url),
        imageAsset: imageRow?.image || "",
        iconAsset: iconRow?.icon || "",
        snapshotAsset: snapRow?.snapshot || "",
        snapshotCaptured: snapRow?.captured || "",
        ...row, ...note,
        ...(mine ? {mentionedMe: mine.has(row.id)} : {})
      })
    }
  }
  return result.sort((a,b) => a.created.localeCompare(b.created))
}

// SHA-256 of the shipped trail-clip directory and detail templates. Only
// advance known releases. A different template may be a local edit or a
// newer client. Never replace it on mount, even if the schema looks old.
const previousBoards = new Map([
  ["99b8f12a2bc2d05929267447b1b473afa8f059908ea0e8ca9f19c280cac47580",
   "d75328d89a387b3efb3b6150e7566cb7a2e8d24926c793910496ff1a1c55fe63"],
  ["1e368f1c239d9d488a866113cd643266b5cae404e27a530a33e04abc961dec3a",
   "2240573b448bacf90320b8fe0e4ae9e7a7568941f93f74e3e58482cc00d36f63"],
  ["92dead291eef3b695bb1dc754c7ac0e50c9695ef9411371b853bb0d84c5dcb6b", ""],
  ["44df67e672c696a4514c8f670557b4661d9a89502bc7fc9732544e077858ba5d",
   "82839100f9724a39218b0330f8043f408d836b73e402be20c138179eff741de0"],
  ["67d417f9119e1195bbbb94aabd74098a4649e51827d5655a136f31170af735ef",
   "d60ced1fe37711e91dbbae3af7ebcfa60541f93bad5780787a542e5ca0cc6f4c"]
])

async function fingerprint(text) {
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest),b => b.toString(16).padStart(2,"0")).join("")
}

async function boardState(base) {
  const template = async (name,field) => {
    const query = "xyz.tonk.view:\n  this: " + name + "\n  " + field + ": ?" + field
    try {
      const result = await api(base + "/evaluate?transact=false","POST",query)
      return result.matches_after[0].results[0]?.fields[field]?.trim() || ""
    } catch (error) {
      // Early boards rendered trail-clip directly, before trail-card existed.
      if (name === "trail-card" && error.message.includes('unknown name "trail-card"')) return ""
      throw error
    }
  }
  const directory = await template("trail-clip","directory")
  if (directory.includes("<trail-thread-board-v4 ")) return "current"
  const ui = await template("trail-clip","ui")
  const card = await template("trail-card","ui")
  if (!directory && !ui && !card) return "missing"
  const expected = previousBoards.get(await fingerprint(directory + "\n" + ui))
  return expected === (card ? await fingerprint(card) : "") ? "previous" : "unknown"
}

async function ensureProse(base) {
  // The first evaluation mounts core. Install the library in a separate
  // transaction once its command is available, including on older replicas.
  try {
    if (await read(base,"prose",undefined,["content"],{id:"urn:uuid:00000000-0000-0000-0000-000000000000"})) return
    await api(base + "/evaluate?transact=true","POST",installProse)
  } catch (error) {
    if (!error.message.includes('unknown concept "library/install"')) throw error
    console.warn("Prose needs a newer Tonk core. Showing plain text.")
  }
}

async function upgradeBoard(base) {
  const probe = "urn:uuid:00000000-0000-0000-0000-000000000000"
  if (!await read(base,"trail-clip",undefined,["url"],{id:probe})) return false
  if (await boardState(base) !== "previous") return false
  const docs = []
  for (const name of ["trail-summary","trail-format","trail-reading"]) {
    if (!await read(base,name,undefined,undefined,{id:probe})) docs.push(definition(name))
  }
  docs.push(boardSetup)
  await api(base + "/evaluate?transact=true","POST",docs.join("\n"))
  await ensureProse(base)
  return true
}

async function installMissingBoard(base, docs, id, url) {
  const format = await read(base,"trail-format",undefined,["markdown"],{id})
  if (format) return true
  const clip = await read(base, "trail-clip", undefined, ["url"], {url})
  for (const name of Object.keys(boardSchema)) {
    const key = Object.keys(schema[name])[0]
    if (!await read(base,name,undefined,[key],{id})) docs.push(definition(name))
  }
  if (!clip || ["previous","missing"].includes(await boardState(base))) docs.push(boardSetup)
  if (!clip) {
    const home = await api(base + "/evaluate?transact=false", "POST", "name:\n  this: id:tonk/space\n  entity: ?entity")
    const rows = home.matches_after[0].results
    if (!rows.length || rows[0].fields.entity === "tonk:blank") docs.push(boardHome)
  }
  return clip
}

async function addClip(base, repo, docs, page, note, id, parent, copy, snapshot) {
  const clipInstalled = await installMissingBoard(base, docs, id, page.url)
  let imageAsset = null, iconAsset = null, snapshotAsset = null, snapshotCaptured = ""
  if (copy?.space) {
    const fromBase = "repository/" + copy.space + "/branch/main"
    if (copy.imageAsset) imageAsset = await copyAsset(fromBase, base, copy.imageAsset, "clip-image")
    if (copy.iconAsset) iconAsset = await copyAsset(fromBase, base, copy.iconAsset, "site-icon")
    if (copy.snapshotAsset) {
      snapshotAsset = await copyAsset(fromBase, base, copy.snapshotAsset, "snapshot.html", 12 * 1024 * 1024)
      snapshotCaptured = copy.snapshotCaptured || copy.created || new Date().toISOString()
    }
  } else if (parent) {
    imageAsset = parent.imageAsset || null
    iconAsset = parent.iconAsset || null
    snapshotAsset = parent.snapshotAsset || null
    snapshotCaptured = parent.snapshotCaptured || ""
  } else {
    if (page.image) imageAsset = await captureAsset(base, page.image, 4 * 1024 * 1024, "clip-image")
    if (page.icon) iconAsset = await captureAsset(base, page.icon, 256 * 1024, "site-icon")
    if (snapshot?.html) {
      snapshotAsset = await uploadSnapshot(base, snapshot.html, page.title)
      snapshotCaptured = snapshot.captured || new Date().toISOString()
    }
  }
  const me = await identity(repo)
  const members = people(repo.members)
  const author = copy?.author || me
  const byline = copy?.byline || members.find(person => person.did === author)?.name || author.slice(-10)
  const site = (copy?.site || page.site || hostOf(page.url)).slice(0, 120)
  const clipValues = {
    url:page.url, title:page.title || page.url,
    link:passageLink(page.url,note),
    author, byline, savedby:me, created:new Date().toISOString(),
    thread:parent?.thread || id, original:copy?.original || id
  }
  // Support spaces that briefly had site/icon/image directly on trail-clip.
  if (clipInstalled && await clipHasInlineMedia(base)) {
    docs.push(assertion("trail-clip", id, {...clipValues, site, icon:"", image:""}, {
      ...schema["trail-clip"], site:"text", icon:"text", image:"text"
    }))
  } else {
    docs.push(assertion("trail-clip", id, clipValues))
  }
  const format = copy || parent || page
  docs.push(assertion("trail-format", id, {
    markdown:note.quote ? (copy || parent || note).markdown || "" : "",
    accent:format.accent, paper:format.paper
  }))
  const summary = copy?.summary || parent?.summary || page.summary
  if (!note.quote && summary && summary !== clipValues.title) docs.push(assertion("trail-summary", id, {summary}))
  if (site) docs.push(assertion("trail-site", id, {site}))
  if (imageAsset) docs.push(assertion("trail-image", id, {image:imageAsset}))
  if (iconAsset) docs.push(assertion("trail-icon", id, {icon:iconAsset}))
  if (snapshotAsset) docs.push(assertion("trail-snapshot", id, {snapshot:snapshotAsset, captured:snapshotCaptured}))
  if (!copy) {
    for (const {did} of mentions(note.comment, members)) {
      docs.push(assertion("trail-mention", "urn:uuid:" + crypto.randomUUID(), {clip:id,recipient:did}))
    }
  }
  return snapshotAsset
}

async function dispatch({action, invite, space, subject, page, note, query, publication, inline, parent, copy, asset, snapshot, clipId, archive, count}) {
  if (action === "account") return account()
  if (action === "refreshAccount") {
    if (await account()) await (await service()).syncAccount()
    return account()
  }
  if (action === "login" || action === "logout") {
    let result
    if (action === "login") {
      result = await login()
    } else {
      await chrome.storage.local.remove(["dialogSites", "space"])
      await api("account", "DELETE")
      result = await account()
    }
    // Refresh all windows even if the initiating panel closed during approval.
    await chrome.storage.local.set({accountChange:crypto.randomUUID()})
    return result
  }
  if (action === "list") return catalog()
  if (action === "allMentions") {
    const boards = (await catalog()).filter(row => row.mounted || row.name === space)
    const inbox = []
    for (const row of boards) {
      try {
        const info = await api("repository/" + row.name)
        const b = "repository/" + row.name + "/branch/main"
        const ids = await mentionedClipIds(b, info)
        for (const id of ids) {
          for (const clip of await clips(b, {id})) inbox.push({...clip, space: row.name, board: row.label})
        }
      } catch {
        // One offline replica must not hide mentions from other spaces.
      }
    }
    return inbox.sort((a,b) => b.created.localeCompare(a.created))
  }
  if (action === "create") {
    if (!space || space.length > 100 || /[\/?#]/.test(space)) throw Error("Choose a short space name.")
    const {name} = await api("repository/" + encodeURIComponent(space), "PUT", {branch: {main: {}}})
    const setup = [...Object.keys(schema).map(definition), boardSetup, boardHome]
    await api("repository/" + name + "/branch/main/evaluate?transact=true","POST",setup.join("\n"))
    await ensureProse("repository/" + name + "/branch/main")
    return name
  }
  if (action === "join") {
    if (!invite.startsWith("https://tonk.network/")) throw Error("Paste a passlink from tonk.network.")
    try {
      return (await api("profile/join", "POST", {url: invite})).repository.name
    } catch (error) {
      // Never forward a response that might include the secret fragment.
      const messages = [
        "This passlink is invalid.",
        "This invite was issued to a different identity.",
        "This invite has been revoked.",
        "This passlink expired. Ask for a new one.",
        "Tonk could not reach this space. Try again.",
        "This space's host declined the invite. Its owner needs to check the space's plan.",
        "This space is private. Ask someone in it for a passlink."
      ]
      throw Error(messages.find(message => error.message.includes(message)) ||
        "Tonk could not join this space. Check that you copied the complete passlink.")
    }
  }
  const selected = (await catalog()).find(row => row.name === space && row.subject === subject)
  if (!selected) throw Error("Choose a space in Trails.")
  // A listed space may have no replica on this device until first use.
  const repo = await api("repository/" + space)
  const base = "repository/" + space + "/branch/main"
  if (action === "upgradeBoard") {
    const changed = await upgradeBoard(base)
    if (changed && !selected.local) database({action:"sync", space, subject, publication:{}}).catch(() => {})
    return changed
  }
  if (action === "sync") {
    if (selected.local) return "local only"
    const sync = () => api(base + "/sync", "POST")
    async function rebuild() {
      const snapshot = {}
      const pages = pageRows(await read(base, "trail-page", snapshot))
      const notes = await read(base, "trail-note", snapshot) || []
      if (!snapshot.tree || snapshot.changed) return false
      await (await service()).publishSearch(space, snapshot.tree, pages, notes)
      return true
    }
    const head = async () => JSON.stringify((await api("repository/" + space)).branch?.main?.revision?.tree)
    let published = publication?.published
    if (publication && !published) {
      try {
        if (await rebuild()) published = await head()
      } catch {
        // Source records must still sync if publication loses a race.
        console.warn("Trails could not publish search for this revision.")
      }
    }
    let result = await sync()
    if (publication && result.success && result.disposition === "completed") {
      // A pull can merge concurrent changes. Never combine either parent's
      // postings. Retry once using the newly resolved records.
      let retry = false
      try {
        if (!published || await head() !== published) {
          retry = await rebuild()
        }
      } catch {
        console.warn("Trails could not refresh search after sync.")
      }
      if (retry) result = await sync()
    }
    if (result.success && result.disposition === "completed") return "synced"
    return ["paused", "offline"].includes(result.disposition) ? result.disposition : "sync pending"
  }
  if (action === "remove") {
    const [clip] = await clips(base, {id:entity(clipId)})
    if (!clip) throw Error("Clipping no longer available.")
    const items = clip.thread === clip.id ? await clips(base, {thread:clip.id}) : [clip]
    if (items.length !== count) throw Error("Thread changed. Reopen it before deleting.")
    const docs = items.map(item => "trail-remove!:\n  clip: " + entity(item.id))
    const setup = []
    await installMissingBoard(base,setup,clip.id,clip.url)
    docs.unshift(...setup)
    await api(base + "/evaluate?transact=true","POST",docs.join("\n"))
    if ((await clips(base,{id:clip.id})).length) throw Error("Could not verify deletion.")
    if (!selected.local) database({action:"sync",space,subject,publication:{}}).catch(() => {})
    return true
  }
  if (action === "clips") return clips(base, page ? {url:page.url} : {}, repo)
  if (action === "asset") return readAssetDataUrl(base, asset)
  if (action === "reader") {
    const candidates = clipId ? await clips(base,{id:entity(clipId)}) : await clips(base,{url:page.url})
    const refs = candidates.filter(item => item.snapshotAsset)
      .sort((a,b) => b.snapshotCaptured.localeCompare(a.snapshotCaptured))
    for (const clip of refs) {
      const html = await readSnapshotHtml(base,clip.snapshotAsset)
      if (html) return {clip,html,board:selected.label}
    }
    if (refs.length) return {clip:refs[0],unavailable:true}
    const clip = candidates[0]
    if (clipId && !clip) throw Error("Clipping no longer available.")
    const [saved] = await read(base,"trail-page",undefined,undefined,clipId ? {id:clip.page} : {url:page.url}) || []
    if (!saved && !clip) throw Error("Page no longer available.")
    const [reading] = saved?.body ? await read(base,"trail-reading",undefined,undefined,{id:saved.id}) || [] : []
    return {
      clip:clipId ? clip : saved || clip, board:selected.label, indexed:!!saved?.body,
      markdown:saved?.body ? reading?.markdown : clip?.markdown,
      text:saved?.body || clip?.quote || clip?.summary || ""
    }
  }
  if (action === "snapshot") {
    const [clip] = clipId ? await clips(base, {id:clipId}, repo) : []
    const ref = asset || clip?.snapshotAsset
    const html = ref ? await readSnapshotHtml(base, ref) : null
    if (!html) throw Error("No archived snapshot found for this clipping.")
    return {clip: clip || null, html, board: selected.label}
  }
  if (action === "roster") return people(repo.members)
  if (action === "mentions") {
    const ids = await mentionedClipIds(base, repo)
    const inbox = []
    for (const id of ids) inbox.push(...await clips(base, {id}))
    return inbox.sort((a,b) => b.created.localeCompare(a.created))
  }
  let revision = repo.branch?.main?.revision
  if (action === "search") return search(space, base, revision, query)
  // Navigation needs the link graph. Keep unrelated bodies and notes remote.
  const fields = action === "library" ? ["url","title"] : ["url","title","links"]
  const stored = await read(base, "trail-page", undefined, fields)
  const pages = pageRows(stored)
  if (action === "library") {
    const snapshots = await read(base, "trail-snapshot") || []
    const latest = new Map()
    if (snapshots.length) {
      const notes = await read(base, "trail-note", undefined, ["page"]) || []
      const byClip = new Map(notes.map(note => [note.id, note.page]))
      for (const snap of snapshots) {
        const pageId = byClip.get(snap.id)
        if (pageId && (!latest.has(pageId) || latest.get(pageId).captured < snap.captured)) {
          latest.set(pageId, snap)
        }
      }
    }
    return pages.map(({id,url,title}) => ({url,title,snapshotId:latest.get(id)?.id}))
  }
  if (!["read","save"].includes(action) || !/^https?:\/\//.test(page.url)) throw Error("Open a web page first.")
  const current = pages.find(p => p.url === page.url)
  const targets = new Set(page.links)
  for (const other of pages) {
    other.body = ""
    if (other !== current && other.links.some(link => link === page.url || targets.has(link))) {
      const rows = await read(base, "trail-page", undefined, ["body"], {id:other.id})
      other.body = rows?.[0]?.body || ""
    }
  }
  const id = current?.id || "urn:uuid:" + crypto.randomUUID()
  const annotations = current || note ? await read(base, "trail-note", undefined, undefined, {page:id}) : []
  let notes = annotations || []
  let snapshotId
  let state = selected.local ? "local only" : "connected"
  if (action === "save") {
    const previous = current && pageRows(await read(base, "trail-page", undefined, undefined, {id}))[0]
    const docs = []
    if (!stored) docs.push(definition("trail-page"))
    if (note && !annotations) docs.push(definition("trail-note"))
    const media = {site:page.site, icon:page.icon, image:page.image, accent:page.accent, paper:page.paper, summary:page.summary}
    if (inline) page = previous || {...page, links:[], body:""}
    if (!previous || previous.title !== page.title || previous.body !== page.body ||
        JSON.stringify(previous.links) !== JSON.stringify(page.links)) {
      docs.push(assertion("trail-page", id, {...page, links: JSON.stringify(page.links)}))
    }
    if (!inline && typeof page.reading === "string") {
      const readings = await read(base,"trail-reading",undefined,undefined,{id})
      if (!readings) docs.push(definition("trail-reading"))
      if (readings?.[0]?.markdown !== page.reading) {
        docs.push(assertion("trail-reading",id,{markdown:page.reading}))
      }
    }
    const noteId = note && "urn:uuid:" + crypto.randomUUID()
    if (note) {
      docs.push(assertion("trail-note", noteId, {...note, page: id}))
      const asset = await addClip(base, repo, docs, {...page, ...media}, note, noteId, parent, copy, snapshot)
      if (asset) snapshotId = noteId
      else if (archive) throw Error("Could not store the snapshot. Try archiving again.")
    }
    if (docs.length) await api(base + "/evaluate?transact=true", "POST", docs.join("\n"))
    if (docs.includes(boardSetup)) await ensureProse(base)
    const verified = {}
    const saved = pageRows(await read(base, "trail-page", verified, undefined, {id}))
    if (saved.length !== 1 || saved[0].url !== page.url) throw Error("Could not verify the saved page.")
    if (current) Object.assign(current, saved[0])
    else pages.push(saved[0])
    if (note) notes = await read(base, "trail-note", verified, undefined, {page:id}) || []
    revision = null
    if (!selected.local) {
      const added = note ? notes.find(n => n.id === noteId) : undefined
      let published
      if (verified.tree && !verified.changed && (!note || added)) {
        try {
          const patch = {tree:verified.tree, previous, page:saved[0], note:added}
          if (await (await service()).patchSearch(space, patch)) {
            revision = (await api("repository/" + space)).branch?.main?.revision
            published = JSON.stringify(revision?.tree)
          }
        } catch {
          // The save already committed. Recover from resolved records during sync.
          console.warn("Trails will rebuild search during sync.")
        }
      }
      state = "saved locally"
      database({action:"sync", space, subject, publication:{published}}).catch(() => {})
    }
  }
  const selection = query?.trim()
  const context = !selection && page.body ? [page.title || "", page.body] : undefined
  const data = {...connections(pages, notes, page), matches:[], similar:[], state, snapshotId}
  if ((selection || context) && pages.some(other => other.url !== page.url)) {
    // A failed derived search must not hide a confirmed save or backlinks.
    try {
      data[selection ? "matches" : "similar"] = await search(space, base,
        revision, selection || "", page.url, context)
    } catch {
      data.searchError = "Could not load similar pages."
    }
  }
  return data
}

// Serialize read-modify-write operations, including across windows and auto-indexing.
let queue = Promise.resolve()
export function database(message) {
  const result = queue.then(() => message.action === "sync" ? trackedSync(message) : dispatch(message))
  queue = result.catch(() => {})
  return result
}
