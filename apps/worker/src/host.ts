// Host tools: a bot tidies folders on the person's own computer (desktop app only, macOS and Windows).
// The worker runs on the host there (apps/desktop/sidecar.ts). Every path must resolve, after symlinks and
// Windows junctions, inside one of the bot's folders. Delete goes to the Trash or Recycle Bin, never a permanent delete.
import { cp, lstat, mkdir, readdir, realpath, rename, rm, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir, platform } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { expandHome } from '@henchly/core'

const run = promisify(execFile)
export const DESKTOP = !!process.env.HENCHLY_DESKTOP
export const hostOn = (bot: { folders: string[] }) => DESKTOP && bot.folders.length > 0
export const TRASH = platform() === 'win32' ? 'Recycle Bin' : 'Trash'

// macOS (APFS default) and Windows ignore case in names.
const same = (a: string) => (platform() === 'linux' ? a : a.toLowerCase())

// The real path, following symlinks and junctions. A path that does not exist yet (a new folder, a move target)
// resolves through its nearest existing parent.
async function real(p: string): Promise<string> {
  try { return await realpath(p) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    const parent = dirname(p)
    if (parent === p) throw e
    return join(await real(parent), basename(p))
  }
}

const inside = (root: string, p: string) => { const r = relative(same(root), same(p)); return r === '' || (!r.startsWith('..') && !isAbsolute(r)) }

// The checked absolute path, or an error the model can read. own=false refuses the allowed folder itself (no move or delete of it).
export async function allowed(folders: string[], path: string, own = true): Promise<string> {
  const e = expandHome(path.trim())
  const p = await real(isAbsolute(e) ? resolve(e) : resolve(folders[0]!, e)) // a bare name means the first allowed folder
  for (const f of folders) {
    const root = await real(resolve(f))
    if (inside(root, p)) {
      if (!own && same(root) === same(p)) throw new Error(`${path} is one of your allowed folders; it cannot be moved or deleted.`)
      return p
    }
  }
  throw new Error(`${path} is outside the folders this bot may use: ${folders.join(', ')}`)
}

const MAX_LIST = 500
export async function hostList(folders: string[], path: string) {
  const dir = await allowed(folders, path)
  const names = await readdir(dir)
  const entries = await Promise.all(names.slice(0, MAX_LIST).map(async (name) => {
    const s = await lstat(join(dir, name)).catch(() => null)
    return { name, type: !s ? 'unknown' : s.isDirectory() ? 'folder' : s.isSymbolicLink() ? 'link' : 'file', size: s?.isFile() ? s.size : undefined, modified: s?.mtime.toISOString().slice(0, 10) }
  }))
  return { folder: dir, entries, ...(names.length > MAX_LIST && { note: `Showing ${MAX_LIST} of ${names.length}.` }) }
}

export async function hostMkdir(folders: string[], path: string) {
  const dir = await allowed(folders, path)
  await mkdir(dir, { recursive: true })
  return { created: dir }
}

// Never overwrites: a move onto an existing name is refused so nothing is lost.
export async function hostMove(folders: string[], from: string, to: string) {
  const src = await allowed(folders, from, false)
  let dst = await allowed(folders, to, true)
  if ((await stat(dst).catch(() => null))?.isDirectory()) dst = await allowed(folders, join(dst, basename(src)), true)
  if (await lstat(dst).catch(() => null)) throw new Error(`${dst} already exists; pick another name`)
  if (inside(src, dst)) throw new Error('Cannot move a folder into itself')
  await mkdir(dirname(dst), { recursive: true })
  try { await rename(src, dst) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    await cp(src, dst, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true }) // across drives: copy, then remove
    await rm(src, { recursive: true })
  }
  return { moved: src, to: dst }
}

// To the Trash (macOS, Finder, so Put Back works) or the Recycle Bin (Windows). The path goes as an argument, never into the script.
export async function hostTrash(folders: string[], path: string) {
  const p = await allowed(folders, path, false)
  if (!(await lstat(p).catch(() => null))) throw new Error(`${path} does not exist`)
  const os = platform()
  if (os === 'darwin')
    await run('osascript', ['-e', 'on run argv', '-e', 'tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)', '-e', 'end run', p])
  else if (os === 'win32')
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName Microsoft.VisualBasic; $p = $env:HENCHLY_TRASH_PATH; ' +
      "if (Test-Path -LiteralPath $p -PathType Container) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin') } " +
      "else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }"],
    { env: { ...process.env, HENCHLY_TRASH_PATH: p } })
  else await run('gio', ['trash', '--', p])
  return { trashed: p, where: TRASH }
}

