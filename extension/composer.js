import "./library/prose-editor.js"

// This public frame has no database API. Only its embedding isolated script
// holds the other end of the private channel and the original selection.
window.addEventListener("message", function connect(event) {
  if (event.source !== parent || event.data !== "trails" || !event.ports[0]) return
  window.removeEventListener("message",connect)
  const port = event.ports[0]
  const $ = selector => document.querySelector(selector)
  const editor = $("#editor"), noteBox = $("#note-box"), boardsEl = $("#boards")
  const filter = $("#board-filter"), save = $("#save"), status = $("#status")
  const suggestions = $("#suggestions"), conversation = $("#conversation")
  let members = [], source, activeBoard = "", boardList = []
  const pendingAssets = new Map()

  function hueFor(name) {
    let hash = 0
    for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)) % 360
    return "hsl(" + hash + " 58% 46%)"
  }

  const close = () => port.postMessage({action:"close"})
  $("#close").onclick = close
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") close()
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save.click()
    if (event.key === "Tab" && suggestions.firstElementChild?.tagName === "BUTTON") {
      event.preventDefault()
      suggestions.firstElementChild.click()
    }
  })

  function suggest() {
    suggestions.replaceChildren()
    const view = editor.editor?.view
    if (!view || !view.state.selection.empty) return
    const {$from} = view.state.selection
    const token = $from.parent.textBetween(0,$from.parentOffset).match(/(?:^|\s)@([\p{L}\p{N}_-]*)$/u)
    if (!token) return
    for (const {handle,did} of members.filter(m => m.handle.toLowerCase().startsWith(token[1].toLowerCase())).slice(0,6)) {
      const button = document.createElement("button")
      button.type = "button"
      button.textContent = "@" + handle
      button.title = did
      button.onmousedown = e => e.preventDefault()
      button.onclick = () => {
        view.dispatch(view.state.tr.insertText("@" + handle + " ",$from.pos-token[1].length-1,$from.pos))
        suggestions.replaceChildren()
        editor.focus()
      }
      suggestions.append(button)
    }
    if (!suggestions.childElementCount) suggestions.append("No matching members on this board")
  }
  for (const type of ["input","keyup","click","change","ready"]) editor.addEventListener(type,suggest)

  function renderBoards() {
    const query = filter.value.trim().toLowerCase()
    boardsEl.replaceChildren()
    for (const board of boardList) {
      if (query && !board.label.toLowerCase().includes(query)) continue
      const button = document.createElement("button")
      button.type = "button"
      button.className = "board-option"
      button.setAttribute("role","option")
      button.setAttribute("aria-selected", String(board.name === activeBoard))
      const dot = document.createElement("span")
      dot.className = "board-dot"
      dot.style.background = hueFor(board.label)
      button.append(dot, board.label)
      if (board.local) {
        const tag = document.createElement("span")
        tag.className = "board-local"
        tag.textContent = "local"
        button.append(tag)
      }
      button.onclick = () => {
        activeBoard = board.name
        update()
      }
      boardsEl.append(button)
    }
  }
  filter.oninput = renderBoards

  function update() {
    renderBoards()
    const copying = source && activeBoard !== source.space
    noteBox.hidden = !!copying
    const label = boardList.find(b => b.name === activeBoard)?.label || "board"
    save.textContent = copying ? "Save to " + label : source ? "Reply" : "Clip"
    status.textContent = copying
      ? "Saves the original clip, comment and author"
      : source ? "Replying in " + label + " · ⌘↵"
      : "⌘↵ to save to " + label
    members = []
    suggestions.replaceChildren()
    if (!copying && activeBoard) port.postMessage({action:"roster",space:activeBoard})
  }

  save.onclick = () => {
    const comment = editor.value
    if (!noteBox.hidden && comment.length > 3000) { status.textContent = "Limit your note to 3,000 characters."; return }
    if (source && !noteBox.hidden && !comment.trim()) { status.textContent = "Write a reply first."; return }
    save.disabled = true
    for (const btn of boardsEl.querySelectorAll("button")) btn.disabled = true
    status.textContent = "Saving…"
    port.postMessage({action:"save",space:activeBoard,id:source?.id,from:source?.space,comment})
  }

  port.onmessage = ({data}) => {
    if (data.error) {
      status.textContent = data.error
      save.disabled = false
      for (const btn of boardsEl.querySelectorAll("button")) btn.disabled = false
    } else if (data.state) {
      status.textContent = "Saved · " + data.state
    } else if (data.members) {
      if (data.space === activeBoard) { members = data.members; suggest() }
    } else if (data.asset) {
      const targets = pendingAssets.get(data.asset) || []
      pendingAssets.delete(data.asset)
      if (typeof data.dataUrl === "string" && data.dataUrl.startsWith("data:image/")) {
        for (const target of targets) {
          target.src = data.dataUrl
          target.hidden = false
          target.onerror = () => { target.hidden = true }
        }
      }
    } else {
      const {items,selection,meta = {},selected} = data
      boardList = data.boards || []
      filter.hidden = boardList.length <= 3
      $("#prefix").textContent = selection.prefix || ""
      $("#quote").textContent = selection.quote || ""
      $("#suffix").textContent = selection.suffix || ""
      if (selection.markdown) {
        const excerpt = document.createElement("prose-editor")
        excerpt.setAttribute("readonly","")
        excerpt.textContent = selection.markdown
        $("#excerpt").replaceChildren(excerpt)
      }
      if (/^#[a-f0-9]{6}$/i.test(selection.accent || meta.accent)) {
        $("#card").style.setProperty("--accent",selection.accent || meta.accent)
      }
      const showAssetOrPreview = (el, asset, previewUrl) => {
        if (asset && meta.space) {
          const list = pendingAssets.get(asset)
          if (list) list.push(el)
          else {
            pendingAssets.set(asset, [el])
            port.postMessage({action:"asset",space:meta.space,asset})
          }
        } else if (previewUrl && /^https?:\/\//i.test(previewUrl)) {
          el.src = previewUrl
          el.hidden = false
          el.onerror = () => { el.hidden = true }
        }
      }
      showAssetOrPreview($("#hero"), meta.imageAsset, meta.image)
      showAssetOrPreview($("#favicon"), meta.iconAsset, meta.icon)
      $("#site").textContent = meta.site || ""
      $("#page-title").textContent = meta.title || ""
      if (meta.space && meta.id) {
        const snap = $("#open-snapshot")
        snap.hidden = false
        if (!meta.snapshotAsset) snap.textContent = "Read saved text"
        snap.title = !meta.snapshotAsset ? "Read saved text" : meta.snapshotCaptured ? "Captured " + meta.snapshotCaptured : "Open archived page snapshot"
        snap.onclick = () => port.postMessage({action:"openSnapshot",space:meta.space,id:meta.id})
      }

      const choose = (item,space) => {
        source = item
        activeBoard = space
        update()
        if (!noteBox.hidden) editor.focus()
      }
      conversation.hidden = !items.length
      document.body.classList.toggle("has-thread", !!items.length)
      for (const item of items) {
        const row = document.createElement("article")
        row.className = "note-item"
        if (item.thread && item.thread !== item.id) row.classList.add("reply")
        if (item.mentionedMe) row.classList.add("mentioned")
        const head = document.createElement("div")
        head.className = "note-head"
        const avatar = document.createElement("span")
        avatar.className = "note-avatar"
        avatar.style.background = hueFor(item.byline || "?")
        avatar.textContent = [...(item.byline || "?")][0].toUpperCase()
        const author = document.createElement("span")
        author.className = "note-author"
        author.textContent = item.byline
        author.title = item.author + " · " + item.created
        const board = document.createElement("span")
        board.className = "note-board"
        board.textContent = "in " + (boardList.find(b => b.name === item.space)?.label || item.space)
        head.append(avatar, author, board)
        if (item.mentionedMe) {
          const at = document.createElement("span")
          at.className = "note-at"
          at.textContent = "@you"
          head.append(at)
        }
        row.append(head)
        if (item.comment?.trim()) {
          const body = document.createElement("prose-editor")
          body.className = "note-body"
          body.setAttribute("readonly","")
          body.textContent = item.comment
          row.append(body)
        }
        const actions = document.createElement("div")
        actions.className = "note-actions"
        for (const [caption,space] of [["Reply",item.space],["Save to board",boardList.find(b => b.name === selected && selected !== item.space)?.name ||
          boardList.find(b => b.name !== item.space)?.name]]) {
          if (!space) continue
          const button = document.createElement("button")
          button.type = "button"
          button.textContent = caption
          button.onclick = () => { choose(item,space); save.scrollIntoView({block:"nearest"}) }
          actions.append(button)
        }
        row.append(actions)
        conversation.append(row)
      }
      choose(items[0],items[0]?.space || selected)
    }
  }
})
