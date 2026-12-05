#!/usr/bin/env node
/** 待确认队列：候选映射 / 人工闸门 / 本地未认领 / 推导草稿。只读，不写任何事实源。 */
import fs from 'node:fs'
import { wp } from './lib.mjs'

const safeJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return {} } }

export function buildPending(work, data, results) {
  const confirmed = safeJson(wp(work, 'confirmations.json'))
  const proposed = safeJson(wp(work, 'confirmations.proposed.json'))
  const cases = data?.cases || []
  const records = results?.records || []
  const items = []

  for (const [caseId, d] of Object.entries(proposed)) {
    if (caseId.startsWith('_') || confirmed[caseId]) continue
    const c = cases.find((x) => x.caseId === caseId)
    items.push({
      kind: 'candidate', caseId,
      name: c?.name || caseId,
      domain: c?.domain || '',
      detail: d.note || d.localTitle || '',
      localSpec: d.localSpec || '',
      localTitle: d.localTitle || ''
    })
  }

  const executed = new Set(records.map((r) => r.caseId).filter(Boolean))
  for (const c of cases) {
    if (!c.humanGate || executed.has(c.caseId)) continue
    items.push({ kind: 'human-gate', caseId: c.caseId, name: c.name, domain: c.domain,
      detail: '支付 / 扫码 / 企微回调等需人接管浏览器' })
  }

  const seen = new Set()
  for (const r of records) {
    if (r.caseId || seen.has(r.testId)) continue
    seen.add(r.testId)
    items.push({ kind: 'unmapped', caseId: null, testId: r.testId, name: r.testTitle || '',
      domain: '本地代码', detail: r.specFile || '', status: r.status })
  }

  const genDir = wp(work, 'remote/generated')
  if (fs.existsSync(genDir)) {
    for (const f of fs.readdirSync(genDir).filter((x) => x.endsWith('.spec.ts'))) {
      items.push({ kind: 'derived-draft', caseId: null, name: f, domain: '远程推导',
        detail: '确认后移入 e2e/specs/' })
    }
  }
  return { generatedAt: new Date().toISOString(), total: items.length, items }
}
