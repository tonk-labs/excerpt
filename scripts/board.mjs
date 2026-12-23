// Paste the upgrade into an existing Trails space. It only installs
// projections, the remove command and views, preserving the space home.
import {writeFileSync, mkdirSync} from "node:fs"
import {definition, boardSetup, installProse} from "../extension/board.js"
mkdirSync("dist",{recursive:true})
writeFileSync("dist/ksp-repair.yaml",[
  definition("trail-reading"), definition("trail-summary"), definition("trail-format"), boardSetup, installProse
].join("\n"))
