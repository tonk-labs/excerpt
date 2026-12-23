// Runs in Chrome's isolated world. Keep highlights independent of the page's
// markup, and the editor (including keyboard events) in an extension frame.
export function installClips(url, selected, selection, meta = {}) {
  const here = () => { const u = new URL(location.href); u.hash = ""; return u.href }
  if (here() !== url) return
  const old = globalThis.trailClips
  if (old?.url === url && old.selected === selected) {
    old.select(selection, meta)
    old.load()
    return
  }
  old?.remove()
  let pageMeta = meta
  const controller = new AbortController()
  const options = {signal:controller.signal}
  const host = document.createElement("div")
  host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important"
  const shadow = host.attachShadow({mode:"closed"})
  const style = document.createElement("style")
  style.textContent = `
    button,iframe {position:fixed;pointer-events:auto;color-scheme:light dark;box-sizing:border-box}
    button {display:inline-flex;align-items:center;gap:6px;padding:4px 9px 4px 6px;cursor:pointer;
      font:500 12.5px/1.2 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
      color:light-dark(#1e1e22,#f2f2f5);
      background:light-dark(rgba(255,255,255,.96),rgba(30,30,34,.94));
      backdrop-filter:blur(8px);
      border:1px solid light-dark(rgba(0,0,0,.11),rgba(255,255,255,.15));
      border-radius:999px;
      box-shadow:light-dark(0 2px 10px rgba(0,0,0,.12),0 3px 14px rgba(0,0,0,.45));
      max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
      transition:transform 100ms ease,box-shadow 120ms ease}
    button[hidden] {display:none}
    button.offer {padding:6px 12px 6px 9px;border-radius:10px;font-weight:600;
      box-shadow:light-dark(0 6px 20px rgba(0,0,0,.15),0 6px 22px rgba(0,0,0,.55))}
    button:hover {transform:translateY(-1px);
      box-shadow:light-dark(0 6px 18px rgba(0,0,0,.16),0 6px 22px rgba(0,0,0,.55))}
    button.mentioned {border-color:light-dark(#e5a000,#f0b429);
      background:light-dark(#fff9e6,#332a12)}
    .swatch {width:10px;height:10px;border-radius:3px;flex:none;background:#ffd84d;
      box-shadow:inset 0 0 0 1px rgba(0,0,0,.12)}
    .avatar {width:18px;height:18px;border-radius:999px;flex:none;display:inline-flex;
      align-items:center;justify-content:center;font-size:10.5px;font-weight:700;color:#fff}
    .count {font-size:11px;font-weight:600;padding:1px 5px;border-radius:999px;
      background:light-dark(rgba(0,0,0,.07),rgba(255,255,255,.12));
      color:light-dark(#555,#ccc)}
    .at {font-size:11px;font-weight:700;color:light-dark(#a15c00,#ffd466)}
    iframe {inset:auto;margin:0;padding:0;width:min(404px,calc(100vw - 20px));height:min(520px,calc(100vh - 20px));
      border-radius:12px;border:1px solid light-dark(rgba(0,0,0,.10),rgba(255,255,255,.14));
      background:light-dark(#ffffff,#1c1c1f);
      box-shadow:light-dark(0 14px 40px rgba(0,0,0,.18),0 16px 46px rgba(0,0,0,.6))}
  `
  shadow.append(style)
  document.documentElement.append(host)
  const idBase = "trails" + crypto.randomUUID().replaceAll("-","")
  const highlight = idBase
  const mentionHighlight = idBase + "m"
  const hover = new Highlight()
  const hoverName = idBase + "hover"
  CSS.highlights.set(hoverName, hover)
  function emphasize(range) {
    if (range && hover.has(range)) return
    hover.clear()
    if (range) hover.add(range)
  }
  document.addEventListener("pointermove", event => {
    if (!pins.size || event.target === host) return
    const point = document.caretRangeFromPoint(event.clientX, event.clientY)
    const range = point && [...pins.values()].find(r => r.isPointInRange(point.startContainer, point.startOffset))
    emphasize(range)
  }, options)
  document.addEventListener("pointerleave", () => emphasize(null), options)
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(
    "::highlight(" + highlight + "){background-color:rgba(255,224,102,.15);color:inherit}" +
    "::highlight(" + mentionHighlight + "){background-color:rgba(255,198,64,.21);color:inherit}" +
    "::highlight(" + hoverName + "){background-color:rgba(255,213,70,.38);color:inherit}"
  )
  document.adoptedStyleSheets = [...document.adoptedStyleSheets,sheet]
  const pins = new Map()
  let frame, port, offer, data, pending, generation = 0
  function hueFor(name) {
    let hash = 0
    for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)) % 360
    return "hsl(" + hash + " 58% 44%)"
  }
  async function send(action, fields) {
    const result = await chrome.runtime.sendMessage({clip:{action,url,selected,...fields}})
    if (result.error) throw Error(result.error)
    return result.data
  }
  function close() {
    port?.close()
    frame?.remove()
    port = frame = undefined
  }
  function remove() {
    close()
    clearTimeout(pending)
    controller.abort()
    host.remove()
    CSS.highlights.delete(hoverName)
    CSS.highlights.delete(highlight)
    CSS.highlights.delete(mentionHighlight)
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== sheet)
    chrome.storage.onChanged.removeListener(changed)
    chrome.runtime.onMessage.removeListener(refresh)
    delete globalThis.trailClips
  }
  function changed(changes, area) {
    if (area === "local" && (changes.accountChange || (changes.space && changes.space.newValue !== selected))) remove()
  }
  function refresh(message) {
    if (message?.refreshClips && document.visibilityState === "visible") load()
  }
  chrome.storage.onChanged.addListener(changed)
  chrome.runtime.onMessage.addListener(refresh)
  function position() {
    if (here() !== url) return remove()
    for (const [button,range] of pins) {
      const rect = [...range.getClientRects()].at(-1)
      button.hidden = !rect || rect.bottom < 0 || rect.top > innerHeight || !!frame
      if (button.hidden) continue
      const left = button === offer ? rect.left : rect.right + 8
      button.style.left = Math.max(6, Math.min(innerWidth - button.offsetWidth - 8,left)) + "px"
      button.style.top = Math.max(6, Math.min(innerHeight - 36,
        button === offer ? rect.bottom + 7 : rect.top - 4)) + "px"
    }
  }
  function pin(range, spec, selection, items = []) {
    const button = document.createElement("button")
    button.type = "button"
    button.setAttribute("aria-label", spec.aria)
    if (spec.offer) {
      button.classList.add("offer")
      const swatch = document.createElement("span")
      swatch.className = "swatch"
      button.append(swatch, spec.label)
    } else {
      if (spec.mentioned) button.classList.add("mentioned")
      if (spec.lead) {
        const avatar = document.createElement("span")
        avatar.className = "avatar"
        avatar.style.background = hueFor(spec.lead)
        avatar.textContent = [...spec.lead][0].toUpperCase()
        button.append(avatar)
      }
      if (spec.mentioned) {
        const at = document.createElement("span")
        at.className = "at"
        at.textContent = "@"
        button.append(at)
      }
      button.append(spec.label)
      if (spec.extra) {
        const count = document.createElement("span")
        count.className = "count"
        count.textContent = spec.extra
        button.append(count)
      }
    }
    if (!spec.offer) {
      button.onpointerenter = button.onfocus = () => emphasize(range)
      button.onpointerleave = button.onblur = () => emphasize(null)
    }
    if (spec.tip) button.title = spec.tip
    button.onmousedown = e => e.preventDefault()
    button.onclick = async event => {
      if (!event.isTrusted || frame) return
      const rect = button.getBoundingClientRect()
      if (!data) await load()
      if (!data || !host.isConnected || frame) return
      frame = document.createElement("iframe")
      frame.title = "Tonk clipping"
      frame.popover = "manual"
      frame.src = chrome.runtime.getURL("composer.html")
      frame.onload = () => {
        const channel = new MessageChannel()
        port = channel.port1
        frame.contentWindow.postMessage("trails",new URL(frame.src).origin,[channel.port2])
        const cardMeta = items[0]
          ? {title:items[0].title, site:items[0].site, space:items[0].space, id:items[0].id,
             imageAsset:items[0].imageAsset || "", iconAsset:items[0].iconAsset || "",
             snapshotAsset:items[0].snapshotAsset || "", snapshotCaptured:items[0].snapshotCaptured || ""}
          : pageMeta
        port.postMessage({items,selection,meta:cardMeta,boards:data.boards,selected})
        let saving = false
        port.onmessage = async ({data:request}) => {
          if (request.action === "close") { close(); position(); return }
          if (saving || port !== channel.port1) return
          const {space,action,comment} = request
          try {
            if (action === "roster") {
              const members = await send(action,{space})
              channel.port1.postMessage({space,members})
            } else if (action === "asset") {
              const allowed = items.some(item => item.space === space &&
                (item.imageAsset === request.asset || item.iconAsset === request.asset))
              if (!allowed) return
              const dataUrl = await send(action,{space,asset:request.asset})
              if (port === channel.port1) channel.port1.postMessage({asset:request.asset,dataUrl})
            } else if (action === "openSnapshot") {
              const match = items.find(item => item.space === space && item.id === request.id)
              if (!match) return
              await send(action,{space,id:match.id})
            } else if (action === "save") {
              const source = items.find(item => item.id === request.id && item.space === request.from)
              if (items.length && !source) return
              saving = true
              const state = await send(action,{selection,space,comment,source:source && {id:source.id,space:source.space}})
              channel.port1.postMessage({state})
              clearOffer()
              getSelection()?.removeAllRanges()
              await load()
              setTimeout(() => { if (port === channel.port1) { close(); position() } },700)
            }
          } catch (error) {
            saving = false
            if (action === "roster") {
              channel.port1.postMessage({space,members:[]})
            } else if (action === "asset") {
              // Stored media is optional; keep the card readable if unavailable.
            } else {
              channel.port1.postMessage({error:error?.message || "Could not access this board. Check your permissions or try again."})
            }
          }
        }
      }
      shadow.append(frame)
      frame.showPopover()
      const left = Math.max(10, Math.min(innerWidth - frame.offsetWidth - 10, rect.left))
      const below = rect.bottom + 8
      const top = below + frame.offsetHeight <= innerHeight - 10
        ? below
        : Math.max(10, rect.top - frame.offsetHeight - 8)
      frame.style.left = left + "px"
      frame.style.top = top + "px"
      position()
    }
    shadow.append(button)
    pins.set(button,range)
    return button
  }
  function clearOffer() {
    if (offer) { pins.delete(offer); offer.remove(); offer = undefined }
  }
  function select(selection, nextMeta) {
    if (nextMeta) pageMeta = nextMeta
    clearOffer()
    const user = getSelection()
    if (!selection?.quote || user?.toString().trim() !== selection.quote || !user.rangeCount || frame) return
    const range = user.getRangeAt(0).cloneRange()
    if (!document.body.contains(range.commonAncestorContainer)) return
    offer = pin(range,{offer:true,label:"Clip",aria:"Clip"},selection)
    position()
  }
  document.addEventListener("pointerdown", event => {
    if (frame && event.target !== host) { close(); position() }
  }, {...options, capture:true})
  document.addEventListener("selectionchange",clearOffer,options)
  window.addEventListener("resize",position,options)
  window.addEventListener("scroll",position,{...options,capture:true})
  window.navigation?.addEventListener("navigatesuccess",position,options)

  // Match visible text across markup and whitespace changes. Only reattach
  // repeated quotes when the saved surrounding text breaks the tie.
  function paint() {
    hover.clear()
    for (const button of pins.keys()) {
      if (button !== offer) { button.remove(); pins.delete(button) }
    }
    const marks = new Highlight()
    const mentionedMarks = new Highlight()
    CSS.highlights.set(highlight,marks)
    CSS.highlights.set(mentionHighlight,mentionedMarks)
    if (!data?.clips.length) return
    let text = ""
    const spans = []
    const walk = document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const node = walk.currentNode, parent = node.parentElement
      if (!parent || parent.isContentEditable || parent.closest("script,style,noscript,textarea,select,form,[hidden],[aria-hidden=true]") ||
          !parent.checkVisibility({visibilityProperty:true,opacityProperty:true})) continue
      for (const match of node.data.matchAll(/\S+/g)) {
        spans.push({node,start:text.length,offset:match.index})
        text += match[0]
      }
    }
    const clean = s => s.replace(/\s/g,"")
    const groups = new Map()
    for (const item of data.clips) {
      const needle = clean(item.quote)
      if (!needle) continue
      const before = clean(item.prefix), after = clean(item.suffix)
      let best = -1, index, tied
      for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle,i+1)) {
        let score = 0
        for (let j = 1; j <= before.length && text[i-j] === before.at(-j); j++) score++
        for (let j = 0; j < after.length && text[i+needle.length+j] === after[j]; j++) score++
        if (score > best) { best = score; index = i; tied = false }
        else if (score === best) tied = true
      }
      if (index === undefined || tied) continue
      const key = index + "/" + needle.length
      if (!groups.has(key)) {
        const start = spans.findLast(s => s.start <= index)
        const end = spans.findLast(s => s.start < index + needle.length)
        const range = new Range()
        range.setStart(start.node,start.offset + index - start.start)
        range.setEnd(end.node,end.offset + index + needle.length - end.start)
        groups.set(key,{range,items:[]})
      }
      groups.get(key).items.push(item)
    }
    const boardLabels = new Map((data?.boards || []).map(board => [board.name, board.label]))
    for (const {range,items} of groups.values()) {
      const mentioned = items.some(item => item.mentionedMe)
      ;(mentioned ? mentionedMarks : marks).add(range)
      const authors = [...new Set(items.map(item => item.byline?.trim()).filter(Boolean))]
      const lead = authors[0]?.slice(0, 18) || ""
      const label = lead || (items.length + (items.length === 1 ? " clip" : " clips"))
      const extra = authors.length > 1 ? "+" + (authors.length - 1) : items.length > 1 ? String(items.length) : ""
      const aria = (mentioned ? "@ " : "") + label + (extra ? " " + extra : "")
      const tip = items.map(item => {
        const where = boardLabels.get(item.space) || item.space
        const preview = item.comment?.trim().slice(0, 80)
        return item.byline + " (" + where + ")" + (preview ? ": " + preview : "")
      }).join("\n")
      pin(range,{lead,label,extra,aria,tip,mentioned},items[0],items)
    }
    position()
  }
  async function load() {
    const id = ++generation
    try {
      const next = await send("load")
      if (id !== generation || !host.isConnected) return
      data = next
      paint()
    } catch { /* retry on the next active-tab refresh */ }
  }
  const observer = new MutationObserver(() => {
    if (!data?.clips.length) return
    clearTimeout(pending)
    pending = setTimeout(paint,300)
  })
  observer.observe(document.body,{subtree:true,childList:true,characterData:true})
  controller.signal.addEventListener("abort",() => observer.disconnect())
  globalThis.trailClips = {url,selected,select,load,remove}
  select(selection, meta)
  load()
}
