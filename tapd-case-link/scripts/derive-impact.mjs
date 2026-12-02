#!/usr/bin/env node
/**
 * 提交影响推导（纯本地）：按本次提交改动的文件，反推受影响的本地 Playwright 用例。
 *
 * 目的：防止「代码新增/修改了，本地用例没及时更新」。
 *
 * 边界（重要）：
 *  - 不读取 TAPD 快照、_mapping.csv、linkage-data.json、results.json，不做任何远程关联
 *  - 「两边对齐（TAPD ↔ 本地）」是独立动作，必须用户明确说才执行，本脚本绝不触发
 *  - 不跑测试、不启动 Playwright、不改写 spec、不自动 git add、不回写 TAPD
 *
 * 用法：
 *   node derive-impact.mjs --project <项目根> [--work <联动目录>] [--staged] [--files "A:x.vue,M:y.ts"]
 *                          [--rules <impact-rules.json>] [--mode warn|check] [--out <file>] [--strict]
 * 被 pre-commit-gate.mjs 复用：export deriveImpact / formatReport。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseArgs, readJson, readText, writeJson, exists, wp } from './lib.mjs'

const git = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const norm = (f) => String(f).replace(/\\/g, '/').replace(/^\.\//, '')
const base = (f) => norm(f).split('/').pop()
const stamp = () => new Date().toISOString()

const SPEC_RE = /^e2e\/specs\//
const PAGE_RE = /^e2e\/pages\//
const ROUTE_RE = /^src\/router\//
const SOURCE_RE = /^src\//
const SHARED_RE = /^src\/(components|utils|layout|hooks|composables|styles|assets|store|directives|plugins|types)\//
const ARTIFACT_NAMES = new Set([
  '_mapping.csv', '_derivation.json', 'linkage-data.json', 'results.json',
  'seed.json', 'period-rules.json', 'impact-rules.json', 'result.md'
])
const STOP = new Set([
  'spec', 'specs', 'test', 'page', 'pages', 'index', 'admin', 'list',
  'form', 'detail', 'common', 'base', 'all', 'e2e', 'type', 'types'
])
const PATH_NOISE = new Set(['src', 'views', 'api', 'vue', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'router', 'modules', 'components'])
/** 路径语义词：用于判断 spec 名与源码路径是否同一业务对象 */
const pathTokens = (f) => [...new Set(norm(f).toLowerCase().split(/[^a-z0-9]+/)
  .filter((s) => s.length >= 3 && !STOP.has(s) && !PATH_NOISE.has(s)))]

// ---------- 1. 读取暂存文件 ----------
function stagedFiles(project) {
  const r = git(['diff', '--cached', '--name-status', '--find-renames'], project)
  if (r.status !== 0) throw new Error('git diff --cached 失败：' + (r.stderr || '').slice(0, 200))
  const out = []
  for (const line of (r.stdout || '').split('\n')) {
    if (!line.trim()) continue
    const p = line.split('\t')
    const status = (p[0] || 'M')[0]
    const file = p.length > 2 ? p[2] : p[1]
    if (file) out.push({ status, file: norm(file) })
  }
  return out
}

function parseFilesArg(s) {
  return String(s).split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = x.match(/^([AMDR])\s*:\s*(.+)$/)
    return m ? { status: m[1], file: norm(m[2]) } : { status: 'M', file: norm(x) }
  })
}

// ---------- 2. 纯本地索引：源码路径 → page object → spec → 用例 ----------
/** page object 头部注释里的 src/views/...、src/api/... 路径，转成目录前缀 */
function scanPageSources(project) {
  const dir = path.join(project, 'e2e', 'pages')
  const idx = new Map()
  if (!fs.existsSync(dir)) return idx
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
    const txt = readText(path.join(dir, f))
    const paths = [...new Set((txt.match(/src\/(?:views|api)\/[A-Za-z0-9_./-]+/g) || []))]
      .map((v) => v.replace(/\.(vue|ts)$/, '').replace(/\/index$/, ''))
      .filter(Boolean)
    if (paths.length) idx.set(f.replace(/\.ts$/, ''), paths)
  }
  return idx
}

