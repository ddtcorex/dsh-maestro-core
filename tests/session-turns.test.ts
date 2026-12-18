import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from 'node:fs'
import { zstdCompressSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { countDanglingTurns } from '../src/host/session-turns.js'

const HEADER = '{"type":"session","version":4,"id":"s1","createdAt":1}\n'
const START = '{"type":"turn/start","seq":1,"time":2,"data":{"turn":1}}\n'
const END = '{"type":"turn/end","seq":2,"time":3,"data":{"turn":1}}\n'

function makeRoot(): string {
  return mkdtempSync(join(tmpdir(), 'dsh-turns-'))
}

function writeZstd(dir: string, name: string, text: string): string {
  mkdirSync(dir, { recursive: true })
  const p = join(dir, name)
  writeFileSync(p, zstdCompressSync(Buffer.from(text)))
  return p
}

describe('countDanglingTurns', () => {
  it('counts an open turn in session.v4.jsonl.zstd and not a closed one', async () => {
    const root = makeRoot()
    try {
      const dir = join(root, '--proj--', 'sess-open')
      writeZstd(dir, 'session.v4.jsonl.zstd', HEADER + START)
      expect(await countDanglingTurns(root)).toBe(1)

      writeZstd(dir, 'session.v4.jsonl.zstd', HEADER + START + END)
      expect(await countDanglingTurns(root)).toBe(0)
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it('judges a session by its newest generation, not an older open log', async () => {
    const root = makeRoot()
    try {
      const dir = join(root, '--proj--', 'sess-gen')
      writeZstd(dir, 'session.jsonl.zstd', HEADER + START)
      writeZstd(dir, 'session.v4.jsonl.zstd', HEADER + START + END)
      expect(await countDanglingTurns(root)).toBe(0)
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it('ignores a log modified outside the window', async () => {
    const root = makeRoot()
    try {
      const dir = join(root, '--proj--', 'sess-old')
      const p = writeZstd(dir, 'session.v4.jsonl.zstd', HEADER + START)
      const old = new Date(Date.now() - 10 * 60 * 1000)
      utimesSync(p, old, old)
      expect(await countDanglingTurns(root)).toBe(0)
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it('returns 0 when the sessions root is missing', async () => {
    await expect(countDanglingTurns('/nonexistent/sessions-root')).resolves.toBe(0)
  })
})
