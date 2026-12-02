#!/usr/bin/env node
/**
 * 步骤 2：从 playwright test --list 推导本地用例清单，并写推导标记。
 * 用法：node playwright-derive.mjs --work <work> --project <项目根> [--list <txt>] [--command "<cmd>"]
 * 只做推导，不跑测试、不改 spec、不读认证文件。
 */
import { spawnSync } from 'node:child_process'
import { parseArgs, need, readText, writeText, writeJson, exists, wp, computeDerivation } from './lib.mjs'

const DEFAULT_COMMAND = 'node_modules/.bin/playwright test --list'
const RE = /^\s*(?:\[[^\]]+\]\s*›\s*)?(\S+\.spec\.ts):\d+:\d+\s*›\s*(.+)$/

function parseList(text) {
  const cases = []
  for (const line of text.split('\n')) {
    const m = line.match(RE)
    if (m) cases.push({ file: m[1], title: m[2].trim() })
  }
  return cases
}

function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const project = o.project || '.'
  const command = typeof o.command === 'string' ? o.command : DEFAULT_COMMAND
  let text
  if (o.list && typeof o.list === 'string') {
    if (!exists(o.list)) throw new Error('找不到 --list 文件：' + o.list)
    text = readText(o.list)
  } else {
    const parts = command.split(/\s+/)
    const r = spawnSync(parts[0], parts.slice(1), { cwd: project, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    text = (r.stdout || '') + (r.stderr || '')
    if (r.error) throw new Error('执行 playwright --list 失败：' + r.error.message)
    if (r.status !== 0) throw new Error(`playwright --list 退出码 ${r.status}；可改用 --list <已保存的输出文件>`)
  }

  const cases = parseList(text)
  if (!cases.length) throw new Error('未从 --list 解析到用例；检查输出格式是否含 <spec.ts>:<行>:<列> › <标题>')

  writeText(wp(work, 'local', 'playwright-list.txt'), text)
  const local = {
    generatedAt: new Date().toISOString(),
    command,
    project,
    cases,
    caseCount: cases.length,
    specCount: new Set(cases.map((c) => c.file)).size
  }
  writeJson(wp(work, 'local', 'local-cases.json'), local)

  const marker = computeDerivation(work, { command, project })
  console.log(JSON.stringify({
    caseCount: local.caseCount, specCount: local.specCount,
    command, derivationStatus: marker.status,
    hashes: { local: marker.localHash, tapd: marker.tapdHash, mapping: marker.mappingHash },
    outputs: ['local/playwright-list.txt', 'local/local-cases.json', '_derivation.json']
  }, null, 2))
}

try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
