#!/usr/bin/env node
/**
 * 步骤 3：关联 TAPD 用例与本地 Playwright 用例，产出 _mapping.csv 与 linkage-data.json。
 * 用法：node build-mapping.mjs --work <work> [--seed <json>] [--relations <json>] [--period-rules <json>] [--results <json>]
 * 重跑保留已确认行与已有执行结果；候选只给建议，不自动确认。
 */
import { parseArgs, need, readJson, readText, writeJson, writeText, exists, wp,
  fromCsv, toCsv, CSV_COLS, sim, HUMAN_GATE, THRESHOLD, computeDerivation } from './lib.mjs'

const slugOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9一-龥]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'period'

function relationsPeriods(cases, rel, plans) {
  const byCase = new Map(), list = [], sets = []
  for (const [i, p] of (rel.plans || []).entries()) {
    const ids = new Set((p.tcaseIds || []).map(String))
    sets.push(ids)
    const slug = p.slug || `p${String(p.id || i).slice(-4)}`
    const inPlan = cases.filter((c) => ids.has(c.id))
    list.push({ slug, name: p.name || slug, created: p.created || '', status: p.status || '', source: 'relations',
      total: inPlan.length })
    for (const id of ids) if (!byCase.has(id)) byCase.set(id, slug)
  }
  // 部分 TAPD 接口会忽略计划/分页参数并返回全量：集合雷同即视为不可信，退回推断。
  const identical = sets.length > 1 && sets.every((s) => s.size === sets[0].size && [...s].every((x) => sets[0].has(x)))
  const tooBig = sets.some((s) => s.size > cases.length)
  if (identical || tooBig) return null
  return { list, byCase, periodSource: 'relations', plansLinked: true,
    note: '计划-用例精确关联来自 TAPD MCP query_test_plan' }
}

function rulesPeriods(cases, rules) {
  const list = [], byCase = new Map()
  const fallback = rules.fallback || 'unscheduled'
  for (const r of rules.rules || []) {
    list.push({ slug: r.slug, name: r.name || r.slug, created: r.created || '', status: r.status || '', source: 'period-rules', total: 0 })
  }
  let fallbackCount = 0
  for (const c of cases) {
    let hit = null
    for (const r of rules.rules || []) {
      const tail = c.id.slice(-7)
      if (r.idRange && tail >= r.idRange[0] && tail <= r.idRange[1]) { hit = r.slug; break }
      const day = (c.created || '').slice(0, 10)
      if (r.dateRange && day >= r.dateRange[0] && day <= r.dateRange[1]) { hit = r.slug; break }
    }
    if (hit) byCase.set(c.id, hit)
    else { byCase.set(c.id, fallback); fallbackCount += 1 }
  }
  if (fallbackCount) list.push({ slug: fallback, name: '未排期 / 存量', created: '', status: '', source: 'period-rules', total: fallbackCount })
  return { list, byCase, periodSource: 'period-rules', plansLinked: false,
    note: '按人工确认的 ID 段 / 日期段归期' }
}

function inferredPeriods(cases) {
  const byDay = new Map()
  for (const c of cases) {
    const d = (c.created || '').slice(0, 10) || '未知日期'
    if (!byDay.has(d)) byDay.set(d, [])
    byDay.get(d).push(c.id)
  }
  const list = [], byCase = new Map()
  for (const [day, ids] of [...byDay.entries()].sort()) {
    const slug = 'batch-' + day.replace(/-/g, '')
    list.push({ slug, name: `用例批次 ${day}`, created: day, status: '', source: 'inferred', total: ids.length })
    for (const id of ids) byCase.set(id, slug)
  }
  return { list, byCase, periodSource: 'inferred', plansLinked: false,
    note: '按 TAPD 用例 created 日期批次推断，非 TAPD 计划关联，待人工确认' }
}

function buildPeriods(cases, o, plans) {
  if (o.relations && typeof o.relations === 'string' && exists(o.relations)) {
    const r = relationsPeriods(cases, readJson(o.relations), plans)
    if (r) return r
    console.error('⚠ relations 集合雷同/越界，疑似 TAPD 忽略过滤参数，退回推断归期')
  }
  if (o['period-rules'] && typeof o['period-rules'] === 'string' && exists(o['period-rules'])) {
    return rulesPeriods(cases, readJson(o['period-rules']))
  }
  return inferredPeriods(cases)
}

