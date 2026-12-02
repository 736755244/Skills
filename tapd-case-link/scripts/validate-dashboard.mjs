#!/usr/bin/env node
/**
 * 静态校验看板数据契约与所有 HTML 产物。0 错误才算通过。
 * 用法：node validate-dashboard.mjs --work <work>
 */
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs, need, readJson, readText, exists, wp, fromCsv } from './lib.mjs'

const MARK = '/*__DATA__*/'

function embedded(html, file, errors) {
  if (html.includes(MARK)) errors.push(`${file}: 残留数据占位符 ${MARK}`)
  const m = html.match(/const DATA = (\{.*\});\nconst \$/s)
  if (!m) { errors.push(`${file}: 找不到内嵌 DATA`); return null }
  try { return JSON.parse(m[1]) } catch (e) { errors.push(`${file}: 内嵌 DATA 不可解析 — ${e.message}`); return null }
}

function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const data = readJson(wp(work, 'linkage-data.json'))
  const reportDir = wp(work, 'report')
  const errors = [], warns = []

  // 1. 数据自洽
  if (data.stats.tapdCases !== data.cases.length) errors.push(`stats.tapdCases=${data.stats.tapdCases} ≠ cases.length=${data.cases.length}`)
  const ids = data.cases.map((c) => c.caseId)
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i)
  if (dup.length) errors.push('caseId 重复：' + [...new Set(dup)].slice(0, 5).join(', '))
  const slugs = new Set((data.periods || []).map((p) => p.slug))
  for (const c of data.cases) if (!slugs.has(c.period)) errors.push(`${c.caseId} 的期数 ${c.period} 不在 periods 中`)
  // 已执行（chrome-devtools 实测）的用例可以不依赖本地 spec 建立可信关联；只有「映射确认」才必须有落点。
  const confirmedNoSpec = data.cases.filter((c) => c.link === 'confirmed' && !(c.derived && c.derived.localSpec) && !c.execution)
  if (confirmedNoSpec.length) errors.push(`${confirmedNoSpec.length} 条映射确认用例缺 localSpec，例如 ${confirmedNoSpec[0].caseId}`)
  if (data.meta.periodSource === 'inferred') warns.push('期数为推断（inferred），页面必须显示「推断」提示')

  // 2. 产物齐全
  const index = path.join(reportDir, 'index.html')
  if (!exists(index)) errors.push('缺少总入口 report/index.html')
  else {
    const html = readText(index)
    const d = embedded(html, 'index.html', errors)
    if (d && d.meta.generatedAt !== data.meta.generatedAt) errors.push('index.html 与 linkage-data.json 的 generatedAt 不一致')
    if (d && d.view.kind !== 'all') errors.push('index.html 的 view.kind 不是 all')
    // 期数链接由模板引擎在运行时由 DATA.periods 生成，静态校验检查引擎逻辑 + 内嵌数据。
    if (!html.includes("'periods/'")) errors.push('index.html 模板引擎缺期数链接生成逻辑')
    for (const p of data.periods || []) {
      if (!html.includes(p.slug)) errors.push(`index.html 内嵌数据缺期数 ${p.slug}`)
      const f = path.join(reportDir, 'periods', p.slug + '.html')
      if (!exists(f)) { errors.push(`缺少期数详情 periods/${p.slug}.html`); continue }
      const pd = embedded(readText(f), `periods/${p.slug}.html`, errors)
      if (pd && pd.view.kind !== 'period') errors.push(`${p.slug}.html 的 view.kind 不是 period`)
      if (pd && pd.view.slug !== p.slug) errors.push(`${p.slug}.html 的 view.slug 不匹配`)
      if (pd && pd.meta.generatedAt !== data.meta.generatedAt) errors.push(`${p.slug}.html 的 generatedAt 不一致`)
      if (pd && pd.cases.some((c) => c.period !== p.slug)) errors.push(`${p.slug}.html 混入了其它期用例`)
      if (data.meta.periodSource === 'inferred' && !readText(f).includes('推断')) errors.push(`${p.slug}.html 缺「推断」提示`)
    }
  }

  // 3. 映射表与标记
  const csv = wp(work, '_mapping.csv')
  if (!exists(csv)) errors.push('缺少 _mapping.csv')
  else {
    const cids = fromCsv(readText(csv)).map((r) => r.caseId)
    const dup = cids.filter((x, i) => cids.indexOf(x) !== i)
    if (dup.length) errors.push('_mapping.csv 存在重复 caseId：' + [...new Set(dup)].slice(0, 5).join(', '))
  }
  const marker = wp(work, '_derivation.json')
  if (!exists(marker)) errors.push('缺少 _derivation.json')

  const report = { errors: errors.length, warnings: warns.length, details: [...errors, ...warns.map((w) => '⚠ ' + w)],
    pages: 1 + (data.periods || []).length, cases: data.cases.length }
  console.log(JSON.stringify(report, null, 2))
  if (errors.length) process.exit(1)
  console.log('\n✓ 静态校验通过（渲染验收仍需真实浏览器）')
}

try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
