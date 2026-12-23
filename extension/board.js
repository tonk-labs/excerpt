import {installBoard, threads} from "./threads.js"

// Keep the searchable note and clip shapes stable. Composable projections on
// the same entity add site metadata, content-addressed image/icon/snapshot
// assets, authorship, threading and source links.
export const boardSchema = {
  "trail-clip": {url:"text", title:"text", link:"text", author:"entity", byline:"text",
    created:"text", thread:"entity", original:"entity", savedby:"entity"},
  "trail-format": {markdown:"text", accent:"text", paper:"text"},
  "trail-summary": {summary:"text"},
  "trail-site": {site:"text"},
  "trail-image": {image:"entity"},
  "trail-icon": {icon:"entity"},
  "trail-snapshot": {snapshot:"entity", captured:"text"},
  "trail-mention": {clip:"entity", recipient:"entity"}
}

// Read the existing clip attributes through a separate view model. The
// zero-or-more bindings repeat their own element only when media exists.
export const cardModel = `concept!: &trail-card
  description: "Clipping with optional media"
  with:
    title: trail-clip-title
    link: trail-clip-link
    byline: trail-clip-byline
    thread: trail-clip-thread
    created: trail-clip-created
    url: trail-clip-url
    quote: trail-note-quote
    comment: trail-note-comment
  maybe:
    markdown: trail-format-markdown
    accent: trail-format-accent
    paper: trail-format-paper
    summary: trail-summary-summary
    site: trail-site-site
    image:
      description: "Preview image"
      the: xyz.tonk.trail-image/image
      as: entity
      pick: :all
    icon:
      description: "Site icon"
      the: xyz.tonk.trail-icon/icon
      as: entity
      pick: :all
    captured: trail-snapshot-captured
    snapshot:
      description: "Archived page"
      the: xyz.tonk.trail-snapshot/snapshot
      as: entity
      pick: :all
`

