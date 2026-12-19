// Keep the searchable note and clip shapes stable. Composable projections on
// the same entity add site metadata, content-addressed image/icon/snapshot
// assets, authorship, threading and source links.
export const boardSchema = {
  "trail-clip": {url:"text", title:"text", link:"text", author:"entity", byline:"text",
    created:"text", thread:"entity", original:"entity", savedby:"entity"},
  "trail-site": {site:"text"},
  "trail-image": {image:"entity"},
  "trail-icon": {icon:"entity"},
  "trail-snapshot": {snapshot:"entity", captured:"text"},
  "trail-mention": {clip:"entity", recipient:"entity"}
}

export const boardViews = `view!:
  this: trail-note
  show:
    ui: |
      <p class="trail-excerpt"><span class="trail-ctx">{prefix}</span><mark class="trail-mark">{quote}</mark><span class="trail-ctx">{suffix}</span></p>
      <prose-editor readonly class="trail-note-bubble">{comment}</prose-editor>

view!:
  this: trail-image
  show:
    ui: |
      <div class="trail-hero-slot"><tonk-display entity={image} model=tonk:asset></tonk-display></div>

view!:
  this: trail-icon
  show:
    ui: |
      <span class="trail-icon-slot"><tonk-display entity={icon} model=tonk:asset></tonk-display></span>

view!:
  this: trail-site
  show:
    ui: |
      <span class="trail-site">{site}</span>

view!:
  this: trail-snapshot
  show:
    ui: |
      <tonk-component>
        <script type="tonk/module">
          customElements.get("trail-snapshot-link") ||
            customElements.define("trail-snapshot-link", class extends HTMLElement {
              connectedCallback() {
                if (this.shadowRoot) return;
                const root = this.attachShadow({ mode: "open" });
                root.innerHTML =
                  "<style>" +
                  "button{border:0;padding:2px 7px;border-radius:999px;cursor:pointer;" +
                  "font:500 11.5px/1.3 system-ui,-apple-system,sans-serif;" +
                  "background:light-dark(rgba(34,112,232,.1),rgba(88,156,255,.18));" +
                  "color:light-dark(#1a56b0,#a8ceff);white-space:nowrap}" +
                  "button:hover{background:light-dark(rgba(34,112,232,.18),rgba(88,156,255,.28))}" +
                  "dialog{width:min(94vw,1100px);height:min(90vh,860px);padding:0;border:0;" +
                  "border-radius:12px;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.35);" +
                  "background:light-dark(#fff,#1c1c1f);color:light-dark(#1d1d21,#ececf0)}" +
                  "dialog::backdrop{background:rgba(0,0,0,.55);backdrop-filter:blur(4px)}" +
                  ".bar{display:flex;align-items:center;justify-content:space-between;gap:12px;" +
                  "padding:10px 14px;font:500 13px/1.3 system-ui,-apple-system,sans-serif;" +
                  "border-bottom:1px solid light-dark(rgba(0,0,0,.08),rgba(255,255,255,.1))}" +
                  ".bar button{font-size:15px;padding:3px 9px}" +
                  "iframe{display:block;width:100%;height:calc(100% - 43px);border:0;background:#fff}" +
                  "</style>" +
                  "<button type=button>Snapshot</button>" +
                  "<dialog><div class=bar><span>Archived snapshot</span><button type=button class=x>Close</button></div>" +
                  "<iframe sandbox></iframe></dialog>";
                const btn = root.querySelector("button");
                const dlg = root.querySelector("dialog");
                const frame = root.querySelector("iframe");
                const label = root.querySelector(".bar span");
                root.querySelector(".x").onclick = () => dlg.close();
                dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
                btn.onclick = async () => {
                  const scope = this.getAttribute("with") || "";
                  const entity = this.getAttribute("entity") || "";
                  const at = scope.indexOf("@");
                  if (at < 1 || !entity || scope.includes("{")) return;
                  const captured = this.getAttribute("captured") || "";
                  label.textContent = captured ? "Archived snapshot · " + captured.slice(0, 10) : "Archived snapshot";
                  dlg.showModal();
                  if (frame.dataset.loaded === entity) return;
                  const url = "/api/repository/" + scope.slice(at + 1) +
                    "/branch/" + scope.slice(0, at) + "/blob/" + entity;
                  const resp = await window.fetch(url);
                  if (!resp.ok) return;
                  frame.srcdoc = await resp.text();
                  frame.dataset.loaded = entity;
                };
              }
            });
        </script>
      </tonk-component>
      <trail-snapshot-link entity={snapshot} captured={captured} with={dom.host/with}></trail-snapshot-link>

view!:
  this: trail-clip
  show:
    label: "{title}"
    directory: |
      <style>
        .trail-board {max-width:86rem;margin:auto;padding:2rem 1.5rem 4rem;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
        .trail-board-head {display:flex;align-items:baseline;gap:.75rem;margin:0 0 1.75rem;padding-bottom:.9rem;border-bottom:1px solid light-dark(rgba(0,0,0,.08),rgba(255,255,255,.1))}
        .trail-board-head h1 {margin:0;font:500 1.75rem/1.2 Georgia,"Times New Roman",serif;letter-spacing:-.01em}
        .trail-grid {columns:21rem;column-gap:1.5rem}
        .trail-card {break-inside:avoid;overflow:hidden;border-radius:12px;margin:0 0 1.5rem;
          background:light-dark(#ffffff,#1d1d20);
          border:1px solid light-dark(rgba(0,0,0,.08),rgba(255,255,255,.1));
          box-shadow:light-dark(0 2px 12px rgba(0,0,0,.06),0 4px 16px rgba(0,0,0,.32));
          transition:transform 140ms ease,box-shadow 140ms ease}
        .trail-card:hover {transform:translateY(-2px);box-shadow:light-dark(0 8px 24px rgba(0,0,0,.1),0 10px 28px rgba(0,0,0,.45))}
        .trail-hero-slot {display:block;overflow:hidden;background:light-dark(#f4f4f6,#27272b)}
        .trail-hero-slot tonk-blob-media {display:block}
        .trail-hero-slot tonk-blob-media::part(media) {display:block;width:100%;max-height:14rem;object-fit:cover}
        .trail-card-body {padding:1.1rem 1.25rem 1rem;overflow-wrap:anywhere}
        .trail-excerpt {margin:0;font:15px/1.62 Georgia,"Times New Roman",serif;color:light-dark(#222,#ececef);white-space:pre-wrap}
        .trail-ctx {color:light-dark(#9a9aa2,#7e7e88)}
        .trail-mark {background:light-dark(#ffe58f,rgba(255,210,76,.28));color:light-dark(#1a1a1c,#faf7ee);
          padding:.08em .18em;border-radius:3px;-webkit-box-decoration-break:clone;box-decoration-break:clone}
        .trail-note-bubble {display:block;white-space:pre-wrap;margin:.9rem 0 0;padding:.72rem .95rem;
          border-radius:12px;border:0;
          background:light-dark(#edf5ff,rgba(88,156,255,.14));
          color:light-dark(#1f57b0,#b3d4ff);
          font-family:system-ui,-apple-system,sans-serif;font-size:13.5px;line-height:1.5;
          --tonk-prose-padding:0;--tonk-prose-bg:transparent;--tonk-prose-border:transparent;
          --tonk-prose-fg:light-dark(#1f57b0,#b3d4ff);--tonk-prose-font-size:13.5px}
        .trail-note-bubble:empty {display:none}
        .trail-foot {display:flex;align-items:center;justify-content:space-between;gap:.65rem;
          padding:.7rem 1.15rem;font-size:12.5px;line-height:1.35;
          background:light-dark(#fafafa,rgba(255,255,255,.03));
          border-top:1px solid light-dark(rgba(0,0,0,.06),rgba(255,255,255,.08))}
        .trail-source {display:flex;align-items:center;gap:.45rem;min-width:0;color:inherit;text-decoration:none}
        .trail-source tonk-display, .trail-foot-meta tonk-display {display:contents}
        .trail-source:hover .trail-title {text-decoration:underline}
        .trail-icon-slot {display:inline-flex;width:16px;height:16px;flex:none;align-items:center;justify-content:center;overflow:hidden;border-radius:3px}
        .trail-icon-slot tonk-blob-media {display:block;width:16px;height:16px}
        .trail-icon-slot tonk-blob-media::part(media) {display:block;width:16px;height:16px;object-fit:contain}
        .trail-site {font-weight:600;color:light-dark(#222,#e8e8ec);white-space:nowrap}
        .trail-site:empty {display:none}
        .trail-title {color:light-dark(#6c6c75,#9e9ea8);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .trail-foot-meta {display:flex;align-items:center;gap:.45rem;flex:none}
        .trail-author {flex:none;font-size:11.5px;font-weight:500;padding:.18rem .55rem;border-radius:999px;
          background:light-dark(rgba(0,0,0,.055),rgba(255,255,255,.09));
          color:light-dark(#4a4a52,#d0d0d8);white-space:nowrap}
      </style>
      <main class="trail-board">
        <header class="trail-board-head">
          <h1>Clippings</h1>
        </header>
        <section class="trail-grid">
          <tonk-display model=trail-clip view=ui></tonk-display>
        </section>
      </main>
    ui: |
      <article class="trail-card" data-clip="{this}">
        <tonk-display entity={this} model=trail-image view=ui></tonk-display>
        <div class="trail-card-body">
          <tonk-display entity={this} model=trail-note view=ui></tonk-display>
        </div>
        <footer class="trail-foot">
          <a class="trail-source" href="{link}" target="_blank" rel="noopener noreferrer">
            <tonk-display entity={this} model=trail-icon view=ui></tonk-display>
            <tonk-display entity={this} model=trail-site view=ui></tonk-display>
            <span class="trail-title">{title}</span>
          </a>
          <span class="trail-foot-meta">
            <tonk-display entity={this} model=trail-snapshot view=ui></tonk-display>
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
