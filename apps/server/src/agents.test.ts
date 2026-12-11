// Sign in with Claude: the token is caught from the command's terminal output, saved, and never shown.
import { describe, it, expect } from 'vitest'
import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startSignIn } from './agents.ts'

describe('Claude sign-in', () => {
  it.skipIf(process.platform === 'win32')('captures the token under a terminal and hides it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'henchly-signin-'))
    const bin = join(dir, 'claude')
    // A fake `claude setup-token`: checks it has a wide terminal, then prints a token in colour.
    await writeFile(bin, `#!/bin/sh\n[ "$1" = setup-token ] || exit 3\necho "Opening browser... cols=$(stty size 2>/dev/null | cut -d' ' -f2)"\nprintf '\\033[32msk-ant-oat01-%s\\033[0m\\n' "$(printf 'a%.0s' $(seq 1 90))"\n`)
    await chmod(bin, 0o755)
    process.env.HENCHLY_CLAUDE_BIN = bin
    let token = ''
    const job = startSignIn('claude', (t) => { token = t })
    for (let i = 0; i < 50 && job.running; i++) await new Promise((r) => setTimeout(r, 100))
    expect(job.code).toBe(0)
    expect(token).toBe(`sk-ant-oat01-${'a'.repeat(90)}`)
    expect(job.lines.join('\n')).toContain('[token saved]')
    expect(job.lines.join('\n')).not.toContain('sk-ant-oat01')
    expect(job.lines.join('\n')).toContain('cols=1000')
  })
})
