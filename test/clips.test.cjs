const {chromium} = require("playwright-core")
const fs = require("node:fs")
const http = require("node:http")
const path = require("node:path")
const os = require("node:os")
const assert = require("node:assert/strict")
const {once} = require("node:events")

async function test() {
  const ext = fs.mkdtempSync(path.join(os.tmpdir(),"trails-clips-"))
  fs.cpSync(path.join(__dirname,"../extension"),ext,{recursive:true})
  fs.appendFileSync(ext+"/database.js","\nObject.assign(self,{api,database,previousBoards,fingerprint})")
  let mediaHits = 0
  const mediaServer = http.createServer((req, res) => {
    mediaHits++
    if (req.url === "/hero.svg") {
      res.writeHead(200, {"Content-Type":"image/svg+xml"})
      return res.end("<svg xmlns='http://www.w3.org/2000/svg' width='320' height='180'><rect width='320' height='180' fill='#ffd866'/></svg>")
    }
    if (req.url === "/icon.svg") {
      res.writeHead(200, {"Content-Type":"image/svg+xml"})
      return res.end("<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><circle cx='16' cy='16' r='14' fill='#222'/></svg>")
    }
    if (req.url === "/style.css") {
      res.writeHead(200, {"Content-Type":"text/css"})
      return res.end("article { color: rgb(34, 51, 68); }")
    }
    res.writeHead(404).end()
  })
  mediaServer.listen(0, "127.0.0.1")
  await once(mediaServer, "listening")
  const mediaOrigin = "http://127.0.0.1:" + mediaServer.address().port
  const context = await chromium.launchPersistentContext("",{headless:true,channel:"chromium",
    args:["--disable-extensions-except="+ext,"--load-extension="+ext]})
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker")
    const send = msg => worker.evaluate(msg => self.database(msg),msg)
    const first = await send({action:"create",space:"friends"})
    const second = await send({action:"create",space:"personal"})
    await worker.evaluate(space => chrome.storage.local.set({space}),first)
    await worker.evaluate(async space => {
      await self.api("repository/" + space + "/branch/main/evaluate?transact=false",
        "POST","prose:\n  this: ?id\n  content: ?content")
    },first)
    const [me] = await send({action:"roster",space:first,subject:first})
    assert.ok(me && me.name && me.handle, "Roster should resolve before the first clip")
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on("pageerror",e => console.error(e.message))
    page.on("console",m => {if(m.type()==="error") console.log(m.text().slice(0,200))})
    const url = "https://example.org/article"
    await page.route(url,route => route.fulfill({contentType:"text/html",
      body:`<head><title>In Search of Objects</title>
        <meta name="theme-color" content="#123456"><meta property="og:description" content="Article description">
        <meta property="og:site_name" content="ben-evans.com">
        <meta property="og:image" content="${mediaOrigin}/hero.svg">
        <link rel="icon" href="${mediaOrigin}/icon.svg">
        <link rel="stylesheet" href="${mediaOrigin}/style.css">
        <script>window.__liveScriptRan = true</script></head>
        <article>Private text outside the clipping.<p>First blue ocean here.</p><p>Second blue <b>ocean</b> there.</p></article>`}))
    await page.goto(url)
    const click = async label => {
      const session = await context.newCDPSession(page)
      try {
        await session.send("DOM.enable")
        for(let i=0; i<100; i++) {
          const {nodes} = await session.send("Accessibility.getFullAXTree")
          const button = nodes.find(n => n.role.value === "button" && n.name?.value === label)
          if (button) {
            const {model:{border:[x,y]}} = await session.send("DOM.getBoxModel",{backendNodeId:button.backendDOMNodeId})
            await page.mouse.click(x+10,y+10)
            return
          }
          await page.waitForTimeout(100)
        }
        throw Error("Missing button "+label)
      } finally { await session.detach() }
    }
    const composer = async () => {
      for (let i=0;i<100;i++) {
        const frame = page.frames().find(f => f.url().endsWith("/composer.html"))
        if (frame) return frame
        await page.waitForTimeout(70)
      }
      throw Error("Composer did not open")
    }
    await page.waitForTimeout(500)
    // Select across an inline element boundary (the second "ocean" inside <b>).
    await page.evaluate(() => {
      const b = document.querySelector("p:last-child b")
      getSelection().setBaseAndExtent(b.firstChild,0,b.firstChild,5)
    })
    await click("Clip")
    const frame = await composer()
    await frame.locator("#editor .ProseMirror").click()
    await page.keyboard.type("A **blue** note for @")
    await frame.locator("#suggestions button").first().waitFor({timeout:2000})
    await page.keyboard.press("Tab")
    await frame.locator("#save").click()
    await frame.waitForSelector("text=Saved ·",{timeout:10000})
    const clips = space => send({action:"clips",space,subject:space,page:{url}})
    // Query the board model itself, including rows missing optional media.
    const card = (space,id) => worker.evaluate(async ({space,id}) => {
      const result = await self.api("repository/" + space + "/branch/main/evaluate?transact=false",
        "POST", "trail-card:\n  this: " + id)
      return result.matches_after[0].results[0]?.fields
    }, {space,id})
    const [clip] = await clips(first)
    assert.equal(clip.quote,"ocean")
    assert.equal(clip.markdown,"**ocean**")
    assert.equal(clip.accent,"#123456")
    assert.equal(clip.site,"ben-evans.com")
    assert.match(clip.imageAsset,/^asset:[a-zA-Z0-9]+$/)
    assert.match(clip.iconAsset,/^asset:[a-zA-Z0-9]+$/)
    assert.match(clip.snapshotAsset,/^asset:[a-zA-Z0-9]+$/)
    assert.ok(clip.snapshotCaptured)
    const rich = await card(first,clip.id)
    assert.equal(rich.title,clip.title)
    assert.ok(!rich.summary)
    assert.ok([rich.image].flat().includes(clip.imageAsset))
    assert.ok([rich.snapshot].flat().includes(clip.snapshotAsset))
    const savedSnap = await send({action:"snapshot",space:first,subject:first,clipId:clip.id})
    assert.match(savedSnap.html,/Second blue/)
    assert.match(savedSnap.html,/data:text\/css;base64,/)
    assert.doesNotMatch(savedSnap.html,/__liveScriptRan/)
    assert.doesNotMatch(savedSnap.html,/color-scheme: initial !important/)
    assert.match(clip.prefix,/Second blue/)
    assert.match(clip.suffix,/there\./)
    assert.equal(clip.byline,me.name)
    assert.match(clip.comment,new RegExp("@" + me.handle))
    assert.equal(clip.mentionedMe,true)
    assert.equal((await send({action:"search",space:first,subject:first,query:"private"})).length,0)
    assert.equal((await send({action:"allMentions",space:first})).length,1)

    // Shut down the origin media server to prove stored clips and board copies
    // render purely from content-addressed Tonk assets with zero external requests.
    mediaServer.close()
    await page.reload()
    await click("@ " + me.name)
    const reply = await composer()
    await reply.locator(".note-item prose-editor").waitFor()
    await reply.locator('#hero[src^="data:image/svg+xml;base64,"]').waitFor()
    await reply.locator('#favicon[src^="data:image/svg+xml;base64,"]').waitFor()
    await reply.locator("#open-snapshot").waitFor()
    const [snapTab] = await Promise.all([
      context.waitForEvent("page"),
      reply.locator("#open-snapshot").click()
    ])
    await snapTab.waitForLoadState("domcontentloaded")
    await snapTab.locator("#jump").waitFor({timeout:10000})
    const archivedText = await snapTab.frameLocator("#archive").locator("article").textContent()
    assert.match(archivedText, /Second blue ocean there\./)
    const archivedColor = await snapTab.frameLocator("#archive").locator("article").evaluate(el => getComputedStyle(el).color)
    assert.equal(archivedColor, "rgb(34, 51, 68)")
    await snapTab.close()
    await reply.locator("#editor .ProseMirror").click()
    await page.keyboard.type("Reply here")
    await reply.locator("#save").click()
    await reply.waitForSelector("text=Saved ·")
    assert.deepEqual((await clips(first)).map(x=>x.thread),[clip.id,clip.id])
    await page.reload()
    await click("@ " + me.name + " 2")
    const copy = await composer()
    await copy.getByText("Save to board").first().click()
    await copy.locator("#save").click()
    await copy.waitForSelector("text=Saved ·")
    const [copied] = await clips(second)
    assert.equal(copied.author,clip.author)
    assert.equal(copied.byline,clip.byline)
    assert.equal(copied.site,clip.site)
    assert.equal(copied.imageAsset,clip.imageAsset)
    assert.equal(copied.iconAsset,clip.iconAsset)
    assert.equal(copied.snapshotAsset,clip.snapshotAsset)
    const copiedSnap = await send({action:"snapshot",space:second,subject:second,clipId:copied.id})
    assert.match(copiedSnap.html,/Second blue/)
    const copiedHero = await send({action:"asset",space:second,subject:second,asset:copied.imageAsset})
    assert.match(copiedHero,/^data:image\/svg\+xml;base64,/)
    assert.equal(copied.original,clip.id)
    assert.equal(copied.comment,clip.comment)
    assert.equal((await clips(first)).length,2)

    assert.equal(copied.markdown,clip.markdown)
    assert.equal(copied.accent,clip.accent)
    const remove = (clipId,count) => send({action:"remove",space:first,subject:first,clipId,count})
    await assert.rejects(remove(clip.id,1),/Thread changed/)
    const [,response] = await clips(first)
    await remove(response.id,1)
    assert.deepEqual((await clips(first)).map(item=>item.id),[clip.id])
    assert.match((await send({action:"snapshot",space:first,subject:first,clipId:clip.id})).html,/Second blue/)
    await remove(clip.id,1)
    assert.deepEqual(await clips(first),[])
    assert.equal((await clips(second)).length,1)
    assert.deepEqual(await send({action:"search",space:first,subject:first,query:"blue"}),[])
    // Verify upgrading a space that briefly had a 12-field trail-clip.
    const legacy12 = await worker.evaluate(async () =>
      (await self.api("repository/legacy12","PUT",{branch:{main:{}}})).name)
    await worker.evaluate(async space => {
      const base = "repository/" + space + "/branch/main"
      await self.api("repository/" + space)
      const fields = {url:"text",title:"text",site:"text",icon:"text",image:"text",link:"text",
        author:"entity",byline:"text",created:"text",thread:"entity",original:"entity",savedby:"entity"}
      let doc = ""
      let body = ""
      for (const [k,t] of Object.entries(fields)) {
        doc += `attribute!: &trail-clip-${k}\n  description: "Trails ${k}"\n  the: xyz.tonk.trail-clip/${k}\n  as: ${t}\n\n`
        body += `    ${k}: trail-clip-${k}\n`
      }
      doc += `concept!: &trail-clip\n  description: "Trails"\n  with:\n${body}`
      await self.api(base + "/evaluate?transact=true", "POST", doc)
    }, legacy12)
    await send({action:"save",inline:true,space:legacy12,subject:legacy12,
      page:{url,title:"In Search of Objects",site:"ben-evans.com",icon:"",image:"",links:[],body:""},
      note:{quote:"ocean",prefix:"Second blue ",suffix:" there.",comment:"Works on 12-field space"}})
    const [upgraded] = await clips(legacy12)
    assert.equal(upgraded.comment,"Works on 12-field space")
    assert.equal(upgraded.site,"ben-evans.com")
    const plain = await card(legacy12,upgraded.id)
    assert.equal(plain.title,upgraded.title)
    assert.equal(plain.site,upgraded.site)
    for (const field of ["image","icon","snapshot"]) assert.ok(!plain[field]?.length)
    const dest = {space:legacy12,subject:legacy12}
    const excerpt = await send({...dest,action:"reader",clipId:upgraded.id})
    assert.equal(excerpt.text,"ocean")
    assert.equal(excerpt.indexed,false)
    await send({...dest,action:"save",page:{url,title:"Paper",links:[],body:"An indexed page",reading:"An **indexed** page"}})
    for (const ref of [{page:{url}},{clipId:upgraded.id}]) {
      const reading = await send({...dest,...ref,action:"reader"})
      assert.equal(reading.indexed,true)
      assert.equal(reading.markdown,"An **indexed** page")
    }
    assert.equal(await send({...dest,action:"upgradeBoard"}),false)
    // Model an older shipped pair of templates, then change just the card.
    const install = async card => worker.evaluate(async ({space,card}) => {
      self.previousBoards.set(await self.fingerprint("older\nboard"),await self.fingerprint("original"))
      await self.api("repository/" + space + "/branch/main/evaluate?transact=true","POST",
        `view!:
  this: trail-clip
  show:
    directory: "older"
    ui: "board"
view!:
  this: trail-card
  show:
    ui: "${card}"
`)
    },{space:legacy12,card})
    await install("customized")
    assert.equal(await send({...dest,action:"upgradeBoard"}),false)
    await install("original")
    assert.equal(await send({...dest,action:"upgradeBoard"}),true)
    assert.equal(await send({...dest,action:"upgradeBoard"}),false)
    assert.equal((await clips(legacy12))[0].id,upgraded.id)
    assert.ok(mediaHits >= 2, "Origin media should have been captured once")
    console.log("Inline Prose clip, asset capture/copy, cross-tag anchor, @mention, reply and upgrade passed")
  } finally {
    mediaServer.close()
    await context.close()
    fs.rmSync(ext,{recursive:true,force:true})
  }
}
test().catch(error => {console.error(error);process.exitCode=1})
