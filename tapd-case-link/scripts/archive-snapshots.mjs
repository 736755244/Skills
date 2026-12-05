#!/usr/bin/env node
/**
 * 执行收尾：把 Playwright 的失败快照归档到 <work>/snapshots/<testId>/，
 * 写旁路 index.json。results.json 只读不改，字段含义保持原样。
 *
 * 用法：node archive-snapshots.mjs --work docs/case-linkage
 */
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs, need, readJson, wp } from './lib.mjs'

const KINDS = [
  ['screenshot', 'png'],
  ['trace', 'zip'],
  ['video', 'webm']
]

function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const resultsPath = wp(work, 'results.json')
  if (!fs.existsSync(resultsPath)) { console.log('无 results.json，跳过快照归档'); return }
  const results = readJson(resultsPath)
  const records = results.records || []
  const outDir = wp(work, 'snapshots')
  fs.mkdirSync(outDir, { recursive: true })
  const items = []

  for (const r of records) {
    const srcs = {}
    for (const [kind, ext] of KINDS) {
      let src = r[kind]
      // reporter 只记 screenshot / trace；video 从截图同目录按 Playwright 默认名补齐
      if (!src && kind === 'video' && r.screenshot) {
        const sibling = path.join(path.dirname(path.resolve(process.cwd(), r.screenshot)), 'video.webm')
        if (fs.existsSync(sibling)) src = sibling
      }
      if (!src) continue
      const abs = path.isAbsolute(src) ? src : path.resolve(process.cwd(), src)
      if (!fs.existsSync(abs)) continue
      srcs[kind] = { abs, ext }
    }
    if (!Object.keys(srcs).length) continue

    const destDir = path.join(outDir, String(r.testId || r.caseId || 'unknown').replace(/[^\w-]/g, '_'))
    fs.mkdirSync(destDir, { recursive: true })
    const files = []
    for (const [kind, { abs, ext }] of Object.entries(srcs)) {
      const dest = path.join(destDir, kind + '.' + ext)
      fs.copyFileSync(abs, dest)
      files.push({ kind, path: path.relative(process.cwd(), dest) })
    }
    items.push({
      testId: r.testId || null,
      caseId: r.caseId || null,
      status: r.status || null,
      at: r.endedAt || r.at || null,
      by: r.by || 'playwright',
      archivedAt: new Date().toISOString(),
      files
    })
  }

  const indexPath = path.join(outDir, 'index.json')
  fs.writeFileSync(indexPath, JSON.stringify({
    generatedAt: new Date().toISOString(),
    source: 'results.json → playwright test-results',
    note: '旁路索引；results.json 未改动',
    total: items.length,
    items
  }, null, 2) + '\n', 'utf8')
  console.log('✓ 快照归档 ' + items.length + ' 条 → ' + path.relative(process.cwd(), indexPath))
}

try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
