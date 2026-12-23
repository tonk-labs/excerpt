// Exercise the actual serialized view in an isolated Tonk CLI space.
import {chromium} from "playwright-core"
import {execFileSync} from "node:child_process"
import {mkdtempSync,writeFileSync,rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import assert from "node:assert/strict"
import {boardSetup,boardHome,definition,schema} from "../extension/board.js"
import {scan} from "../extension/trails.js"

const cwd = mkdtempSync(join(tmpdir(),"excerpt-board-"))
const env = {...process.env,HOME:cwd,TONK_SPACES_STATE:join(cwd,"registry"),DO_NOT_TRACK:"1"}
delete env.TONK_SPACE
const tonk = (...args) => execFileSync("tonk",args,{cwd,env,encoding:"utf8"})
function apply(text) {
  writeFileSync(join(cwd,"test.yaml"),text)
  tonk("eval","test.yaml")
}
const record = (id,thread,comment) => `
trail-clip!:
  this: test:${id}
  title: "Example ${id}"
  url: "https://example.org"
  link: "https://example.org"
  author: test:author
  byline: "Test"
  savedby: test:author
  created: "2026-01-0${id}"
  thread: test:${thread}
  original: test:${id}
trail-note!:
  this: test:${id}
  page: test:page
  quote: "${"This is a very long selection. ".repeat(70)}"
  prefix: ""
  suffix: ""
  comment: "${comment}"
`
let browser
try {
  tonk("space","new","cards","--site",join(cwd,"data"))
  apply([...Object.keys(schema).map(definition),boardSetup,boardHome].join("\n"))
  apply(record(1,1,"Initial") + record(2,1,"Followup") + record(3,3,"Unrelated") + `
trail-snapshot!:
  this: test:1
  snapshot: asset:example
  captured: "2026-01-01"
`)
  const html = tonk("render","trail-clip")
  assert.doesNotMatch(html,/Concept mismatch/)
  browser = await chromium.launch({channel:"chromium"})
  const page = await browser.newPage()
  page.setDefaultTimeout(4000)
  await page.route("https://board.test/", r => r.fulfill({contentType:"text/html; charset=utf-8",body:html}))
  await page.goto("https://board.test/")
  await page.addScriptTag({path:"extension/library/prose-editor.js"})
  await page.addStyleTag({content:":root{color-scheme:dark;background:#141416;color:#eee}body{margin:0;display:flex;flex-direction:column;justify-content:center;min-height:100dvh}button{height:36px;white-space:nowrap}"})
  await page.evaluate(() => {
    document.body.setAttribute("with","main@did:key:test")
    window.fetch = async path => {
      window.path = path
      if (path !== "/api/repository/did:key:test/branch/main/blob/asset:example") throw Error("Wrong relay scope")
      return new Response("<!DOCTYPE html><p>Frozen article</p>",{headers:{"Content-Type":"application/octet-stream"}})
    }
    window.tonk = {
      query:async ({predicate,terms}) => predicate.with.snapshot ?
        (terms.url === "https://example.edu" ? [{fields:{snapshot:"asset:example",captured:"2026-02-01"}}] : []) :
        predicate.with.markdown ? [{fields:{markdown:"# Indexed heading\n\nHere is **formatted text**."}}] : [
        {this:"test:remote",fields:{title:"A saved page outside the rendered cards",url:"https://example.edu",body:"navigation"}},
        ...Array.from({length:10},(_,i)=>({this:"test:long"+i, fields:{title:"A very long title that must wrap onto more than one line of a search card",url:"https://long.example/"+i,body:"Search navigation with a lengthy excerpt. ".repeat(12)}})),
        {this:"test:page",fields:{title:"Indexed page",url:"https://example.net",body:"navigation"}},
        {this:"test:other",fields:{title:"Captured page",url:"https://example.org",body:"navigation"}}
      ],
      transact:async ({claims}) => { window.deleted = claims.map(c => c.application.parameters.clip) }
    }
  })
  await page.addScriptTag({content:await page.locator('script[type="tonk/module"]').first().textContent()})
  await page.locator(".trail-reply").waitFor()
  assert.equal(await page.locator("article:visible").count(),2)
  const card = page.locator('article[data-clip="test:1"]')
  assert(await card.locator(".trail-reply").getByText("Followup").isVisible())
  assert.equal(await card.locator(".trail-message-head").count(),2)
  if (process.env.BOARD_PREVIEW) await page.screenshot({path:process.env.BOARD_PREVIEW})
  const close = () => page.getByRole("button",{name:"Close reader"}).click()
  await card.locator(".trail-mark").click({position:{x:10,y:10}})
  await page.frameLocator("dialog iframe").getByText("Frozen article").waitFor()
  assert.equal(await page.locator("dialog iframe").getAttribute("sandbox"),"")
  assert.equal(await page.locator("dialog a").getAttribute("href"),"https://example.org")
  assert.equal(await page.locator("dialog a").textContent(),"Open latest ↗")
  await close()
  await page.locator('article[data-clip="test:3"] .trail-source').click()
  await page.locator("dialog prose-editor h1").getByText("Indexed heading").waitFor()
  await close()
  await card.getByText("Show full passage").click()
  assert(await card.getByText("Show less").isVisible())
  await page.fill("input","followup")
  assert.equal(await page.locator("article:visible").count(),1)
  await page.fill("input","navigation")
  await page.getByText("Indexed page").waitFor()
  for (const width of [1114,1920,375]) {
    await page.setViewportSize({width,height:760})
    assert(await page.locator(".trail-hit").evaluateAll(hits => hits.length === 13 && hits.every(hit =>
      hit.scrollHeight <= hit.clientHeight + 1 && hit.lastChild.getBoundingClientRect().bottom <= hit.getBoundingClientRect().bottom)))
    assert(await page.locator(".trail-results").evaluate(grid =>
      grid.scrollHeight <= grid.clientHeight + 1 && grid.getBoundingClientRect().top < 110 &&
      grid.clientWidth >= innerWidth - 65))
    if (process.env.BOARD_PREVIEW) await page.screenshot({path:process.env.BOARD_PREVIEW+width+".png"})
  }
  await page.setViewportSize({width:1114,height:715})
  await page.locator(".trail-hit").last().scrollIntoViewIfNeeded()
  assert(await page.evaluate(() => scrollY > 0 && document.querySelector(".trail-board-head").getBoundingClientRect().top === 0))
  await page.fill("input","followup")
  await page.locator(".trail-results:empty").waitFor({state:"attached"})
  assert(await page.locator(".trail-board-head").evaluate(head => head.getBoundingClientRect().top === 0))
  await page.fill("input","navigation")
  await page.getByText("A saved page outside the rendered cards").click()
  await page.frameLocator("dialog iframe").getByText("Frozen article").waitFor()
  await close()
  await page.getByText("Indexed page").click()
  await page.locator("dialog prose-editor h1").getByText("Indexed heading").waitFor()
  await close()
  await page.locator(".trail-hit").getByText("Captured page").click()
  await page.frameLocator("dialog iframe").getByText("Frozen article").waitFor()
  await close()
  await page.evaluate(() => { window.savedFetch = window.fetch; window.fetch = async () => new Response("",{status:404}) })
  await page.locator(".trail-hit").getByText("Captured page").click()
  await page.getByText("Retry archive").waitFor()
  assert.equal(await page.locator("dialog prose-editor").count(),0)
  await page.evaluate(() => { window.fetch = window.savedFetch })
  await page.getByText("Retry archive").click()
  await page.frameLocator("dialog iframe").getByText("Frozen article").waitFor()
  await close()
  await page.fill("input","")
  await card.getByText("Delete reply",{exact:true}).click()
  await card.getByText("Confirm delete reply").click()
  assert.deepEqual(await page.evaluate(()=>window.deleted),["test:2"])
  apply("trail-remove!:\n  clip: test:2")
  assert.deepEqual(JSON.parse(tonk("query","trail-clip","--json")).map(r=>r.this).sort(),["test:1","test:3"])
  assert.doesNotMatch(tonk("query","trail-note","--json"),/Followup/)
  await page.route("https://example.org/",r=>r.fulfill({contentType:"text/html",body:
    '<meta name="theme-color" content="#112233"><article><p>See <strong>this</strong> <a href="/guide">guide</a></p><pre><code>SELECT *\n  FROM t;</code></pre></article>'}))
  await page.goto("https://example.org/")
  await page.evaluate(()=>getSelection().selectAllChildren(document.querySelector("article")))
  const result = await page.evaluate(scan)
  assert.match(result.selection.markdown,/\*\*this\*\* \[guide\]\(https:\/\/example.org\/guide\)/)
  assert.match(result.selection.markdown,/```\nSELECT \*\n  FROM t;\n```/)
  await page.evaluate(()=>document.querySelector("article").insertAdjacentHTML("beforeend","<p hidden>private</p><form>private</form>"))
  const indexed = await page.evaluate(scan,true)
  assert.equal(result.page.reading,"")
  assert.match(indexed.page.reading,/SELECT \*\n  FROM t;/)
  assert.doesNotMatch(indexed.page.reading,/private/)
  assert.equal(result.page.accent,"#112233")
  console.log("Rendered threads, expansion, search, removal, Markdown and source colors passed")
} finally {
  await browser?.close()
  rmSync(cwd,{recursive:true,force:true})
}