export const boardViews = `view!:
  this: trail-clip
  show:
    label: "{title}"
    directory: |
      <style>
        .trail-board {box-sizing:border-box;width:100%;min-height:100dvh;margin:0;padding:0 clamp(.8rem,2vw,1.5rem) 2rem;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
        .trail-board-head {position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;margin:0 0 1rem;padding:.85rem 0;background:light-dark(#fff,#141414);border-bottom:1px solid light-dark(rgba(0,0,0,.08),rgba(255,255,255,.1))}
        .trail-board-head h1 {margin:0;font:500 1.75rem/1.2 Georgia,"Times New Roman",serif;letter-spacing:-.01em}
        trail-thread-board-v4 {display:block}
        .trail-board input {flex:1;min-width:0;max-width:26rem;border-radius:9px;border:1px solid #8886;padding:.62rem .8rem;background:transparent;color:inherit}
        .trail-board input:focus {outline:2px solid light-dark(#5381bc,#82a9dd);outline-offset:2px}
        .trail-results:empty {display:none}
        .trail-results {display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,21rem),1fr));gap:1rem;margin-bottom:1rem}
        .trail-results .trail-hit {all:unset;box-sizing:border-box;display:flex;flex-direction:column;align-items:stretch;gap:.35rem;scroll-margin-top:5rem;cursor:pointer;min-width:0;height:auto;max-height:none;padding:.85rem 1rem;border:1px solid #8884;border-radius:12px;background:light-dark(#fff,#1d1d20);white-space:normal;overflow-wrap:anywhere}
        .trail-results .trail-hit:is(:hover,:focus-visible) {border-color:light-dark(#5381bc,#82a9dd);background:light-dark(#f6f9fe,#222831)}
        .trail-hit small {font:500 12px/1.4 system-ui;color:light-dark(#43648b,#acc9f0)}
        .trail-hit strong,.trail-hit .trail-snippet {display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;-webkit-line-clamp:2;font:600 16px/1.35 system-ui}
        .trail-hit .trail-snippet {-webkit-line-clamp:3;font:14px/1.55 system-ui;color:light-dark(#52525a,#bcbcc6)}
        .trail-snippet mark {padding:0;margin:0;color:inherit;font-weight:600;background:#ba944633;border-radius:.2em}
        .trail-reader button,.trail-board .trail-card button {height:auto;min-height:0;white-space:normal}
        .trail-reader .trail-retry {cursor:pointer;background:#8882;border:1px solid #8886;color:inherit;border-radius:8px;padding:.55rem 1rem;font:500 14px system-ui}
        .trail-reader prose-editor:not(:defined),.trail-md:not(:defined) {display:none!important}
        .trail-passage:has(.trail-md:not(:defined)) .trail-mark:not(:empty) {display:block!important}
        .trail-reader prose-editor:defined + .trail-plain {display:none}
        .trail-reader {padding:0;border:1px solid #8884;background:light-dark(#fff,#19191c);color:light-dark(#222,#ededf0);border-radius:16px;width:min(96vw,1120px);height:92dvh;max-width:96vw;max-height:94dvh;box-shadow:0 32px 100px #0006;overflow:hidden}
        .trail-reader[open] {display:flex;flex-direction:column}
        .trail-reader::backdrop {background:#10101ab0;backdrop-filter:blur(4px)}
        .trail-reader header {display:flex;align-items:center;gap:1rem;padding:.75rem 1rem;border-bottom:1px solid #8884;font:13px/1.4 system-ui}
        .trail-reader header span {opacity:.72;flex:none}
        .trail-reader header strong {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .trail-reader header a {margin-left:auto;white-space:nowrap;color:light-dark(#184d97,#add1ff);text-decoration:none}
        .trail-reader header a:hover {text-decoration:underline}
        .trail-reader header button {font:20px/1 system-ui;background:#8882;border:0;color:inherit;border-radius:50%;width:30px;height:30px;cursor:pointer;flex:none}
        .trail-reader iframe {flex:1;width:100%;border:0;background:white}
        .trail-reader section {overflow:auto;overscroll-behavior:contain;padding:clamp(1rem,5vw,4rem) max(1.3rem,calc((100% - 44rem)/2));font:18px/1.65 Georgia,serif;overflow-wrap:anywhere}
        .trail-reader section div {white-space:pre-wrap}
        .trail-reader h1 {font:600 1.8rem/1.22 system-ui;margin:0 0 1.5rem}
        .trail-reader prose-editor {display:block;--tonk-prose-bg:transparent;--tonk-prose-border:transparent;--tonk-prose-padding:0;--tonk-prose-font-size:18px;--tonk-prose-font:Georgia,serif;--tonk-prose-heading-font:system-ui;--tonk-prose-fg:currentColor;--tonk-prose-code-bg:#8882;--tonk-prose-code-fg:currentColor}
        @media(max-width:600px){.trail-reader header strong {display:none}.trail-reader header {gap:.6rem}}
        .trail-card[hidden], .trail-board [hidden] {display:none!important}
        .trail-actions {font:13.5px/1.5 system-ui;cursor:auto}
        .trail-actions > .trail-delete {display:block}
        .trail-message {margin-top:.9rem;padding:.25rem 0}
        .trail-message.trail-reply {margin:.5rem 0 0 8px;border-left:2px solid #8884;padding:.55rem 0 .55rem 16px}
        .trail-message-head {display:flex;align-items:center;gap:6px;font-size:12px;margin-bottom:4px}
        .trail-message-head strong {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .trail-avatar {display:grid;place-items:center;color:white;width:18px;height:18px;flex:none;border-radius:50%;font:700 10px system-ui}
        .trail-message time {opacity:.65;white-space:nowrap;font-size:12px}
        .trail-message prose-editor {display:block;overflow-wrap:anywhere;--tonk-prose-padding:0;--tonk-prose-bg:transparent;--tonk-prose-border:transparent;--tonk-prose-font-size:13.5px;--tonk-prose-fg:currentColor}
        .trail-card:has(.trail-message) .trail-author {display:none}
        .trail-delete,.trail-more {color:inherit;cursor:pointer;background:none;border:none;padding:.2rem 0;font:500 12px/1.5 system-ui}
        .trail-delete {opacity:.55;margin-left:auto;flex:none;font-size:11px}
        .trail-delete:hover,.trail-delete[data-confirm] {opacity:1;color:light-dark(#b12024,#ff9999)}
        @media(hover:hover){.trail-card:not(:hover):not(:focus-within) .trail-delete,.trail-message:not(:hover):not(:focus-within) .trail-delete {opacity:0}}
        .trail-more {margin-top:.45rem;text-decoration:underline;text-underline-offset:3px}
        .trail-passage {border-left:3px solid color-mix(in srgb,var(--source-accent,#ab8e3a) 50%,#8885);padding-left:.8rem}
        .trail-card:not(.expanded) .trail-passage {max-height:10.5rem;overflow:hidden}
        .trail-card:not(.expanded) .trail-passage:has(+ .trail-more:not([hidden])) {mask-image:linear-gradient(black 80%,transparent)}
        .trail-mark:empty,.trail-mark:empty + .trail-md,.trail-md:empty,.trail-passage:has(.trail-mark:empty),.trail-passage:has(.trail-md:not(:empty)) .trail-mark {display:none}
        .trail-md:not(:empty) {display:block;--tonk-prose-padding:0;--tonk-prose-fg:currentColor;--tonk-prose-bg:transparent;--tonk-prose-border:transparent;--tonk-prose-font-size:15px}
        .trail-grid {columns:21rem;column-gap:1rem}
        .trail-grid tonk-display[model^=trail-] {display:contents}
        .trail-card {cursor:pointer;break-inside:avoid;overflow:hidden;border-radius:12px;margin:0 0 1rem;scroll-margin-top:5rem;
          background:color-mix(in srgb,var(--source-paper,transparent) 6%,light-dark(#ffffff,#1d1d20));
          border:1px solid light-dark(rgba(0,0,0,.08),rgba(255,255,255,.1));
          box-shadow:light-dark(0 2px 12px rgba(0,0,0,.06),0 4px 16px rgba(0,0,0,.32));
          transition:transform 140ms ease,box-shadow 140ms ease}
        .trail-card:hover {transform:translateY(-2px);box-shadow:light-dark(0 8px 24px rgba(0,0,0,.1),0 10px 28px rgba(0,0,0,.45))}
        .trail-hero-slot {display:block;overflow:hidden;background:light-dark(#f4f4f6,#27272b)}
        .trail-hero-slot tonk-blob-media {display:block}
        .trail-hero-slot tonk-blob-media::part(media) {display:block;width:100%;max-height:14rem;object-fit:cover}
        .trail-card-body {padding:1.1rem 1.25rem 1rem;overflow-wrap:anywhere}
        .trail-excerpt {margin:0;font:15px/1.62 Georgia,"Times New Roman",serif;color:light-dark(#222,#ececef);white-space:pre-wrap}
        .trail-mark:empty, .trail-excerpt:has(.trail-mark:empty) {display:none}
        .trail-page-title {display:none;margin:0;font:600 1.05rem/1.35 system-ui,sans-serif}
        .trail-card-body:has(.trail-mark:empty) .trail-page-title {display:block}
        .trail-card:has(.trail-mark:empty) .trail-title {display:none}
        .trail-summary {margin:.5rem 0 0;font:15px/1.5 Georgia,serif}
        .trail-summary:empty {display:none}
        .trail-mark {background:transparent;color:inherit}
        .trail-passage:hover {border-color:var(--source-accent,#ab8e3a)}
        .trail-note-bubble {display:none}
        .trail-foot {display:flex;align-items:center;justify-content:space-between;gap:.65rem;
          padding:.7rem 1.15rem;font-size:12.5px;line-height:1.35;
          background:light-dark(#fafafa,rgba(255,255,255,.03));
          border-top:1px solid light-dark(rgba(0,0,0,.06),rgba(255,255,255,.08))}
        .trail-source {display:flex;cursor:pointer;font:inherit;flex:1;text-align:left;background:none;border:0;padding:0;align-items:center;gap:.45rem;min-width:0;color:inherit;text-decoration:none}
        .trail-source tonk-display, .trail-foot-meta tonk-display {display:contents}
        .trail-source:hover .trail-title {text-decoration:underline}
        .trail-icon-slot {display:inline-flex;width:16px;height:16px;flex:none;align-items:center;justify-content:center;overflow:hidden;border-radius:3px}
        .trail-icon-slot tonk-blob-media {display:block;width:16px;height:16px}
        .trail-icon-slot tonk-blob-media::part(media) {display:block;width:16px;height:16px;object-fit:contain}
        .trail-site {font-weight:600;color:light-dark(#222,#e8e8ec);white-space:nowrap}
        .trail-site:empty {display:none}
        .trail-title {color:light-dark(#6c6c75,#9e9ea8);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .trail-foot-meta {display:flex;align-items:center;gap:.45rem;flex:none}
        .trail-foot-meta [data-snapshot] {font-size:11px;color:light-dark(#305c95,#a9cfff)}
        .trail-author {flex:none;font-size:11.5px;font-weight:500;padding:.18rem .55rem;border-radius:999px;
          background:light-dark(rgba(0,0,0,.055),rgba(255,255,255,.09));
          color:light-dark(#4a4a52,#d0d0d8);white-space:nowrap}
      </style>
      <tonk-component>
        <script type="tonk/module">
          ${("(" + installBoard + ")(" + threads + ")").replaceAll("\n","\n          ")}
        </script>
      </tonk-component>
      <trail-thread-board-v4 class="trail-board" with={dom.host/with}>
        <header class="trail-board-head">
          <h1>Clippings</h1>
          <input type="search" placeholder="Search pages and notes…" aria-label="Search pages and notes">
        </header>
        <div class="trail-results" role="status"></div>
        <section class="trail-grid">
          <tonk-display model=trail-clip view=ui></tonk-display>
        </section>
      </trail-thread-board-v4>
    ui: |
      <tonk-display entity={this} model=trail-card view=ui></tonk-display>

view!:
  this: trail-card
  show:
    ui: |
      <article class="trail-card" data-clip="{this}" data-thread={thread} data-created={created}
        data-url={url} data-captured={captured} data-accent={accent} data-paper={paper}>
        <div class="trail-hero-slot" data-image={image}><tonk-display entity={image} model=tonk:asset></tonk-display></div>
        <div class="trail-card-body">
          <h2 class="trail-page-title">{title}</h2>
          <p class="trail-summary">{summary}</p>
          <div class="trail-passage"><p class="trail-mark trail-excerpt">{quote}</p><prose-editor readonly class="trail-md">{markdown}</prose-editor></div>
          <button type="button" hidden class="trail-more" aria-expanded="false">Show full passage</button>
          <span hidden class="trail-note-bubble">{comment}</span>
          <div class="trail-actions"></div>
        </div>
        <footer class="trail-foot">
          <button type="button" class="trail-source" title="Read saved page" aria-label="Read {title}">
            <span class="trail-icon-slot" data-icon={icon}><tonk-display entity={icon} model=tonk:asset></tonk-display></span>
            <span class="trail-site">{site}</span>
            <span class="trail-title">{title}</span>
          </button>
          <span class="trail-foot-meta">
            <span data-snapshot={snapshot} title="Archived page">Snapshot</span>
            <span class="trail-author">{byline}</span>
          </span>
        </footer>
      </article>
`

