#!/usr/bin/env node
/**
 * 步骤 6（可选）：实时报告站点 —— 把 report/ 变成可访问的网站，并把执行过程实时推给浏览器。
 * 用法：node serve-report.mjs --work <work> [--port 4173] [--host 127.0.0.1] [--open]
 *
 * 端点：
 *   GET /            → report/index.html（总入口）
 *   GET /periods/*   → report/periods/*.html（期数详情）
 *   GET /api/data    → 当前 linkage-data.json + results.json 合并后的数据
 *   GET /api/stream  → SSE，results.json / linkage-data.json 变化即推送
 *
 * 只监听回环地址；不写任何产物、不含凭据；静态页面仍可 file:// 直接打开（降级为静态）。
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { parseArgs, need, readJson, readText, exists, wp } from './lib.mjs'
import { buildPending } from './pending-confirms.mjs'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.zip': 'application/zip',
  '.webm': 'video/webm'
}

const clients = new Set()
let lastPayload = ''
let pushTimer = null

// 把 results.json 合并进 linkage-data.json 的内存副本：执行中/刚跑完的用例无需重跑
// build-mapping.mjs 就能实时出现在看板上。
function mergeResults(data, results) {
  if (!data || !Array.isArray(data.cases)) return data
  const byId = new Map((results?.records || []).map((r) => [r.caseId, r]))
  const cases = data.cases.map((c) => {
    const r = byId.get(c.caseId)
    if (!r) return c
    return { ...c, execution: { ...r, caseId: c.caseId } }
  })
  const stats = { ...(data.stats || {}) }
  const sub = cases
  stats.executed = sub.filter((c) => c.execution).length
  stats.passed = sub.filter((c) => c.execution?.status === 'pass').length
  stats.blocked = sub.filter((c) => c.execution?.status === 'blocked').length
  stats.running = sub.filter((c) => c.execution?.status === 'running').length
  stats.failed = sub.filter((c) => c.execution?.status === 'no_pass').length
  return { ...data, stats, cases }
}

function loadPayload(work) {
  const dataPath = wp(work, 'linkage-data.json')
  if (!exists(dataPath)) return { error: '缺少 linkage-data.json，请先执行步骤 1→3' }
  let data
  try { data = readJson(dataPath) } catch (e) { return { error: 'linkage-data.json 解析失败：' + e.message } }
  const resPath = wp(work, 'results.json')
  const results = exists(resPath) ? readJson(resPath) : { records: [] }
  const merged = mergeResults(data, results)
  const records = results.records || []
  merged.live = {
    resultsAt: results.generatedAt || null,
    recordCount: records.length,
    servedAt: new Date().toISOString()
  }
  // 本地执行流水：含未被映射到 TAPD caseId 的用例，执行过程看板靠它出数
  merged.localRuns = records.map((r) => ({
    testId: r.testId || null,
    caseId: r.caseId || null,
    status: r.status || 'not_run',
    specFile: r.specFile || null,
    testTitle: r.testTitle || '',
    startedAt: r.startedAt || null,
    endedAt: r.endedAt || null,
    durationMs: r.durationMs ?? null,
    evidence: r.evidence || ''
  }))
  merged.localStats = {
    total: (data.localCases || []).length,
    executed: records.length,
    passed: records.filter((r) => r.status === 'pass').length,
    failed: records.filter((r) => r.status === 'no_pass').length,
    running: records.filter((r) => r.status === 'running').length,
    notRun: records.filter((r) => r.status === 'not_run').length,
    unmapped: (results.unmapped || []).length
  }
  const snapPath = wp(work, 'snapshots/index.json')
  if (exists(snapPath)) merged.snapshots = readJson(snapPath)
  merged.pending = buildPending(work, data, results)
  return merged
}

function broadcast(work) {
  const payload = loadPayload(work)
  lastPayload = JSON.stringify(payload)
  const msg = 'event: update\ndata: ' + lastPayload + '\n\n'
  for (const res of clients) {
    try { res.write(msg) } catch { clients.delete(res) }
  }
}

function schedulePush(work) {
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = setTimeout(() => { pushTimer = null; broadcast(work) }, 250)
}

function watch(work) {
  for (const rel of ['results.json', 'linkage-data.json']) {
    const p = wp(work, rel)
    if (!exists(p)) continue
    // watchFile 轮询：跨编辑器/跨文件系统更稳，不依赖 fs.watch 的事件语义
    fs.watchFile(p, { interval: 700 }, () => schedulePush(work))
  }
}

function serveStatic(root, urlPath, res) {
  let rel = decodeURIComponent(urlPath.split('?')[0])
  if (rel === '/' || rel === '') rel = '/index.html'
  const file = path.join(root, rel)
  // 目录穿越防护
  if (!path.resolve(file).startsWith(path.resolve(root))) {
    res.writeHead(403).end('forbidden')
    return
  }
  if (!exists(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 ' + rel)
    return
  }
  const body = fs.readFileSync(file)
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'
  try { spawn(cmd, [url], { stdio: 'ignore', detached: true }).unref() } catch { /* 打开失败不影响服务 */ }
}

