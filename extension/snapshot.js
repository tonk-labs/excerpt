import "./library/prose-editor.js"
import {passageLink} from "./board.js"
import {request} from "./trails.js"

const $ = selector => document.querySelector(selector)

function locatePassage(doc, {quote, prefix = "", suffix = ""}) {
  if (!doc?.body || !quote) return null
  let text = ""
  const spans = []
  const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) {
    const node = walk.currentNode, parent = node.parentElement
    if (!parent || parent.closest("script,style,noscript,textarea,select")) continue
    for (const match of node.data.matchAll(/\S+/g)) {
      spans.push({node, start: text.length, offset: match.index})
      text += match[0]
    }
  }
  const clean = s => s.replace(/\s/g, "")
  const needle = clean(quote)
  if (!needle) return null
  const before = clean(prefix), after = clean(suffix)
  let best = -1, index
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
    let score = 0
    for (let j = 1; j <= before.length && text[i - j] === before.at(-j); j++) score++
    for (let j = 0; j < after.length && text[i + needle.length + j] === after[j]; j++) score++
    if (score > best) { best = score; index = i }
  }
  if (index === undefined) return null
  const start = spans.findLast(s => s.start <= index)
  const end = spans.findLast(s => s.start < index + needle.length)
  if (!start || !end) return null
  const range = doc.createRange()
  range.setStart(start.node, start.offset + index - start.start)
  range.setEnd(end.node, end.offset + index + needle.length - end.start)
  return range
}

function highlightAndScroll(frame, clip) {
  const doc = frame.contentDocument
  const win = frame.contentWindow
  if (!doc || !win || !clip?.quote) return false
  const range = locatePassage(doc, clip)
  if (!range) return false
  if (win.CSS?.highlights && win.Highlight) {
    const sheet = new win.CSSStyleSheet()
    sheet.replaceSync("::highlight(trails-snapshot){background-color:rgba(255,224,102,.65);color:inherit}")
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
    win.CSS.highlights.set("trails-snapshot", new win.Highlight(range))
  }
  const target = range.startContainer.nodeType === Node.ELEMENT_NODE
    ? range.startContainer : range.startContainer.parentElement
  target?.scrollIntoView({block: "center", behavior: "smooth"})
  return true
}

async function init() {
  const params = new URLSearchParams(location.hash.slice(1))
  const space = params.get("space") || ""
  const subject = params.get("subject") || space
  const clipId = params.get("clip") || ""
  const asset = params.get("asset") || ""
  if (!space || (!clipId && !asset)) throw Error("Missing snapshot reference.")

  const {clip, html, board} = await request({action: "snapshot", space, subject, clipId, asset})
  const title = clip?.title || "Archived snapshot"
  document.title = title + " · Snapshot"
  $("#title").textContent = title
  const captured = clip?.snapshotCaptured || clip?.created
  if (captured) {
    const date = new Date(captured)
    $("#captured").textContent = (clip?.site ? clip.site + " · " : "") +
      (Number.isNaN(date.getTime()) ? captured : date.toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"}))
  }
  if (clip?.byline) {
    const author = $("#author")
    author.textContent = clip.byline + (board ? " · " + board : "")
    author.hidden = false
  }
  if (clip?.url && /^https?:\/\//i.test(clip.url)) {
    const live = $("#live")
    live.href = passageLink(clip.url, clip)
    live.hidden = false
  }
  if (clip?.quote) {
    $("#clip-bar").hidden = false
    $("#prefix").textContent = clip.prefix || ""
    $("#quote").textContent = clip.quote
    $("#suffix").textContent = clip.suffix || ""
    if (clip.comment?.trim()) {
      const note = $("#note")
      note.textContent = clip.comment
      note.hidden = false
    }
  }

  const frame = $("#archive")
  frame.addEventListener("load", () => {
    if (clip?.quote && highlightAndScroll(frame, clip)) {
      const jump = $("#jump")
      jump.hidden = false
      jump.onclick = () => highlightAndScroll(frame, clip)
    }
  }, {once: true})
  frame.srcdoc = html
}

init().catch(error => {
  $("#title").textContent = "Snapshot unavailable"
  const err = $("#error")
  err.textContent = error.message || "Could not load this snapshot."
  err.hidden = false
  $("#archive").hidden = true
})
