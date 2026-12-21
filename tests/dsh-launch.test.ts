import { describe, it, expect } from 'vitest'
import { resolveDshLaunch, isDshWebCommand } from '../src/host/dsh-launch.js'

const deps = { execPath: '/opt/node/bin/node' }

describe('resolveDshLaunch', () => {
  it('runs the packaged bin through the current node when DSH_BIN is set', () => {
    const launch = resolveDshLaunch(['web', '--no-open'], { ...deps, env: { DSH_BIN: '/rt/current/bin/dsh' } })
    expect(launch).toEqual({ command: '/opt/node/bin/node', args: ['/rt/current/bin/dsh', 'web', '--no-open'] })
  })

  it('runs the dsh binary on PATH when DSH_BIN is unset', () => {
    const launch = resolveDshLaunch(['web', '--no-open'], { ...deps, env: {} })
    expect(launch).toEqual({ command: 'dsh', args: ['web', '--no-open'] })
  })

  it('treats an empty DSH_BIN as unset', () => {
    const launch = resolveDshLaunch(['web'], { ...deps, env: { DSH_BIN: '  ' } })
    expect(launch).toEqual({ command: 'dsh', args: ['web'] })
  })
})

describe('isDshWebCommand', () => {
  it.each([
    'node --import tsx/esm apps/cli/src/bin.ts web --port 9417',
    'node /home/u/.local/share/dsh/current/bin/dsh web --no-open --port 9417',
    'node /x/lib/node_modules/@deepseek-ai/dsh/lib/bin.js web --port 9417',
  ])('recognises %s', cmd => {
    expect(isDshWebCommand(cmd)).toBe(true)
  })

  it.each([
    'node /x/packages/dsh-maestro-supervisor/lib/bin.js daemon',
    'node /x/bin/dsh plugin add foo',
    'node /x/bin/dshweb',
  ])('ignores %s', cmd => {
    expect(isDshWebCommand(cmd)).toBe(false)
  })
})
