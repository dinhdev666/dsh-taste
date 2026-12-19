import { spawn as nodeSpawn } from 'node:child_process'
import type { ScriptSpawnSpec } from '../../lib/exec.js'

/**
 * Spawn through Node for tests that exercise the real runner seam.
 *
 * The runner only knows the minimal handle shape exposed by DSH subprocess;
 * this adapter mirrors that shape and its collected-stream semantics.
 */
export const seamSpawn = (spec: ScriptSpawnSpec) => {
  const child = nodeSpawn(spec.argv[0], spec.argv.slice(1), {
    cwd: spec.cwd,
    env: { ...process.env, ...spec.env },
    signal: spec.signal,
  })
  const collect = (stream: NodeJS.ReadableStream, cap: number) => {
    let text = ''
    let truncated = false
    stream.on('data', (chunk: Buffer | string) => {
      text += String(chunk)
      if (text.length > cap) {
        text = text.slice(-cap)
        truncated = true
      }
    })
    return { readFrom: () => ({ text, nextOffset: text.length, lossy: truncated }) }
  }
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  const collected = {
    stdout: collect(child.stdout, spec.stdio.stdout.maxBytes),
    stderr: collect(child.stderr, spec.stdio.stderr.maxBytes),
  }
  return {
    collected,
    done: new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      child.on('error', (error) => {
        // The real seam rejects a spawn failure but resolves after a kill: an
        // aborted signal surfaces here as AbortError, which is not a failure.
        if (error.name === 'AbortError') return
        reject(error)
      })
      child.on('close', (exitCode, signal) => resolve({ exitCode, signal }))
    }),
    terminate: () => child.kill(),
  }
}
