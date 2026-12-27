// 只在统计进程中编译正式 TS 入口，不调用会重建 public/data 的 npm run build。
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'

export function loadParsers(contents) {
  const { outputFiles } = buildSync({
    stdin: { resolveDir: fileURLToPath(new URL('../', import.meta.url)), contents },
    bundle: true, write: false, platform: 'node', format: 'cjs',
  })
  const mod = { exports: {} }
  Function('module', 'exports', outputFiles[0].text)(mod, mod.exports)
  return mod.exports
}
