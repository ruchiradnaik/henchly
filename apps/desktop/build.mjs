// Prepares everything Tauri bundles: the Node sidecar binary, the API+worker script, the web build,
// migrations, skills, and the Docker files. Run from apps/desktop: node build.mjs [--target <rust triple>]
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../..', import.meta.url))
const here = join(repo, 'apps/desktop')
const out = join(here, 'src-tauri/resources/app')
const NODE = 'v24.11.1' // LTS bundled with the app. Bump deliberately; the checksum is verified on download.

// Rust target triple -> Node release file. Tauri needs the sidecar named binaries/node-<triple>[.exe].
const TARGETS = {
  'aarch64-apple-darwin': { file: 'darwin-arm64.tar.gz', bin: 'bin/node' },
  'x86_64-apple-darwin': { file: 'darwin-x64.tar.gz', bin: 'bin/node' },
  'x86_64-pc-windows-msvc': { file: 'win-x64.zip', bin: 'node.exe' },
}
const hostTriple = { 'darwin-arm64': 'aarch64-apple-darwin', 'darwin-x64': 'x86_64-apple-darwin', 'win32-x64': 'x86_64-pc-windows-msvc' }[`${process.platform}-${process.arch}`]
const ti = process.argv.indexOf('--target')
const triple = ti > 0 ? process.argv[ti + 1] : hostTriple
if (!triple || !TARGETS[triple]) throw new Error(`Unsupported target ${triple}. Use one of: ${Object.keys(TARGETS).join(', ')}`)

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

// 1. API + worker as one ESM file.
await build({
  entryPoints: [join(here, 'sidecar.ts')],
  outfile: join(out, 'henchly.mjs'),
  bundle: true, platform: 'node', format: 'esm', target: 'node24',
  // pg-native: optional pg add-on we never use. @1password/sdk: loads a .wasm beside itself; vault_login says it is unavailable.
  external: ['pg-native', '@1password/sdk'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
})

// 2. Web app, with the takeover screen on the desktop noVNC port.
execFileSync('pnpm', ['--filter', '@henchly/web', 'exec', 'vite', 'build', '--outDir', join(out, 'web'), '--emptyOutDir'], {
  cwd: repo, stdio: 'inherit', shell: process.platform === 'win32',
  env: { ...process.env, VITE_NOVNC_URL: 'http://localhost:47872/vnc.html?autoconnect=1&resize=scale&reconnect=1' },
})

// 3. Files read at runtime.
cpSync(join(repo, 'packages/core/drizzle'), join(out, 'drizzle'), { recursive: true })
cpSync(join(repo, 'skills'), join(out, 'skills'), { recursive: true })
cpSync(join(repo, 'sandbox'), join(out, 'sandbox'), { recursive: true })
cpSync(join(here, 'compose.yml'), join(out, 'compose.yml'))

// 4. Node binary for the target, verified against the release's SHASUMS256.txt.
const { file, bin } = TARGETS[triple]
const binDir = join(here, 'src-tauri/binaries')
const dest = join(binDir, `node-${triple}${triple.includes('windows') ? '.exe' : ''}`)
if (!existsSync(dest)) {
  mkdirSync(binDir, { recursive: true })
  const name = `node-${NODE}-${file}`
  const base = `https://nodejs.org/dist/${NODE}`
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text()
  const want = sums.split('\n').find((l) => l.endsWith(`  ${name}`))?.split(' ')[0]
  const buf = Buffer.from(await (await fetch(`${base}/${name}`)).arrayBuffer())
  if (!want || createHash('sha256').update(buf).digest('hex') !== want) throw new Error(`Checksum mismatch for ${name}`)
  const tmp = join(binDir, '.tmp')
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp)
  writeFileSync(join(tmp, name), buf)
  // bsdtar reads zip too. On Windows use the system one: Git's GNU tar may come first on PATH and cannot open zip files.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  execFileSync(tar, ['-xf', name], { cwd: tmp })
  cpSync(join(tmp, name.replace(/\.(tar\.gz|zip)$/, ''), bin), dest)
  chmodSync(dest, 0o755)
  rmSync(tmp, { recursive: true, force: true })
}
console.log(`desktop resources ready for ${triple}`)
