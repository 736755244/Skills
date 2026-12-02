#!/usr/bin/env node
// 共享工具：参数、文件、hash、CSV、相似度。零依赖。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export function parseArgs(argv = process.argv.slice(2)) {
  const o = {}
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i]
    if (!t.startsWith('--')) continue
    const k = t.slice(2)
    if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) o[k] = argv[++i]
    else o[k] = true
  }
  return o
}
export const need = (o, k) => {
  if (!o[k] || o[k] === true) throw new Error('缺少参数 --' + k)
  return o[k]
}
export const exists = (p) => fs.existsSync(p)
export const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
export const readText = (p) => fs.readFileSync(p, 'utf8')
export const writeJson = (p, v) => {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n', 'utf8')
}
export const writeText = (p, v) => {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, v, 'utf8')
}
export const wp = (work, ...segs) => path.join(path.resolve(work), ...segs)

// 规范化 JSON：键排序、去空白，保证 hash 稳定。
export function stable(v) {
  if (Array.isArray(v)) return v.map(stable)
  if (v && typeof v === 'object') {
    const out = {}
    for (const k of Object.keys(v).sort()) out[k] = stable(v[k])
    return out
  }
  return v
}
export const sha = (v) =>
  'sha256:' + crypto.createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(stable(v))).digest('hex').slice(0,16)
export const hashFile = (p) => sha(readText(p))
export const hashNorm = (v) => sha(stable(v))
export const jsLiteral = (v) =>
  JSON.stringify(v).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')

// ---- CSV ----
export const CSV_COLS = [
  'caseId','tapdId','tapdUrl','name','domain','period','priority',
  'localSpec','localTitle','score','confirmed','confirmedBy','confirmedAt','mode','note'
]
const q = (v) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s
}
export const toCsv = (rows) => [CSV_COLS.join(','), ...rows.map((r) => CSV_COLS.map((c) => q(r[c])).join(','))].join('\n') + '\n'
export function fromCsv(text) {
  const rows = []
  let row = [], field = '', inQ = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1 }
      else if (ch === '"') inQ = false
      else field += ch
    } else if (ch === '"') inQ = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (ch !== '\r') field += ch
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  const head = rows.shift() || []
  return rows.filter((r) => r.some((x) => x !== '')).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])))
}

// ---- 候选相似度 ----
export const norm = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/[\s\p{P}\p{S}0-9【】（）()]/gu, '')
export function grams(s) {
  const t = norm(s), out = new Set()
  for (let i = 0; i < t.length - 1; i += 1) out.add(t.slice(i, i + 2))
  return out
}
export function sim(a, b) {
  const A = grams(a), B = grams(b)
  if (!A.size || !B.size) return 0
  let hit = 0
  for (const g of A) if (B.has(g)) hit += 1
  return hit / (A.size + B.size - hit)
}
export const HUMAN_GATE = /支付|扫码|二维码|企微|回调|短信|验证码|真机|APP|H5|海报下载|下载海报|UAT|迁移明细|在职转接|人工/
export const THRESHOLD = 0.16

// ---- 推导标记 ----
export function derivationPaths(work) {
  return {
    tapd: wp(work, 'tapd', 'tcases.json'),
    local: wp(work, 'local', 'local-cases.json'),
    mapping: wp(work, '_mapping.csv'),
    marker: wp(work, '_derivation.json')
  }
}
export function computeDerivation(work, extra = {}) {
  const P = derivationPaths(work)
  const d = {
    schema: 1,
    derivedAt: new Date().toISOString(),
    command: extra.command || 'node_modules/.bin/playwright test --list',
    project: extra.project || '.',
    localHash: exists(P.local) ? hashNorm(readJson(P.local).cases) : null,
    tapdHash: exists(P.tapd) ? hashNorm(readJson(P.tapd).cases) : null,
    mappingHash: exists(P.mapping) ? hashFile(P.mapping) : null,
    localCases: exists(P.local) ? readJson(P.local).caseCount : 0,
    localSpecs: exists(P.local) ? readJson(P.local).specCount : 0,
    tapdCases: exists(P.tapd) ? readJson(P.tapd).count : 0,
    status: 'derived',
    confirmedBy: null,
    ...extra
  }
  writeJson(P.marker, d)
  return d
}
