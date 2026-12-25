import { execFileSync } from "node:child_process"
import path from "node:path"

const targets = [
  "src/ws/oc-to-server.ts",
  "src/ws/server-to-oc.ts",
  "src/ws/server-to-web.ts",
  "src/ws/web-to-server.ts",
  "src/ws/general.ts",
  "src/data/ae.ts",
  "src/data/bot.ts",
  "src/data/common.ts",
  "src/data/event.ts",
  "src/data/mcServerStatus.ts",
  "src/data/redstone.ts",
  "src/data/user.ts",
  "src/data/static.ts",
  "src/data/world.ts",
]

const bin = path.resolve(
  "node_modules",
  ".bin",
  process.platform === "win32" ? "ts-auto-guard.cmd" : "ts-auto-guard"
)

execFileSync(bin, ["--export-all", ...targets], {
  stdio: "inherit",
  shell: process.platform === "win32",
})
