#!/usr/bin/env node
/**
 * 步骤 3 辅助：给 _mapping.csv 的人工确认列产出**建议**（不是确认）。
 *
 * 用法：node propose-confirmations.mjs --work <work> [--out confirmations.proposed.json]
 *
 * 判定逻辑：把 TAPD 用例名按功能词切成「功能短语」，再到该功能域的本地 spec 池里找
 * 命中同一短语的用例。命中即建议 confirmed=yes，并附上短语作为 note 供人工复核。
 * 未命中保持候选/低置信。不做任何自动确认，也不改 _mapping.csv。
 */
import { parseArgs, need, readJson, writeText, exists, wp } from './lib.mjs'
// 功能词：切分 TAPD 用例名时作为分隔的通用词
const FUNCTION_WORDS = [
  '新增', '删除', '修改', '编辑', '展示', '显示为', '支持', '筛选', '搜索', '查询', '重置', '列表',
  '详情', '导出', '导入', '批量', '校验', '默认', '正确', '一致', '生效', '可用', '不可', '不能',
  '为空', '非空', '正常', '异常', '状态', '字段', '列头', '接口', '请求', '参数', '数据', '信息',
  '操作', '按钮', '入口', '提示', '文案', '页面', '结果', '内容', '记录', '逻辑', '规则',
  '场景', '情况', '时', '后', '前', '与', '和', '及', '或', '不', '无', '有', '可', '会', '自动'
]
// 通用词：短语命中判定时不算「同一功能点」
const GENERIC = new Set([
  '列表', '详情', '字段', '列头', '筛选', '搜索', '查询', '重置', '导出', '导入', '批量', '校验',
  '默认', '正确', '一致', '生效', '为空', '正常', '异常', '状态', '数据', '信息', '按钮', '入口',
  '提示', '文案', '页面', '结果', '内容', '记录', '规则', '逻辑', '操作', '展示', '新增', '删除'
])

const SEP = ''
const splitPhrases = (name) => {
  let s = String(name || '')
  for (const w of FUNCTION_WORDS) s = s.split(w).join(SEP)
  return s
    .split(new RegExp(`[${SEP},，、/\\\\|:：;；\\-—()（）【】\\[\\]「」]`))
    .map((x) => x.trim())
    .filter((x) => x.length >= 2)
}

const norm = (s) => String(s || '').replace(/[\s\p{P}\p{S}【】（）()「」]/gu, '')

// 一个「功能短语」在本地用例标题里的命中片段：优先长片段，短片段权重低
function sharedTerms(phrase, localTitle) {
  const t = norm(localTitle)
  const hits = []
  const add = (p, w) => {
    if (GENERIC.has(p)) return
    if (!hits.some((h) => h.text === p)) hits.push({ text: p, weight: w })
  }
  if (phrase.length >= 3 && t.includes(norm(phrase))) { add(phrase, phrase.length); return hits }
  for (let n = phrase.length; n >= 3; n -= 1) {
    for (let i = 0; i + n <= phrase.length; i += 1) {
      const p = phrase.slice(i, i + n)
      if (t.includes(norm(p))) add(p, n)
    }
  }
  if (!hits.length && phrase.length === 2 && !GENERIC.has(phrase) && t.includes(norm(phrase))) {
    add(phrase, 2)
  }
  return hits
}

function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const data = readJson(wp(work, 'linkage-data.json'))
  const local = readJson(wp(work, 'local', 'local-cases.json'))
  const seeds = exists(wp(work, 'seed.json')) ? readJson(wp(work, 'seed.json')) : {}
  const localByFile = new Map()
  for (const c of local.cases) {
    if (!localByFile.has(c.file)) localByFile.set(c.file, [])
    localByFile.get(c.file).push(c.title)
  }

  const decisions = {
    _by: 'propose-confirmations（建议，待人工复核）',
    _at: new Date().toISOString().slice(0, 10)
  }
  const proposals = []
  const noLocal = []

  for (const c of data.cases) {
    const s = seeds[c.domain] || {}
    const pool = s.specs || []
    if (!pool.length) { noLocal.push({ caseId: c.caseId, reason: '该功能域无本地 spec 池' }); continue }
    const phrases = splitPhrases(c.name)
    let best = null
    for (const file of pool) {
      for (const title of localByFile.get(file) || []) {
        for (const p of phrases) {
          const hits = sharedTerms(p, title)
          if (!hits.length) continue
          const weight = hits.reduce((a, h) => a + h.weight, 0)
          if (!best || weight > best.weight) best = { file, title, phrase: p, hits, weight }
        }
      }
    }
    if (!best || best.weight < 4) continue
    proposals.push({
      caseId: c.caseId, domain: c.domain, name: c.name,
      localSpec: best.file, localTitle: best.title,
      phrase: best.phrase, hits: best.hits.map((h) => h.text), weight: best.weight
    })
  }

  proposals.sort((a, b) => b.weight - a.weight)
  for (const p of proposals) {
    decisions[p.caseId] = {
      confirmed: 'yes',
      localSpec: p.localSpec,
      localTitle: p.localTitle,
      note: `同一功能点：「${p.phrase}」→ ${p.localSpec} › ${p.localTitle}`.slice(0, 300)
    }
  }

  const outPath = o.out && typeof o.out === 'string' ? o.out : wp(work, 'confirmations.proposed.json')
  writeText(outPath, JSON.stringify(decisions, null, 2) + '\n')
  console.log(JSON.stringify({
    proposed: proposals.length,
    totalCases: data.cases.length,
    noLocalPool: noLocal.length,
    output: outPath
  }, null, 2))
  console.log('\n按命中权重排序（前 40）：')
  for (const p of proposals.slice(0, 40)) {
    console.log(`  [${p.weight}] ${p.caseId} ${p.name}\n        → ${p.localSpec} › ${p.localTitle}   命中「${p.hits.join('/')}」`)
  }
}

try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
