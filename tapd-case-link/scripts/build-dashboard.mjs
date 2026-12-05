#!/usr/bin/env node
/**
 * 步骤 5：由 linkage-data.json 生成总入口 + 每期详情 HTML。
 * 用法：node build-dashboard.mjs --work <work>
 * 只替换模板数据区，引擎字节不变；同一份数据派生所有页面。
 */
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs, need, readJson, readText, writeText, wp, jsLiteral, SKILL_ROOT } from './lib.mjs'
import { buildPending } from './pending-confirms.mjs'

const MARK = '/*__DATA__*/'

function recount(sub, base) {
  const s = { ...base.stats }
  s.tapdCases = sub.length
  s.confirmed = sub.filter((c) => c.link === 'confirmed').length
  s.candidate = sub.filter((c) => c.link === 'candidate').length
  s.weak = sub.filter((c) => c.link === 'weak').length
  s.manual = sub.filter((c) => c.link === 'manual').length
  s.gap = sub.filter((c) => c.link === 'gap').length
  s.noMatch = sub.filter((c) => c.link === 'no-target').length
  s.humanGate = sub.filter((c) => c.humanGate).length
  s.executed = sub.filter((c) => c.execution).length
  s.passed = sub.filter((c) => c.execution?.status === 'pass').length
  s.blocked = sub.filter((c) => c.execution?.status === 'blocked').length
  return s
}
function sliceDomains(sub, base) {
  return base.domains.map((d) => {
    const l = sub.filter((c) => c.domain === d.name)
    return { ...d, total: l.length,
      p0: l.filter((c) => c.priority === '高').length,
      confirmed: l.filter((c) => c.link === 'confirmed').length,
      candidate: l.filter((c) => c.link === 'candidate').length,
      weak: l.filter((c) => c.link === 'weak').length,
      manual: l.filter((c) => c.link === 'manual').length,
      gap: l.filter((c) => c.link === 'gap').length,
      human: l.filter((c) => c.humanGate).length,
      passed: l.filter((c) => c.execution?.status === 'pass').length }
  })
}

function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const data = readJson(wp(work, 'linkage-data.json'))
  // 本地执行流水：与 serve-report.mjs 的 loadPayload 同口径，静态快照也能出双泳道
  const resultsPath = wp(work, 'results.json')
  const results = fs.existsSync(resultsPath) ? readJson(resultsPath) : { records: [] }
  const records = results.records || []
  const localRuns = records.map((r) => ({
    testId: r.testId || null,
    caseId: r.caseId || null,
    status: r.status || 'not_run',
    specFile: r.specFile || null,
    testTitle: r.testTitle || '',
    startedAt: r.startedAt || null,
    endedAt: r.endedAt || null,
    durationMs: r.durationMs ?? null,
    evidence: r.evidence || '',
    screenshot: r.screenshot || null,
    trace: r.trace || null
  }))
  const localStats = {
    total: (data.localCases || []).length,
    executed: records.length,
    passed: records.filter((r) => r.status === 'pass').length,
    failed: records.filter((r) => r.status === 'no_pass').length,
    running: records.filter((r) => r.status === 'running').length,
    notRun: records.filter((r) => r.status === 'not_run').length,
    unmapped: (results.unmapped || []).length
  }
  // 快照旁路索引：只读，不写回 results.json
  const snapsPath = wp(work, 'snapshots/index.json')
  const snapshots = fs.existsSync(snapsPath) ? readJson(snapsPath) : { items: [] }
  const pending = buildPending(work, data, results)
  const tplPath = path.join(SKILL_ROOT, 'assets', 'dashboard-template.html')
  const tpl = readText(tplPath)
  if (!tpl.includes(MARK)) throw new Error('模板缺少数据占位符 ' + MARK)

  const reportDir = wp(work, 'report')
  fs.mkdirSync(path.join(reportDir, 'periods'), { recursive: true })
  const outputs = []

  const build = (viewData, out) => {
    const html = tpl.replace(MARK, jsLiteral(viewData))
    writeText(out, html)
    outputs.push({ file: path.relative(reportDir, out), kb: +(Buffer.byteLength(html) / 1024).toFixed(1), cases: viewData.cases.length })
  }

  build({ ...data, localRuns, localStats, snapshots, pending, view: { kind: 'all', slug: null, caseIds: data.cases.map((c) => c.caseId) } }, path.join(reportDir, 'index.html'))
  for (const p of data.periods || []) {
    const sub = data.cases.filter((c) => c.period === p.slug)
    const viewData = {
      ...data,
      cases: sub,
      stats: recount(sub, data),
      domains: sliceDomains(sub, data),
      localRuns,
      localStats,
      snapshots,
      pending,
      view: { kind: 'period', slug: p.slug, caseIds: sub.map((c) => c.caseId) }
    }
    build(viewData, path.join(reportDir, 'periods', p.slug + '.html'))
  }
  console.log(JSON.stringify({ periodSource: data.meta.periodSource, totalCases: data.cases.length,
    pages: outputs.length, outputs }, null, 2))
}

try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