/** spec → 引用的 page object + spec 内扫描到的 test() 标题（兜底用） */
function scanSpecMeta(project) {
  const dir = path.join(project, 'e2e', 'specs')
  const idx = new Map()
  if (!fs.existsSync(dir)) return idx
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.spec.ts'))) {
    const txt = readText(path.join(dir, f))
    const pages = [...new Set([...txt.matchAll(/from\s+['"](?:\.\.\/|\.\/|@\/e2e\/)pages\/([A-Za-z0-9_]+)['"]/g)].map((m) => m[1]))]
    const titles = [...txt.matchAll(/\b(?:test|it)\s*\(\s*(['"`])(.+?)\1/g)].map((m) => m[2])
    idx.set(`e2e/specs/${f}`, { pages, titles })
  }
  return idx
}

/** 精确用例清单来自 playwright --list 的推导产物；没有就退回 spec 扫描 */
function loadLocalCases(work) {
  const idx = new Map()
  const p = wp(work, 'local', 'local-cases.json')
  if (!exists(p)) return idx
  for (const c of readJson(p).cases || []) {
    const k = base(c.file)
    if (!idx.has(k)) idx.set(k, [])
    idx.get(k).push(c.title)
  }
  return idx
}

function specTokens(file, extra = []) {
  const b = base(file).replace(/\.spec\.ts$/, '').toLowerCase()
  return [...new Set([
    ...b.split(/[-_]/).filter((s) => s.length >= 4 && !STOP.has(s)),
    ...extra.map((s) => String(s).toLowerCase())
  ])]
}

function buildLocalIndex(project, work, rulesPath) {
  const pageSources = scanPageSources(project)
  const specMeta = scanSpecMeta(project)
  const derived = loadLocalCases(work)
  let rules = {}
  const rp = rulesPath || wp(work, 'impact-rules.json')
  if (exists(rp)) rules = readJson(rp).specs || {}

  const specs = []
  for (const [file, meta] of specMeta) {
    const prefixes = new Set()
    const sourcePages = []
    for (const pg of meta.pages) {
      const paths = pageSources.get(pg) || []
      if (paths.length) sourcePages.push(pg)
      for (const v of paths) {
        prefixes.add(v)
        // views 与 api 常同名目录：src/views/order/delivery ↔ src/api/order/delivery
        const m = v.match(/^src\/views\/([^/]+)\/(.+)$/)
        if (m) prefixes.add(`src/api/${m[1]}/${m[2]}`)
      }
    }
    const ov = rules[file] || rules[base(file)] || {}
    for (const v of ov.paths || []) prefixes.add(norm(v))
    const hasDerived = derived.has(base(file))
    specs.push({
      file,
      pages: meta.pages,
      sourcePages,
      prefixes: [...prefixes],
      tokens: specTokens(file, ov.tokens),
      cases: hasDerived ? derived.get(base(file)) : meta.titles,
      caseSource: hasDerived ? 'local-cases.json' : (meta.titles.length ? 'spec-scan' : 'none')
    })
  }
  // 多个 spec 共享的路径词不参与兜底匹配，避免 order / delivery 之类造成全表误报
  const owners = new Map()
  for (const s of specs) for (const t of s.tokens) {
    if (!owners.has(t)) owners.set(t, [])
    owners.get(t).push(s.file)
  }
  const shared = [...owners.entries()].filter(([, v]) => v.length > 1).map(([k]) => k)
  for (const s of specs) s.tokens = s.tokens.filter((t) => !shared.includes(t))
  specs.sharedTokens = shared
  return specs
}

// ---------- 3. 文件分类与 spec 匹配 ----------
function classify(file, workRel) {
  const b = base(file)
  if (!workRel && ARTIFACT_NAMES.has(b)) return 'artifact'
  if (workRel && (file === workRel || file.startsWith(workRel + '/'))) return 'artifact'
  if (SPEC_RE.test(file)) return 'spec'
  if (PAGE_RE.test(file)) return 'page'
  if (ROUTE_RE.test(file)) return 'route'
  if (SOURCE_RE.test(file)) return SHARED_RE.test(file) ? 'shared' : 'source'
  return 'ignored'
}

/** 返回 [{spec, matchType}]。matchType 优先级：exact > token > route > shared */
function matchSpecs(file, kind, specs) {
  const low = file.toLowerCase()
  const segs = low.split(/[^a-z0-9]+/).filter(Boolean)
  const tokenHit = (s) => s.tokens.some((t) => segs.includes(t))
  const hits = []

  if (kind === 'spec') {
    const exact = specs.filter((s) => s.file === file)
    if (exact.length) return exact.map((s) => ({ spec: s, matchType: 'exact' }))
    for (const s of specs) if (tokenHit(s)) hits.push({ spec: s, matchType: 'token' })
    return hits
  }
  if (kind === 'page') {
    const b = base(file).replace(/\.ts$/, '')
    const exact = specs.filter((s) => s.pages.includes(b))
    if (exact.length) return exact.map((s) => ({ spec: s, matchType: 'exact' }))
    for (const s of specs) if (tokenHit(s)) hits.push({ spec: s, matchType: 'token' })
    return hits
  }
  if (kind === 'route' || kind === 'shared') {
    return specs.map((s) => ({ spec: s, matchType: kind }))
  }
  if (kind === 'source') {
    const exact = specs.filter((s) => s.prefixes.some((v) => file === v || file.startsWith(v + '/') || file.startsWith(v + '.')))
    if (exact.length) {
      // page object 头部注释常把别的业务页面写成样例路径，导致无关 spec 也 exact 命中。
      // 只有 spec 名与源码路径共享语义词（如 order-delivery.spec.ts ↔ src/views/order/delivery/）才算主归属，硬命中。
      const fp = pathTokens(file)
      const owners = exact.filter((s) => pathTokens(s.file).some((t) => fp.includes(t)))
      const soft = exact.filter((s) => !owners.includes(s))
      for (const s of soft) hits.push({ spec: s, matchType: 'broad' })
      if (owners.length) return [...owners.map((s) => ({ spec: s, matchType: 'exact' })), ...hits]
      return hits
    }
    for (const s of specs) if (tokenHit(s)) hits.push({ spec: s, matchType: 'token' })
    return hits
  }
  return []
}

// ---------- 4. 主推导 ----------
export function deriveImpact(work, opts = {}) {
  const project = path.resolve(opts.project || '.')
  const workAbs = path.resolve(work)
  let files
  if (opts.files && opts.files.length) files = opts.files
  else if (opts.stagedFiles && opts.stagedFiles.length) files = opts.stagedFiles
  else files = stagedFiles(project)

  const relRaw = norm(path.relative(project, workAbs))
  const workRel = relRaw === '.' || relRaw.startsWith('..') ? '' : relRaw
  const specs = buildLocalIndex(project, workAbs, opts.rules || null)
  const mode = opts.mode === 'check' ? 'check' : 'warn'

  const report = {
    generatedAt: stamp(),
    scope: 'local-only',
    note: '仅推导本地 Playwright 用例；未读取 TAPD，未做两边对齐',
    project, work: workAbs, mode,
    staged: [],
    counts: { staged: 0, source: 0, spec: 0, page: 0, artifact: 0, route: 0, shared: 0, ignored: 0 },
    indexMeta: {
      specs: specs.length,
      pageObjects: new Set(specs.flatMap((s) => s.pages)).size,
      codePrefixes: specs.reduce((n, s) => n + s.prefixes.length, 0),
      exclusiveTokens: specs.reduce((n, s) => n + s.tokens.length, 0),
      sharedTokens: specs.sharedTokens || [],
      caseSource: [...new Set(specs.map((s) => s.caseSource))]
    },
    affected: [],
    unmapped: [],
    updates: { specFiles: [], pageFiles: [], artifacts: [] },
    verdict: { status: 'pass', reasons: [], suggestions: [] }
  }

  const specUpdated = new Set()
  const pageUpdated = new Set()
  const bySpec = new Map()

  for (const f of files) {
    const kind = classify(f.file, workRel)
    report.counts.staged += 1
    report.counts[kind] = (report.counts[kind] || 0) + 1
    report.staged.push({ status: f.status, file: f.file, kind })

    if (kind === 'artifact') { report.updates.artifacts.push(f.file); continue }
    if (kind === 'spec') { report.updates.specFiles.push(f.file); specUpdated.add(base(f.file)); }
    if (kind === 'page') { report.updates.pageFiles.push(f.file); pageUpdated.add(base(f.file).replace(/\.ts$/, '')); }
    if (kind === 'ignored') continue

    const hits = matchSpecs(f.file, kind, specs)
    if (!hits.length && kind === 'source') report.unmapped.push({ status: f.status, file: f.file })
    for (const h of hits) {
      const key = h.spec.file
      if (!bySpec.has(key)) bySpec.set(key, { spec: h.spec, files: [], added: [], matchTypes: new Set() })
      const a = bySpec.get(key)
      a.files.push(f.file)
      a.matchTypes.add(h.matchType)
      if (f.status === 'A') a.added.push(f.file)
    }
  }

  const RANK = { exact: 4, token: 3, broad: 2, route: 2, shared: 1 }
  for (const [key, a] of [...bySpec.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
    const updated = specUpdated.has(base(key)) || a.spec.pages.some((p) => pageUpdated.has(p))
    // 框架契约类 spec 引用多个 page object，或只是样例路径命中，降为「仅供人工参考」
    const broad = a.spec.pages.length >= 5
    report.affected.push({
      spec: key,
      matchType: [...a.matchTypes].sort((x, y) => RANK[y] - RANK[x])[0],
      matchTypes: [...a.matchTypes],
      broad,
      updated,
      files: [...new Set(a.files)],
      added: a.added,
      pages: a.spec.pages,
      codePrefixes: a.spec.prefixes,
      caseCount: a.spec.cases.length,
      caseSource: a.spec.caseSource,
      caseTitles: a.spec.cases.slice(0, 6)
    })
  }

  // ---- 判定：代码改了，本地用例有没有跟上 ----
  const v = report.verdict
  // exact 是源码路径/page object 精确命中，绝不能被 broad 降级；只有兜底 token 命中才降为参考
  const isSoft = (a) => ['broad', 'route', 'shared'].includes(a.matchType) || (a.broad && a.matchType === 'token')
  const stale = report.affected.filter((a) => !a.updated && !isSoft(a))
  const soft = report.affected.filter((a) => !a.updated && isSoft(a))
  const totalCases = stale.reduce((n, a) => n + a.caseCount, 0)

  if (stale.length) {
    v.status = mode === 'check' ? 'block' : 'warn'
    v.reasons.push(`本次改动命中 ${stale.length} 个本地 spec / ${totalCases} 条 Playwright 用例，但这些 spec 未随本次提交更新`)
    for (const a of stale.slice(0, 6)) v.reasons.push(`  ${a.spec}（${a.caseCount} 条用例，${a.matchType}）`)
    if (stale.length > 6) v.reasons.push(`  … 另有 ${stale.length - 6} 个 spec`)
    v.suggestions.push('更新对应 e2e/specs/*.spec.ts，或在确认无需变更时用 E2E_HOOK_SKIP=1 显式跳过')
    v.suggestions.push('要强门禁：E2E_HOOK_MODE=check git commit -m "..."')
    v.suggestions.push('两边对齐（TAPD ↔ 本地）不在 hook 内，需明确说「两边对齐 / 用例联动」才会执行')
  }
  if (soft.length) {
    v.reasons.push(`另有 ${soft.length} 个兜底词命中 / 宽匹配 / 路由 / 公共目录相关 spec 仅供人工参考，不计入门禁`)
  }
  if (report.unmapped.length) {
    const added = report.unmapped.filter((u) => u.status === 'A')
    const msg = `${report.unmapped.length} 个源码文件未命中任何本地 spec${added.length ? `（其中新增 ${added.length} 个）` : ''}；新代码无用例覆盖，建议补 spec 或在 impact-rules.json 里补路径规则`
    if (v.status === 'pass') v.status = 'warn'
    v.reasons.push(msg)
  }
  if (v.status === 'pass') {
    v.reasons.push(report.affected.length
      ? `受影响的 ${report.affected.length} 个 spec 均已随本次提交更新`
      : '改动未命中任何本地 spec 的源码路径')
  }
  return report
}

// ---------- 5. 人类可读输出 ----------
export function formatReport(r) {
  const L = []
  const c = r.counts
  const im = r.indexMeta
  L.push(`[case-link] 暂存 ${c.staged} 个文件：源码 ${c.source} / spec ${c.spec} / page object ${c.page} / 联动产物 ${c.artifact} / 路由 ${c.route} / 公共 ${c.shared} / 忽略 ${c.ignored}`)
  const sw = im.sharedTokens
  L.push(`[case-link] 本地索引：${im.specs} spec / ${im.pageObjects} page object / ${im.codePrefixes} 条源码前缀 / ${im.exclusiveTokens} 个独占词；${sw.length} 个共享词已排除${sw.length ? '（如 ' + sw.slice(0, 6).join(', ') + '）' : ''}，用例来源 ${im.caseSource.join('+')}`)
  L.push('[case-link] 范围：仅本地 Playwright 用例推导，未读取 TAPD、未做两边对齐')
  if (r.affected.length) {
    L.push('')
    L.push('受影响的本地用例：')
    for (const a of r.affected) {
      const soft = a.matchType === 'broad' || a.matchType === 'route' || a.matchType === 'shared' || (a.broad && a.matchType === 'token')
      L.push(`  · ${a.spec}  [${a.matchType}${soft ? '·参考' : ''}]  改动 ${a.files.length} 文件（新增 ${a.added.length}）  ${a.caseCount} 条用例  状态：${a.updated ? '已随提交更新' : '未更新'}`)
      L.push(`      用例示例：${a.caseTitles.slice(0, 3).join(' / ') || '（未取到标题）'}${a.caseCount > 3 ? ' …' : ''}`)
      L.push(`      命中源码：${a.files.slice(0, 5).join(', ')}${a.files.length > 5 ? ' …' : ''}`)
      if (a.pages.length) L.push(`      关联 page object：${a.pages.slice(0, 5).join(', ')}`)
    }
  }
  if (r.unmapped.length) {
    L.push('')
    L.push('未命中任何本地 spec 的源码：')
    for (const u of r.unmapped.slice(0, 8)) L.push(`  · [${u.status}] ${u.file}`)
    if (r.unmapped.length > 8) L.push(`  … 共 ${r.unmapped.length} 个`)
  }
  L.push('')
  L.push(`判定：${r.verdict.status.toUpperCase()}（模式 ${r.mode}）`)
  for (const x of r.verdict.reasons) L.push('  - ' + x)
  if (r.verdict.suggestions.length) {
    L.push('建议：')
    r.verdict.suggestions.forEach((x, i) => L.push(`  ${i + 1}. ${x}`))
  }
  return L.join('\n')
}

// ---------- 6. CLI ----------
function main() {
  const o = parseArgs()
  const project = path.resolve(o.project || '.')
  const work = o.work ? path.resolve(o.work) : path.join(project, 'docs', 'case-linkage')
  const files = typeof o.files === 'string' ? parseFilesArg(o.files) : null
  const r = deriveImpact(work, {
    project, files,
    mode: o.mode === 'check' ? 'check' : 'warn',
    rules: typeof o.rules === 'string' ? o.rules : null
  })
  console.log(formatReport(r))
  if (typeof o.out === 'string') {
    writeJson(path.resolve(o.out), r)
    console.log('\n影响报告已写入 ' + path.resolve(o.out))
  }
  if (o.strict && r.verdict.status === 'block') process.exit(1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (e) { console.error('[case-link] ' + (e.stack || e)); process.exit(1) }
}