export const boardHome = `concept!: &trail-home
  this: trail:home
  description: Clippings for this space
  with:
    subject:
      description: The repository subject
      the: dialog.replica/subject
      as: entity

view!:
  this: trail:home
  show:
    ui: |
      <tonk-display model=trail-clip></tonk-display>

name!:
  this: id:tonk/space
  entity: trail:home
`

export function passageLink(url, {quote, prefix, suffix}) {
  if (!quote) return url
  const encode = s => encodeURIComponent(s.toWellFormed()).replaceAll("-", "%2D")
  return url + "#:~:text=" + (prefix ? encode(prefix) + "-," : "") +
    encode(quote) + (suffix ? ",-" + encode(suffix) : "")
}

export function people(members = []) {
  const roster = new Map()
  for (const row of members) {
    if (!/^did:key:[a-zA-Z0-9]+$/.test(row.did)) continue
    roster.set(row.did, {name: row.name?.trim() || row.did.slice(-10), isSelf: !!row.is_self})
  }
  const handles = new Map()
  return [...roster].sort(([a], [b]) => a.localeCompare(b)).map(([did, {name, isSelf}]) => {
    const stem = name.replace(/[^\p{L}\p{N}_-]+/gu,"-").replace(/^-|-$/g,"") || did.slice(-10)
    let handle = stem
    while (handles.has(handle.toLowerCase())) handle += "-" + did.slice(-6)
    handles.set(handle.toLowerCase(), did)
    return {did,name,handle,isSelf}
  })
}

