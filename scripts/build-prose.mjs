// MV3 forbids runtime evaluation of element source. Compile the checked-in
// element declaration to a static module, including its methods and accessors.
import {readFileSync, writeFileSync} from "node:fs"
import {resolve} from "node:path"
import {pathToFileURL} from "node:url"

const root = resolve(import.meta.dirname, "..")
const tonkDir = resolve(process.env.TONK_DIR || resolve(root, "tonk"))
const library = pathToFileURL(resolve(tonkDir, "rust/tonk-core/assets/library") + "/")
const source = readFileSync(new URL("prose-editor.yaml", library), "utf8")
const element = source.split("element!: &prose-editor\n")[1].split("\nview!:")[0]
const callbacks = {
  connected: "connectedCallback",
  disconnected: "disconnectedCallback",
  "attribute-changed": "attributeChangedCallback"
}
let output = `class ProseEditor extends HTMLElement {
  static observedAttributes = ["value","content","readonly","placeholder"]
`
let section
const lines = element.split("\n")
for (let i = 0; i < lines.length; i++) {
  const line = lines[i]
  if (!line.trim() || line.trimStart().startsWith("#") || line.startsWith("  description:")) continue
  if (/^  (method|getter|setter):$/.test(line)) {
    section = line.trim().slice(0, -1)
    continue
  }
  const entry = line.match(/^    ([\w-]+): (?:!include\/text (\.\/prose-editor\/[\w-]+\.js)|\|)$/)
  if (!entry || !section) throw Error("Unsupported prose-editor declaration: " + line)
  const [, name, file] = entry
  let body = ""
  if (file) body = readFileSync(new URL(file, library), "utf8")
  else while (lines[i + 1]?.startsWith("      ")) body += lines[++i].slice(6) + "\n"
  const method = section === "getter" ? "get " + name + "()"
    : section === "setter" ? "set " + name + "(next)"
    : (callbacks[name] || name) + "(...args)"
  const args = section === "getter" ? "" : section === "setter" ? ",next" : ",...args"
  output += `  ${method} { return (\n${body}\n)(this${args}) }\n`
}
output += '}\ncustomElements.define("prose-editor",ProseEditor)\n'
writeFileSync(resolve(root, "extension/library/prose-editor.js"), output)
