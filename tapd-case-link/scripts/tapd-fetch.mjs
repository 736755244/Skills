#!/usr/bin/env node
/**
 * 步骤 1：拉 TAPD 用例、目录、测试计划。
 * 用法：
 *   TAPD_TOKEN=... node tapd-fetch.mjs --work <work> --workspace <id> [--api <url>] [--offline <dir>]
 * --offline 从已有快照目录规整（用于复跑/演示），不触网。
 * Token 只从环境变量读取，绝不写入产物。
 */
import { parseArgs, need, readJson, readText, writeJson, exists, wp } from './lib.mjs'

const API_DEFAULT = 'https://api.tapd.cn'
const FIELDS = 'id,name,steps,expectation,precondition,category_id,created,priority,status,type,is_automated'
const pick = (rows, key) => (rows || []).map((x) => x[key] || x).filter(Boolean)

async function getJSON(url, token) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token } })
  if (!r.ok) throw new Error(`TAPD ${r.status} ${url}`)
  const j = await r.json()
  if (j.status !== 1) throw new Error(`TAPD 返回异常 ${JSON.stringify(j).slice(0, 200)}`)
  return j
}

async function online(workspace, token, api) {
  const catJ = await getJSON(`${api}/tcase_categories?workspace_id=${workspace}&limit=200`, token)
  const planJ = await getJSON(`${api}/test_plans?workspace_id=${workspace}&limit=200`, token)
  const cases = []
  for (let page = 1; page <= 20; page += 1) {
    const j = await getJSON(`${api}/tcases?workspace_id=${workspace}&limit=200&page=${page}&fields=${FIELDS}`, token)
    const rows = pick(j.data, 'Tcase')
    for (const c of rows) cases.push(c)
    if (rows.length < 200) break
  }
  return {
    categories: pick(catJ.data, 'TcaseCategory'),
    plans: pick(planJ.data, 'TestPlan'),
    cases
  }
}

function offline(dir) {
  const t = readJson(wp(dir, 'tapd-tcases.json'))
  const cats = exists(wp(dir, 'tapd-categories.json')) ? pick(readJson(wp(dir, 'tapd-categories.json')).data, 'TcaseCategory') : []
  const plans = exists(wp(dir, 'tapd-test-plans.json')) ? pick(readJson(wp(dir, 'tapd-test-plans.json')).data, 'TestPlan') : []
  return { categories: cats, plans, cases: t.cases || [], presetCategories: t.categories || {} }
}

async function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const workspace = o.workspace || '57359969'
  const api = o.api || API_DEFAULT
  const tokenEnv = o['token-env'] || 'TAPD_TOKEN'
  await run(work, workspace, api, tokenEnv, o.offline || null)
}

async function run(work, workspace, api, tokenEnv, offlineDir) {
  let raw
  if (offlineDir) {
    raw = offline(offlineDir)
  } else {
    const token = process.env[tokenEnv]
    if (!token) throw new Error(`环境变量 ${tokenEnv} 未设置；Token 不写入命令行历史以外的任何产物`)
    raw = await online(workspace, token, api)
  }

  const catMap = { ...(raw.presetCategories || {}) }
  for (const c of raw.categories) catMap[c.id] = c.name

  // 去重 + 规整字段，保持 TAPD 原文
  const seen = new Set()
  const cases = []
  for (const c of raw.cases) {
    if (!c || !c.id || seen.has(c.id)) continue
    seen.add(c.id)
    cases.push({
      id: String(c.id),
      name: c.name || '',
      steps: c.steps || '',
      expectation: c.expectation || '',
      precondition: c.precondition || '',
      category_id: String(c.category_id || ''),
      created: c.created || '',
      priority: c.priority || '',
      status: c.status || '',
      type: c.type || '',
      is_automated: c.is_automated || ''
    })
  }
  cases.sort((a, b) => a.id.localeCompare(b.id))

  const snapshot = {
    generatedAt: new Date().toISOString(),
    workspaceId: String(workspace),
    source: offlineDir ? `offline snapshot ${offlineDir}` : `TAPD REST ${api}`,
    count: cases.length,
    categories: catMap,
    cases
  }
  const plans = raw.plans.map((p) => ({
    id: String(p.id), name: p.name || '', status: p.status || '', created: p.created || ''
  })).sort((a, b) => a.created.localeCompare(b.created))

  writeJson(wp(work, 'tapd', 'tcases.json'), snapshot)
  writeJson(wp(work, 'tapd', 'categories.json'), { generatedAt: snapshot.generatedAt, count: Object.keys(catMap).length, categories: catMap, tree: raw.categories })
  writeJson(wp(work, 'tapd', 'plans.json'), { generatedAt: snapshot.generatedAt, count: plans.length, plans })

  const domains = {}
  for (const c of cases) {
    const k = catMap[c.category_id] || '未分类'
    domains[k] = (domains[k] || 0) + 1
  }
  const byCreated = {}
  for (const c of cases) {
    const k = (c.created || '').slice(0, 10) || '未知'
    byCreated[k] = (byCreated[k] || 0) + 1
  }
  console.log(JSON.stringify({
    workspaceId: workspace, source: snapshot.source, cases: cases.length,
    categories: Object.keys(catMap).length, plans: plans.length,
    domains, createdBatches: byCreated,
    outputs: ['tapd/tcases.json', 'tapd/categories.json', 'tapd/plans.json']
  }, null, 2))
}

main().catch((e) => { console.error('✗ ' + (e.stack || e)); process.exit(1) })