export function mentions(comment, members) {
  const tags = new Set(Array.from(comment.matchAll(/(?:^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_-]+)/gu),
    match => match[1].toLowerCase()))
  return members.filter(person => tags.has(person.handle.toLowerCase()))
}

export const schema = {
  ...boardSchema,
  "trail-reading": {markdown:"text"},
  "trail-page": {url: "text", title: "text", body: "text", links: "text"},
  "trail-note": {page: "entity", quote: "text", comment: "text", prefix: "text", suffix: "text"}
}

export function definition(concept) {
  let doc = "", fields = ""
  for (const [key, kind] of Object.entries(schema[concept])) {
    doc += "attribute!: &" + concept + "-" + key + "\n  description: \"Trails " + key +
      "\"\n  the: xyz.tonk." + concept + "/" + key + "\n  as: " + kind + "\n\n"
    fields += "    " + key + ": " + concept + "-" + key + "\n"
  }
  return doc + "concept!: &" + concept + "\n  description: \"Trails\"\n  with:\n" + fields
}


// The same transient command drives the board and extension. Retract
// only this clipping's facts, never the page or shared content blobs.
// Some old spaces also required inline media fields on trail-clip.
// Bind just the common attributes so both schemas use the same rule.
export const removeRules = `concept!: &trail-clip-base
  description: "Common clipping fields"
  with:
${Object.keys(boardSchema["trail-clip"]).map(key => "    " + key + ": trail-clip-" + key).join("\n")}

command!: &trail-remove
  description: "Remove a clipping"
  with:
    clip:
      description: "The clipping to remove"
      the: xyz.tonk.trail-remove/clip
      as: entity
` + ["trail-note", ...Object.keys(boardSchema)].map(name => {
  const model = name === "trail-clip" ? "trail-clip-base" : name
  const mention = name === "trail-mention"
  const bindings = Object.keys(schema[name]).map(key => key + ": ?" + key).join(", ")
  return `
rule!:
  description: "Remove ${name} for a deleted clipping"
  retract!: ${model}
  when:
    - assert: trail-remove
      where: { clip: ?${mention ? "clip" : "this"} }
    - assert: ${model}
      where: { this: ?this, ${bindings} }
`
}).join("")

// Prose is a per-space library component. Tonk keeps it updated on mount.
export const installProse = `library/install!:
  component: tonk:library/prose-editor
  time: 1.0
`
export const boardSetup = [cardModel, removeRules, boardViews].join("\n")