// Slice 2: sort the desktop icons and keep them arranged. Allowed only when the bot's folders include the desktop folder.
export type Arrange = 'name' | 'kind' | 'date' | 'size' | 'off'
const MAC_ARRANGE: Record<Arrange, string> = { name: 'arranged by name', kind: 'arranged by kind', date: 'arranged by modification date', size: 'arranged by size', off: 'not arranged' }
// Windows: Explorer's desktop view through COM (IShellWindows, IShellBrowser, IFolderView2), as Raymond Chen's
// "manipulating the positions of desktop icons" sample does. Column ids are PKEY_ItemNameDisplay (10), PKEY_ItemTypeText (4),
// PKEY_DateModified (14) and PKEY_Size (12), all in the B725F130 property set.
const WIN_ARRANGE = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[ComImport, Guid("6d5140c1-7436-11ce-8034-00aa006009fa"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IServProv { [PreserveSig] int QueryService(ref Guid sid, ref Guid iid, out IntPtr ppv); }
[ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IShellBrowser { void _1(); void _2(); void _3(); void _4(); void _5(); void _6(); void _7(); void _8(); void _9(); void _10(); void _11(); void _12(); IntPtr QueryActiveShellView(); } // IOleWindow (2) + 10 methods, then slot 13
[StructLayout(LayoutKind.Sequential)] public struct SORTCOLUMN { public Guid fmtid; public uint pid; public int direction; }
[ComImport, Guid("1af3a467-214f-4298-908e-06b03e0b39f9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IFolderView2 {
  void _1(); void _2(); void _3(); void _4(); void _5(); void _6(); void _7(); void _8(); void _9(); void _10(); void _11(); void _12(); void _13(); void _14();
  void _15(); void _16(); void _17(); void _18(); void _19(); void _20(); void _21();
  void SetCurrentFolderFlags(uint mask, uint flags);
  void _23(); void _24();
  void SetSortColumns([MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 1)] SORTCOLUMN[] cols, int count);
}
public static class Desk {
  public static void Arrange(object disp, uint pid, bool on) {
    Guid sid = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"), iid = typeof(IShellBrowser).GUID; IntPtr p;
    Marshal.ThrowExceptionForHR(((IServProv)disp).QueryService(ref sid, ref iid, out p));
    var browser = (IShellBrowser)Marshal.GetObjectForIUnknown(p);
    var view = (IFolderView2)Marshal.GetObjectForIUnknown(browser.QueryActiveShellView());
    if (on) view.SetSortColumns(new[] { new SORTCOLUMN { fmtid = new Guid("B725F130-47EF-101A-A5F1-02608C9EEBAC"), pid = pid, direction = 1 } }, 1);
    view.SetCurrentFolderFlags(1, on ? 1u : 0u); // FWF_AUTOARRANGE
  }
}
'@
$h = 0
$disp = (New-Object -ComObject Shell.Application).Windows().FindWindowSW(0, $null, 8, [ref]$h, 1) # CSIDL_DESKTOP, SWC_DESKTOP, SWFO_NEEDDISPATCH
[Desk]::Arrange($disp, [uint32]$env:HENCHLY_SORT_PID, $env:HENCHLY_SORT_PID -ne '0')
`
const WIN_PID: Record<Arrange, string> = { name: '10', kind: '4', date: '14', size: '12', off: '0' }

// The desktop folder. Windows may move it (OneDrive), so ask Windows rather than guess.
export async function desktopDir(): Promise<string> {
  if (platform() !== 'win32') return join(homedir(), 'Desktop')
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetFolderPath('Desktop')"])
  return stdout.trim()
}

export async function desktopArrange(folders: string[], by: Arrange) {
  const desk = await desktopDir()
  await allowed(folders, desk).catch(() => { throw new Error(`Arranging desktop icons needs the desktop folder (${desk}) in this bot's folders.`) })
  const os = platform()
  if (os === 'darwin')
    await run('osascript', ['-e', `tell application "Finder" to set arrangement of icon view options of window of desktop to ${MAC_ARRANGE[by]}`])
  else if (os === 'win32')
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_ARRANGE], { env: { ...process.env, HENCHLY_SORT_PID: WIN_PID[by] } })
  else throw new Error('Arranging desktop icons works on macOS and Windows only.')
  return { desktop: by === 'off' ? 'no longer kept arranged' : `sorted by ${by} and kept arranged` }
}
