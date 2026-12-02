#!/usr/bin/env node
/**
 * 校验推导标记是否过期。可被 pre-commit-gate 复用（导出 check）。
 * 用法：node check-derivation.mjs --work <work> [--project <root>] [--strict] [--refresh-list]
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, need, readJson, readText, writeJson, exists, wp,
  hashNorm, hashFile, derivationPaths, fromCsv } from './lib.mjs'

const RE = /^\s*(?:\[[^\]]+\]\s*›\s*)?(\S+\.spec\.ts):\d+:\d+\s*›\s*(.+)$/

export function check(work, opts = {}) {
  const P = derivationPaths(work)
  const report = { status: 'derived', mismatches: [], warnings: [], counts: {} }
  if (!exists(P.marker)) {
    report.status = 'missing'
    report.mismatches.push('_derivation.json 不存在，先跑 playwright-derive.mjs')
    return report
  }
  const m = readJson(P.marker)

  let localHash = null
  if (opts.refreshList) {
    const cmd = (opts.command || m.command || 'node_modules/.bin/playwright test --list').split(/\s+/)
    const r = spawnSync(cmd[0], cmd.slice(1), { cwd: opts.project || '.', encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    if (r.error || r.status !== 0) {
      report.mismatches.push('刷新 playwright --list 失败：' + (r.error?.message || `exit ${r.status}`))
      report.status = 'stale'
    } else {
      const cases = []
      for (const line of ((r.stdout || '') + (r.stderr || '')).split('\n')) {
        const x = line.match(RE)
        if (x) cases.push({ file: x[1], title: x[2].trim() })
      }
      localHash = hashNorm(cases)
      report.counts.listed = cases.length
    }
  } else if (exists(P.local)) {
    localHash = hashNorm(readJson(P.local).cases)
  }
  const tapdHash = exists(P.tapd) ? hashNorm(readJson(P.tapd).cases) : null
  const mappingHash = exists(P.mapping) ? hashFile(P.mapping) : null

  const pairs = [
    ['localHash', m.localHash, localHash, '本地用例清单'],
    ['tapdHash', m.tapdHash, tapdHash, 'TAPD 用例快照'],
    ['mappingHash', m.mappingHash, mappingHash, '_mapping.csv']
  ]
  for (const [key, marked, current, label] of pairs) {
    if (marked === null || marked === undefined) {
      report.mismatches.push(`${label} 未记录 hash（${key} 为 null），重跑 build-mapping.mjs`)
      report.status = 'stale'
    } else if (current === null) {
      report.mismatches.push(`${label} 文件缺失`)
      report.status = 'stale'
    } else if (marked !== current) {
      report.mismatches.push(`${label} 已变化：标记 ${marked} ≠ 当前 ${current}`)
      report.status = 'stale'
    }
  }
  report.counts = { ...report.counts, localCases: m.localCases, localSpecs: m.localSpecs, tapdCases: m.tapdCases }

  if (exists(P.mapping)) {
    const rows = fromCsv(readText(P.mapping))
    report.counts.unconfirmed = rows.filter((r) => r.confirmed !== 'yes').length
    if (report.counts.unconfirmed) report.warnings.push(`${report.counts.unconfirmed} 条映射未人工确认（不计入覆盖）`)
  }
  const resultsPath = wp(work, 'results.json')
  if (exists(resultsPath)) {
    const blocked = (readJson(resultsPath).records || []).filter((r) => r.status === 'blocked').length
    if (blocked) report.warnings.push(`${blocked} 条执行结果为 blocked`)
    report.counts.hookSkips = (readJson(resultsPath).hookSkips || []).length
  }
  return report
}

function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const rep = check(work, { refreshList: Boolean(o['refresh-list']), project: o.project || '.', command: typeof o.command === 'string' ? o.command : null })
  console.log(JSON.stringify(rep, null, 2))
  if (rep.status === 'derived') console.log('\n✓ 推导状态一致')
  else {
    console.error('\n✗ 推导状态：' + rep.status + '\n复跑：')
    console.error('  node scripts/playwright-derive.mjs --work ' + work + ' --project .')
    console.error('  node scripts/build-mapping.mjs --work ' + work)
  }
  if (o.strict && rep.status !== 'derived') process.exit(1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
}
