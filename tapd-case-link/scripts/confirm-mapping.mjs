#!/usr/bin/env node
/**
 * 把人工裁决写回 _mapping.csv（唯一事实源的 confirmed 列）。
 *
 * 用法：node confirm-mapping.mjs --work <work> [--decisions <json>] [--by <确认人>]
 *
 * decisions.json 格式：
 *   {
 *     "TC-1001956": { "confirmed": "yes", "localSpec": "product-sale-link.spec.ts",
 *                     "localTitle": "商品管理 - 个人售卖链接 › 售卖链接按商品名称检索可回查原行，重置后恢复",
 *                     "note": "同一功能点：售卖链接按商品名检索" },
 *     "TC-1001486": { "confirmed": "no", "note": "删除计划的防误删拦截，本地以手输「删除」实现，同功能点" }
 *   }
 *
 * 规则：
 *   - 只改 decisions 里出现的行；其余行原样保留（人工确认不得被脚本清空）。
 *   - confirmed=yes 必须同时给出 localSpec 与 localTitle，否则报错。
 *   - 已 confirmed=yes 且本次没给决定的行保持不变。
 *   - 不写任何执行结果：results.json 由 reporter 维护。
 */
import { parseArgs, need, readJson, readText, writeText, fromCsv, toCsv, exists, wp } from './lib.mjs'

const VALID = new Set(['yes', 'no', 'gap', 'retired'])

function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const csvPath = wp(work, '_mapping.csv')
  if (!exists(csvPath)) throw new Error('缺少 _mapping.csv，请先执行 build-mapping.mjs')
  const decisionsPath = o.decisions && typeof o.decisions === 'string'
    ? o.decisions
    : wp(work, 'confirmations.json')
  if (!exists(decisionsPath)) throw new Error('缺少裁决文件：' + decisionsPath)

  const decisions = readJson(decisionsPath)
  const by = String(o.by || decisions._by || '人工确认')
  const at = String(o.at || decisions._at || new Date().toISOString().slice(0, 10))

  const rows = fromCsv(readText(csvPath))
  const index = new Map(rows.map((r, i) => [r.caseId, i]))
  const errors = []
  let applied = 0, confirmed = 0

  for (const [caseId, d] of Object.entries(decisions)) {
    if (caseId.startsWith('_')) continue
    const i = index.get(caseId)
    if (i === undefined) { errors.push(`裁决里的 ${caseId} 不在 _mapping.csv 中（用例已删除？）`); continue }
    const row = rows[i]
    const value = String(d.confirmed || '')
    if (!VALID.has(value)) { errors.push(`${caseId} 的 confirmed 取值非法：${value}`); continue }
    if (value === 'yes' && !(d.localSpec || row.localSpec) || value === 'yes' && !(d.localTitle || row.localTitle)) {
      errors.push(`${caseId} 标为 confirmed=yes 但缺 localSpec/localTitle`)
      continue
    }
    row.confirmed = value
    if (d.localSpec) row.localSpec = d.localSpec
    if (d.localTitle) row.localTitle = d.localTitle
    if (d.note) row.note = d.note
    if (value === 'yes') {
      row.confirmedBy = d.confirmedBy || by
      row.confirmedAt = d.confirmedAt || at
      confirmed += 1
    }
    applied += 1
  }
  if (errors.length) throw new Error('裁决写回失败：\n  ' + errors.join('\n  '))

  writeText(csvPath, toCsv(rows))
  console.log(JSON.stringify({
    applied, confirmedYes: confirmed,
    totalRows: rows.length,
    by, at,
    note: '执行结果仍以 results.json 为准；本脚本只改映射表的人工确认列'
  }, null, 2))
}

try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