function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const t = readJson(wp(work, 'tapd', 'tcases.json'))
  const local = readJson(wp(work, 'local', 'local-cases.json'))
  const plans = exists(wp(work, 'tapd', 'plans.json')) ? readJson(wp(work, 'tapd', 'plans.json')).plans : []
  const seedPath = typeof o.seed === 'string' ? o.seed : wp(work, 'seed.json')
  const seedRaw = exists(seedPath) ? readJson(seedPath) : {}
  const seeds = Object.fromEntries(Object.entries(seedRaw).filter(([k]) => !k.startsWith('_')))
  const resultsPath = typeof o.results === 'string' ? o.results : wp(work, 'results.json')
  const results = exists(resultsPath) ? readJson(resultsPath) : { records: [] }
  const execMap = new Map((results.records || []).map((r) => [r.caseId, r]))
  const csvPath = wp(work, '_mapping.csv')
  const prevRows = exists(csvPath) ? fromCsv(readText(csvPath)) : []
  const dupPrev = [...new Set(prevRows.map((r) => r.caseId).filter((x, i, a) => a.indexOf(x) !== i))]
  if (dupPrev.length) throw new Error('_mapping.csv 存在重复 caseId：' + dupPrev.slice(0, 5).join(', '))
  const prev = new Map(prevRows.map((r) => [r.caseId, r]))

  const P = buildPeriods(t.cases, o, plans)
  const rows = [], cases = []
  const errors = []

  for (const c of t.cases) {
    const domain = t.categories[c.category_id] || '未分类'
    const s = seeds[domain] || { specs: [], routes: [], menu: '—', mode: 'GAP' }
    const pool = local.cases.filter((l) => s.specs.includes(l.file))
    let best = null
    for (const l of pool) {
      const score = sim(c.name, l.title)
      if (!best || score > best.score) best = { file: l.file, title: l.title, score }
    }
    const candidate = best ? { ...best, level: best.score >= THRESHOLD ? 'high' : 'weak' } : null
    const humanGate = s.mode === 'MANUAL' || HUMAN_GATE.test(c.name) || HUMAN_GATE.test(c.expectation || '')
    const caseId = 'TC-' + c.id.slice(-7)
    const prior = prev.get(caseId) || {}
    const exec = execMap.get(caseId) || null
    let link = 'no-target'
    if (exec || prior.confirmed === 'yes') link = 'confirmed'
    else if (s.mode === 'MANUAL') link = 'manual'
    else if (s.mode === 'GAP') link = 'gap'
    else if (candidate && candidate.level === 'high') link = 'candidate'
    else if (candidate) link = 'weak'

    const row = {
      caseId,
      tapdId: c.id,
      tapdUrl: `https://www.tapd.cn/${t.workspaceId}/sparrow/tcase/view/${c.id}`,
      name: c.name,
      domain,
      period: P.byCase.get(c.id) || P.list[P.list.length - 1]?.slug || 'all',
      priority: c.priority || '未标',
      localSpec: prior.localSpec || (candidate && candidate.level === 'high' ? candidate.file : ''),
      localTitle: prior.localTitle || (candidate && candidate.level === 'high' ? candidate.title : ''),
      score: candidate ? candidate.score.toFixed(3) : '',
      confirmed: prior.confirmed || 'no',
      confirmedBy: prior.confirmedBy || '',
      confirmedAt: prior.confirmedAt || '',
      mode: prior.mode || (humanGate ? 'HUMAN-GATE' : s.mode),
      note: prior.note || (s.mode === 'GAP' ? '有运行时路由但无本地 spec' : '')
    }
    if (row.confirmed === 'yes' && (!row.localSpec || !row.localTitle)) {
      errors.push(`${caseId} 已确认但缺 localSpec/localTitle`)
    }
    if (rows.some((r) => r.caseId === caseId)) errors.push(`caseId 重复：${caseId}`)

    rows.push(row)
    cases.push({
      caseId, tapdId: c.id, tapdUrl: row.tapdUrl, domain, period: row.period,
      name: c.name, priority: row.priority,
      steps: c.steps || '', expectation: c.expectation || '', precondition: c.precondition || '',
      created: c.created || '',
      seed: { specs: s.specs || [], routes: s.routes || [], menu: s.menu || '', mode: s.mode },
      candidate, link, humanGate,
      execution: exec ? { ...exec, caseId } : null,
      derived: { localSpec: row.localSpec, localTitle: row.localTitle }
    })
  }
  if (errors.length) throw new Error('映射校验失败：\n  ' + errors.join('\n  '))

  const domainNames = [...new Set([...Object.keys(seeds), ...cases.map((c) => c.domain)])]
  const domains = domainNames.map((name) => {
    const s = seeds[name] || { specs: [], routes: [], menu: '—', mode: 'GAP' }
    const list = cases.filter((c) => c.domain === name)
    return {
      name, menu: s.menu || '', routes: s.routes || [], specs: s.specs || [], mode: s.mode,
      total: list.length,
      p0: list.filter((c) => c.priority === '高').length,
      confirmed: list.filter((c) => c.link === 'confirmed').length,
      candidate: list.filter((c) => c.link === 'candidate').length,
      weak: list.filter((c) => c.link === 'weak').length,
      manual: list.filter((c) => c.link === 'manual').length,
      gap: list.filter((c) => c.link === 'gap').length,
      human: list.filter((c) => c.humanGate).length,
      passed: list.filter((c) => c.execution?.status === 'pass').length
    }
  })

  const periods = P.list.map((p) => {
    const list = cases.filter((c) => c.period === p.slug)
    return {
      ...p, total: list.length,
      p0: list.filter((c) => c.priority === '高').length,
      confirmed: list.filter((c) => c.link === 'confirmed').length,
      passed: list.filter((c) => c.execution?.status === 'pass').length,
      blocked: list.filter((c) => c.execution?.status === 'blocked').length,
      human: list.filter((c) => c.humanGate).length
    }
  })

  const mappedSpecs = new Set(cases.map((c) => c.derived.localSpec).filter(Boolean))
  const orphan = local.cases.filter((l) => !mappedSpecs.has(l.file)).length
  const stats = {
    tapdCases: cases.length, localCases: local.caseCount, localSpecs: local.specCount,
    domains: domains.length, periods: periods.length,
    confirmed: cases.filter((c) => c.link === 'confirmed').length,
    candidate: cases.filter((c) => c.link === 'candidate').length,
    weak: cases.filter((c) => c.link === 'weak').length,
    manual: cases.filter((c) => c.link === 'manual').length,
    gap: cases.filter((c) => c.link === 'gap').length,
    noMatch: cases.filter((c) => c.link === 'no-target').length,
    orphan,
    humanGate: cases.filter((c) => c.humanGate).length,
    executed: cases.filter((c) => c.execution).length,
    passed: cases.filter((c) => c.execution?.status === 'pass').length,
    blocked: cases.filter((c) => c.execution?.status === 'blocked').length
  }

  const marker = exists(wp(work, '_derivation.json')) ? readJson(wp(work, '_derivation.json')) : {}
  const data = {
    meta: {
      title: 'TAPD 用例联动汇总',
      generatedAt: new Date().toISOString(),
      workspaceId: t.workspaceId,
      env: o.env || 'test',
      periodLabel: P.periodSource === 'relations' ? 'TAPD 测试计划' : '用例批次',
      periodSource: P.periodSource,
      periodNote: P.note,
      sources: [
        `TAPD 用例快照（${t.count} 条，${t.source}）`,
        `playwright test --list（${local.caseCount} 例 / ${local.specCount} spec）`,
        `_mapping.csv（人工确认列）`,
        `results.json（${(results.records || []).length} 条执行记录）`,
        P.note
      ],
      derived: {
        localHash: marker.localHash || null, tapdHash: marker.tapdHash || null,
        mappingHash: marker.mappingHash || null, status: marker.status || 'missing',
        derivedAt: marker.derivedAt || null
      }
    },
    stats, domains, periods,
    plans: plans.map((p) => ({ ...p, linked: P.plansLinked,
      note: P.plansLinked ? '已按计划-用例关联归期' : '计划-用例精确关联未取得，页面按批次/规则展示' })),
    cases,
    localCases: local.cases,
    view: { kind: 'all', slug: null, caseIds: cases.map((c) => c.caseId) }
  }

  writeText(csvPath, toCsv(rows))
  writeJson(wp(work, 'linkage-data.json'), data)
  // 映射表变化后刷新推导标记
  computeDerivation(work, { command: marker.command || 'node_modules/.bin/playwright test --list', project: marker.project || '.' })

  console.log(JSON.stringify({ stats, periodSource: P.periodSource, periods: periods.map((p) => ({ slug: p.slug, name: p.name, total: p.total })),
    outputs: ['_mapping.csv', 'linkage-data.json', '_derivation.json'] }, null, 2))
  console.log('\n域分布：')
  for (const d of domains) console.log(`  ${d.name.padEnd(14)} 共 ${String(d.total).padStart(3)} / 确认 ${String(d.confirmed).padStart(3)} / 候选 ${String(d.candidate).padStart(3)} / 人工 ${String(d.human).padStart(3)} / 缺口 ${String(d.gap).padStart(3)}`)
}

try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
