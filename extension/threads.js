// Shared by the side panel and the module stored in the Tonk directory view.
// A partially synced thread may arrive before its root. Keep it visible.
export function threads(items) {
  const groups = new Map()
  for (const item of items) {
    const key = item.thread || item.id
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(item)
  }
  return [...groups.values()].map(group => {
    group.sort((a,b) => a.created.localeCompare(b.created))
    const root = group.find(item => item.id === item.thread) || group[0]
    return {...root, replies:group.filter(item => item !== root)}
  }).sort((a,b) => b.created.localeCompare(a.created))
}

// Runs inside Tonk, with the host's branch and the live rendered records.
// Only modify our own controls. Tonk owns and reconciles the source rows.
export function installBoard(threads) {
  if (customElements.get("trail-thread-board-v4")) return
  const element = (tag, text, cls) => {
    const node = document.createElement(tag)
    if (text) node.textContent = text
    if (cls) node.className = cls
    return node
  }
  customElements.define("trail-thread-board-v4", class extends HTMLElement {
    connectedCallback() {
      this.observer = new MutationObserver(() => this.schedule())
      this.resize = new ResizeObserver(() => this.schedule())
      this.resize.observe(this)
      this.addEventListener("ready",this,{capture:true})
      this.observeRows()
      this.oninput = event => {
        if (event.target.matches('input[type="search"]')) this.search()
      }
      this.onclick = event => {
        const card = event.target.closest(".trail-card")
        if (!card) return
        const more = event.target.closest(".trail-more")
        if (more) {
          const open = more.closest("article").classList.toggle("expanded")
          more.textContent = open ? "Show less" : "Show full passage"
          more.setAttribute("aria-expanded", String(open))
          return
        }
        const selection = window.getSelection()
        if (event.target.closest(".trail-actions, a, button:not(.trail-source)") ||
            event.composedPath().some(node => node.localName === "a") ||
            (event.detail && selection && !selection.isCollapsed && card.contains(selection.anchorNode))) return
        if (!this.querySelector("dialog[open]")) {
          this.readPage({url:card.dataset.url,title:card.querySelector(".trail-title")?.textContent},card)
        }
      }
      this.schedule()
    }
    handleEvent() { this.schedule() }
    observeRows() {
      this.observer.observe(this,{subtree:true,childList:true,characterData:true,attributes:true,
        attributeFilter:["data-thread","data-clip","data-created","data-accent","data-paper"]})
    }
    disconnectedCallback() {
      this.removeEventListener("ready",this,true)
      this.resize.disconnect()
      this.observer.disconnect()
      clearTimeout(this.timer)
      clearTimeout(this.debounce)
    }
    schedule() {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.draw(), 30)
    }
    search() {
      clearTimeout(this.debounce)
      const query = this.querySelector("input").value.trim().toLowerCase()
      this.query = query
      this.pages = []
      this.error = ""
      this.draw()
      if (!query) return
      this.debounce = setTimeout(async () => {
        try {
          const pages = await this.pageRows()
          if (this.query !== query) return
          this.pages = pages
        } catch {
          if (this.query !== query) return
          this.error = "Could only search clippings. Indexed pages are unavailable."
        }
        this.draw()
      }, 180)
    }
    scope() {
      for (let node = this; node; node = node.parentElement || node.getRootNode().host) {
        const value = node.getAttribute("with")
        if (value && /^[^@/?#{}]+@[^/?#{}]+$/.test(value)) return value
      }
      return ""
    }
    async pageRows(url) {
      const fields = ["url","title","body"]
      const found = await window.tonk.query({
        predicate:{with:Object.fromEntries(fields.map(name =>
          [name,{the:"xyz.tonk.trail-page/" + name, as:"Text", cardinality:"one"}]))},
        terms:{...Object.fromEntries(["this",...fields].map(name => [name, {"?":{name}}])), ...(url ? {url} : {})}
      }, {with:this.scope()})
      return (found.rows || found).map(row => ({...row.fields,id:row.this}))
    }
    async readPage(page, card) {
      const dialog = element("dialog","","trail-reader")
      const bar = element("header")
      const label = element("span","Loading saved copy…")
      const title = element("strong",page.title || page.url)
      const origin = element("a","Open latest ↗")
      if (/^https?:\/\//i.test(page.url)) {
        origin.href = page.url
        origin.target = "_blank"
        origin.rel = "noopener noreferrer"
        origin.title = "Visit the live page, which may have changed"
      } else origin.hidden = true
      const close = element("button","×")
      close.setAttribute("aria-label","Close reader")
      close.onclick = () => dialog.close()
      bar.append(label,title,origin,close)
      dialog.append(bar)
      dialog.setAttribute("aria-label",title.textContent)
      dialog.onclose = () => dialog.remove()
      dialog.onclick = event => { if (event.target === dialog) dialog.close() }
      this.append(dialog)
      dialog.showModal()
      const scope = this.scope()
      const at = scope.indexOf("@")
      const candidates = card ? [card] : [...this.querySelectorAll(".trail-card[data-url]")]
        .filter(node => node.dataset.url === page.url)
      const refs = candidates.map(node => ({
        snapshot:node.querySelector("[data-snapshot]")?.dataset.snapshot,
        captured:node.dataset.captured
      })).filter(ref => ref.snapshot)
      // Search can finish before the board has mounted all matching cards.
      if (!card || !refs.length) {
        try {
          const found = await window.tonk.query({
            predicate:{with:{
              url:{the:"xyz.tonk.trail-clip/url",as:"Text",cardinality:"one"},
              snapshot:{the:"xyz.tonk.trail-snapshot/snapshot",as:"Entity",cardinality:"one"},
              captured:{the:"xyz.tonk.trail-snapshot/captured",as:"Text",cardinality:"one"}
            }},
            terms:{this:card ? card.dataset.clip : {"?":{name:"this"}},url:page.url,
              snapshot:{"?":{name:"snapshot"}},captured:{"?":{name:"captured"}}}
          },{with:scope})
          for (const row of found.rows || found) if (row.fields.snapshot) refs.push(row.fields)
        } catch { /* Already rendered references are sufficient offline. */ }
      }
      if (!dialog.open) return
      const tried = new Set()
      for (const ref of refs.sort((a,b) => (b.captured || "").localeCompare(a.captured || ""))) {
        const asset = ref.snapshot
        if (at < 1 || !/^(asset|blob):[a-zA-Z0-9]+$/.test(asset) || tried.has(asset)) continue
        tried.add(asset)
        try {
          // Match tonk-blob-media. The portal compares the literal DID in
          // the route to the active space before forwarding the request.
          const path = "/api/repository/" + scope.slice(at+1) +
            "/branch/" + scope.slice(0,at) + "/blob/" + asset
          const response = await window.fetch(path)
          if (!response.ok) continue
          const html = await response.text()
          if (!dialog.open) return
          if (!html.trim()) continue
          const frame = element("iframe")
          frame.title = "Archived page"
          frame.setAttribute("sandbox","")
          frame.srcdoc = html
          label.textContent = ["Archived",ref.captured?.slice(0,10)].filter(Boolean).join(" · ")
          dialog.append(frame)
          return
        } catch { /* Try another saved capture for a page search. */ }
      }
      if (refs.length) {
        label.textContent = "Archive unavailable"
        const message = element("section")
        const retry = element("button","Retry archive","trail-retry")
        retry.onclick = () => { dialog.close(); this.readPage(page,card) }
        message.append(element("p","The archived page could not be loaded. Check that the space has synced and try again."),retry)
        dialog.append(message)
        return
      }
      let indexed = page, markdown
      try {
        if (card) indexed = (await this.pageRows(page.url)).find(row => row.url === page.url) || page
        if (indexed.id && indexed.body) {
          const result = await window.tonk.query({
            predicate:{with:{markdown:{the:"xyz.tonk.trail-reading/markdown",as:"Text",cardinality:"one"}}},
            terms:{this:indexed.id,markdown:{"?":{name:"markdown"}}}
          },{with:scope})
          markdown = (result.rows || result)[0]?.fields.markdown
        }
      } catch { /* Legacy pages may have only the index text. */ }
      if (!dialog.open) return
      const excerpt = card?.querySelector(".trail-md")?.textContent
      const text = indexed.body || card?.querySelector(".trail-mark")?.textContent ||
        card?.querySelector(".trail-summary")?.textContent
      if (!indexed.body) markdown = excerpt
      label.textContent = indexed.body ? "Indexed text" : text ? "Saved excerpt" : "Page unavailable"
      const article = element("section")
      article.append(element("h1",page.title || page.url))
      if (markdown) {
        const body = element("prose-editor",markdown)
        body.setAttribute("readonly","")
        article.append(body)
      }
      article.append(element("div",text || "No saved text or archive is available.","trail-plain"))
      dialog.append(article)
    }
    removeButton(items, label) {
      const button = element("button", label, "trail-delete")
      button.type = "button"
      button.onclick = async () => {
        if (!button.dataset.confirm) {
          button.dataset.confirm = "yes"
          button.textContent = "Confirm " + label.toLowerCase()
          button.onblur = () => { delete button.dataset.confirm; button.textContent = label }
          return
        }
        button.disabled = true
        try {
          const claims = items.map(item => ({op:"assert",application:{
            predicate:{kind:"transient",concept:{description:"Remove a clipping",
              with:{clip:{the:"xyz.tonk.trail-remove/clip",as:"Entity"}}}},
            parameters:{clip:item.id}
          }}))
          await window.tonk.transact({claims}, {with:this.scope()})
          button.textContent = "Removing…"
          setTimeout(() => {
            if (button.isConnected) {
              button.disabled = false
              button.textContent = "Still visible · retry"
            }
          }, 5000)
        } catch {
          button.disabled = false
          button.textContent = "Could not delete · retry"
        }
      }
      return button
    }
    draw() {
      const grid = this.querySelector(".trail-grid")
      const results = this.querySelector(".trail-results")
      if (!this.isConnected || !grid || !results) return
      this.observer.disconnect()
      try {
        const rows = [...grid.querySelectorAll("article[data-clip]")].map(card => ({
          card, id:card.dataset.clip, thread:card.dataset.thread, created:card.dataset.created || "",
          author:card.querySelector(".trail-author")?.textContent || "",
          comment:card.querySelector(".trail-note-bubble")?.textContent || "",
          quote:card.querySelector(".trail-mark")?.textContent || "",
          url:card.dataset.url || "", title:card.querySelector(".trail-title")?.textContent || "",
          summary:card.querySelector(".trail-summary")?.textContent || ""
        }))
        const words = (this.query || "").split(/\s+/)
        const matches = text => words.every(word => text.toLowerCase().includes(word))
        let count = 0
        for (const root of threads(rows)) {
          const {card, replies} = root
          for (const reply of replies) reply.card.hidden = true
          const items = [root,...replies]
          card.hidden = !matches(items.map(i => [i.title,i.url,i.summary,i.quote,i.comment,i.author].join(" ")).join(" "))
          if (card.hidden) continue
          count++
          for (const key of ["accent","paper"]) {
            const value = card.dataset[key]
            if (/^#[a-f0-9]{6}$/i.test(value)) card.style.setProperty("--source-" + key,value)
          }
          const passage = card.querySelector(".trail-passage")
          const more = card.querySelector(".trail-more")
          if (more && passage) more.hidden = !card.classList.contains("expanded") && passage.scrollHeight <= passage.clientHeight + 1
          const actions = card.querySelector(".trail-actions")
          if (!actions) continue
          const signature = JSON.stringify(items.map(i => [i.id,i.comment,i.author]))
          if (actions.signature === signature) continue
          actions.signature = signature
          actions.replaceChildren()
          const remove = this.removeButton(items,replies.length ? "Delete thread" : "Delete clip")
          if (!root.comment && !replies.length) {
            actions.append(remove)
            continue
          }
          for (const item of items) {
            const line = element("div","","trail-message" + (item === root ? "" : " trail-reply"))
            const head = element("div","","trail-message-head")
            const author = item.author || "Unknown"
            const avatar = element("span",Array.from(author)[0].toUpperCase(),"trail-avatar")
            avatar.setAttribute("aria-hidden","true")
            let hue = 0
            for (const ch of author) hue = (hue * 31 + ch.codePointAt(0)) % 360
            avatar.style.background = "hsl(" + hue + " 58% 46%)"
            const date = new Date(item.created)
            head.append(avatar,element("strong",author))
            if (Number.isFinite(date.getTime())) {
              const time = element("time",date.toLocaleDateString(undefined,{month:"short",day:"numeric"}))
              time.dateTime = item.created
              time.title = date.toLocaleString()
              head.append(time)
            }
            head.append(item === root ? remove : this.removeButton([item],"Delete reply"))
            line.append(head)
            if (item.comment) {
              const body = element("prose-editor",item.comment)
              body.setAttribute("readonly","")
              line.append(body)
            }
            actions.append(line)
          }
        }
        // Keep the triggering result mounted while the reader has focus.
        if (this.querySelector("dialog[open]")) return
        if (results.pages === this.pages && results.count === count && results.error === this.error) return
        results.pages = this.pages
        results.count = count
        results.error = this.error
        results.replaceChildren()
        if (this.error) results.append(element("p", this.error))
        if (this.query) {
          for (const page of this.pages || []) {
            if (!/^https?:\/\//i.test(page.url) || !matches([page.title,page.url,page.body].join(" "))) continue
            const link = element("strong",page.title || page.url)
            const hit = element("button","","trail-hit")
            hit.onclick = () => this.readPage(page)
            hit.append(element("small",new URL(page.url).hostname.replace(/^www\./,"")),link)
            const body = page.body.replace(/\s+/g," ").trim()
            const at = body.toLowerCase().indexOf(words[0])
            if (body) {
              const start = Math.max(0,at - 48)
              const snippet = element("span",start ? "…" : "","trail-snippet")
              let end = start
              if (at >= 0) {
                end = at + words[0].length
                snippet.append(body.slice(start,at),element("mark",body.slice(at,end)))
              }
              snippet.append(body.slice(end,start+180) + (start+180 < body.length ? "…" : ""))
              hit.append(snippet)
            }
            results.append(hit)
          }
        }
        if (!count && !results.childElementCount) results.append(element("p", this.query ? "No matches in this space." : "No clippings yet."))
      } finally {
        this.observeRows()
      }
    }
  })
}
