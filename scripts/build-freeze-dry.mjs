// Bundle freeze-dry into an MV3-safe IIFE script injected on demand when
// capturing a page snapshot alongside a clipping.
import {build} from "esbuild"
import {resolve} from "node:path"

const root = resolve(import.meta.dirname, "..")

const browserShims = {
  name: "browser-shims",
  setup(build) {
    build.onResolve({filter: /^util$/}, () => ({path: "util", namespace: "shim"}))
    build.onLoad({filter: /^util$/, namespace: "shim"}, () => ({
      contents: `export function format(fmt, ...args) {
        let i = 0;
        return String(fmt).replace(/%[sdifj]/g, m => i < args.length ? String(args[i++]) : m);
      }
      export default { format };`,
      loader: "js"
    }))
  }
}

await build({
  stdin: {
    contents: `import {freezeDry} from "freeze-dry";\nglobalThis.__trailsFreezeDry = freezeDry;\n`,
    resolveDir: root,
    loader: "js"
  },
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome137"],
  minify: true,
  define: {
    "process.env.NODE_ENV": '"production"'
  },
  plugins: [browserShims],
  outfile: resolve(root, "extension/library/freeze-dry.js")
})