function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const port = Number(o.port || 4173)
  const host = String(o.host || '127.0.0.1')
  const reportDir = wp(work, 'report')

  if (!exists(reportDir)) throw new Error('缺少 report/ 目录，请先执行 build-dashboard.mjs')

  const server = http.createServer((req, res) => {
    const url = req.url || '/'
    if (url.startsWith('/api/stream')) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      })
      res.write('retry: 2000\n\n')
      res.write('event: update\ndata: ' + (lastPayload || JSON.stringify(loadPayload(work))) + '\n\n')
      clients.add(res)
      req.on('close', () => clients.delete(res))
      return
    }
    if (url.startsWith('/api/data')) {
      const payload = loadPayload(work)
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(payload))
      return
    }
    if (url.startsWith('/api/confirm') && req.method === 'POST') {
      let body = ''
      req.on('data', (c) => { body += c })
      req.on('end', () => {
        try {
          const j = JSON.parse(body || '{}')
          const caseId = String(j.caseId || '')
          const val = String(j.confirmed || '')
          if (!caseId || !['yes', 'no'].includes(val)) throw new Error('参数错误：caseId / confirmed')
          const by = String(j.by || '人工确认')
          const confPath = wp(work, 'confirmations.json')
          const conf = exists(confPath) ? readJson(confPath) : { _by: by, _at: new Date().toISOString().slice(0, 10) }
          conf[caseId] = {
            confirmed: val,
            localSpec: j.localSpec || undefined,
            localTitle: j.localTitle || undefined,
            note: j.note || '',
            confirmedBy: by,
            confirmedAt: new Date().toISOString().slice(0, 10)
          }
          const tmp = confPath + '.tmp-' + process.pid
          fs.writeFileSync(tmp, JSON.stringify(conf, null, 2) + '\n', 'utf8')
          fs.renameSync(tmp, confPath)
          const dPath = wp(work, '.confirm-decisions-' + process.pid + '.json')
          fs.writeFileSync(dPath, JSON.stringify({ _by: by, _at: conf._at, [caseId]: conf[caseId] }, null, 2))
          const runner = path.join(path.dirname(new URL(import.meta.url).pathname), 'confirm-mapping.mjs')
          const r = spawnSync(process.execPath, [runner, '--work', work, '--decisions', dPath, '--by', by], { cwd: process.cwd(), stdio: 'ignore' })
          fs.unlinkSync(dPath)
          if (r.status !== 0) throw new Error('映射表写回失败')
          broadcast(work)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, caseId }))
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: e.message }))
        }
      })
      return
    }
    if (url.startsWith('/api/health')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, clients: clients.size, work }))
      return
    }
    if (url.startsWith('/snapshots/')) {
      serveStatic(wp(work, 'snapshots'), url.replace(/^\/snapshots/, ''), res)
      return
    }
    serveStatic(reportDir, url, res)
  })

  // 心跳：保证代理/浏览器不断线，也让页面能显示「连接中」
  setInterval(() => { for (const res of clients) { try { res.write(': ping\n\n') } catch { clients.delete(res) } } }, 15000).unref()

  watch(work)
  broadcast(work)

  server.listen(port, host, () => {
    const url = `http://${host}:${port}/`
    console.log('实时报告站点已启动：' + url)
    console.log('  总入口：' + url)
    console.log('  数据接口：' + url + 'api/data')
    console.log('  事件流：' + url + 'api/stream')
    console.log('  工作目录：' + path.resolve(work))
    console.log('按 Ctrl+C 停止。')
    if (o.open) openBrowser(url)
  })

  const shutdown = () => {
    for (const res of clients) { try { res.end() } catch { /* ignore */ } }
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 500).unref()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
