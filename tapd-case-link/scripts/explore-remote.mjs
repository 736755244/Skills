#!/usr/bin/env node
/**
 * 远程（业务侧）用例探索：把 TAPD 自然语言 steps / expectation / precondition
 * 结构化为「可推导输入」，与本地代码推导（playwright-derive.mjs）彻底分开。
 *
 * 用法：node e2e/case-linkage/scripts/explore-remote.mjs
 *   TAPD_LINK_WORK=docs/case-linkage 可覆盖工作目录。
 * 只写 docs/case-linkage/remote/，不改 linkage-data.json / results.json / _mapping.csv。
 */
import fs from 'node:fs'
import path from 'node:path'

const WORK = process.env.TAPD_LINK_WORK || path.join(process.cwd(), 'docs', 'case-linkage')
const OUT = path.join(WORK, 'remote')
const SRC = path.join(WORK, 'linkage-data.json')

// 有序：先匹配语义更具体的动作，再匹配泛化动作
const ACTIONS = [
  ['wait', /等待|防抖/],
  ['export', /导出|下载/],
  ['import', /导入|上传/],
  ['page', /翻页|下一页|上一页|分页/],
  ['reset', /重置|清空|还原/],
  ['check', /勾选|取消勾选|选中|取消选中/],
  ['search', /搜索|查询|检索|筛选/],
  ['input', /输入|填写|录入|键入/],
  ['click', /点击|单击|点选|选择|打开|进入|跳转|访问/],
  ['create', /新增|新建|创建|添加/],
  ['edit', /编辑|修改|变更/],
  ['delete', /删除|移除|停用/],
  ['confirm', /确认|提交|保存|确定/],
  ['switch', /切换|关闭|开启/],
  ['observe', /查看|观察|核对|检查|验证|断言|展示/],
  // 事件/回调/外部系统类：不是页面 UI 操作，Playwright 点击无法覆盖，需接口注入或人工
  ['event', /触发|发送|回调|进群|退群|扫码|事件|同步|执行|完成|刷新|返回|配置|使.+命中/]
]
// 只有这些动作能落到页面定位器；observe / event 都不算「可推导 UI 操作」
const UI_ACTIONS = new Set(['click', 'input', 'search', 'check', 'reset', 'page', 'export', 'import', 'create', 'edit', 'delete', 'confirm', 'switch'])
// 有 UI 锚点 = 步骤里点名了控件/页面，才有机会映射到定位器；否则只能靠人工录制
const UI_ANCHOR = /搜索框|输入框|文本框|按钮|下拉|筛选|列表|弹窗|对话框|表格|勾选框|复选框|单选|菜单|页面|面板|分页|标签|Tab|抽屉|导出|上传|下载/i

const splitLines = (s) => String(s || '')
  .split(/<br\s*\/?>/i)
  .map((x) => x.replace(/^\s*\d+\s*[.、)]\s*/, '').trim())
  .filter(Boolean)

function tagStep(text) {
  const hit = ACTIONS.find(([, re]) => re.test(text))
  return { text, tag: hit ? hit[0] : 'other', uiAnchor: UI_ANCHOR.test(text) }
}

function main() {
  if (!fs.existsSync(SRC)) throw new Error('缺少 ' + SRC)
  const data = JSON.parse(fs.readFileSync(SRC, 'utf8'))
  const cases = (data.cases || []).map((c) => {
    const steps = splitLines(c.steps)
    const expectations = splitLines(c.expectation)
    const preconditions = splitLines(c.precondition)
    const detail = steps.map(tagStep)
    const actions = detail.map((d) => d.tag)
    const active = actions.filter((a) => UI_ACTIONS.has(a))
    const anchor = detail.some((d) => d.uiAnchor)
    let derivability = 'manual'
    if (steps.length) {
      if (!active.length) derivability = 'assert-only'
      else derivability = anchor ? 'derivable-candidate' : 'partial'
    }
    return {
      caseId: c.caseId,
      domain: c.domain,
      period: c.period,
      name: c.name,
      menu: (c.seed || {}).menu || null,
      routes: (c.seed || {}).routes || [],
      steps,
      expectations,
      preconditions,
      actions,
      actionDetail: detail,
      uiAnchor: anchor,
      derivability
    }
  })

  const actionCounts = {}
  const derivabilityCounts = {}
  const stepHistogram = {}
  for (const c of cases) {
    derivabilityCounts[c.derivability] = (derivabilityCounts[c.derivability] || 0) + 1
    stepHistogram[c.steps.length] = (stepHistogram[c.steps.length] || 0) + 1
    for (const a of c.actions) actionCounts[a] = (actionCounts[a] || 0) + 1
  }
  const taxonomy = {
    generatedAt: new Date().toISOString(),
    source: 'TAPD REST tcases → linkage-data.json',
    totalCases: cases.length,
    withSteps: cases.filter((c) => c.steps.length).length,
    withoutSteps: cases.filter((c) => !c.steps.length).length,
    derivabilityCounts,
    actionCounts,
    stepHistogram,
    sampleDerivable: cases.filter((c) => c.derivability === 'derivable-candidate').slice(0, 5).map((c) => ({ caseId: c.caseId, steps: c.steps, actions: c.actions })),
    sampleManual: cases.filter((c) => c.derivability === 'manual').slice(0, 5).map((c) => ({ caseId: c.caseId, name: c.name }))
  }

  fs.mkdirSync(OUT, { recursive: true })
  const write = (name, obj) => {
    const p = path.join(OUT, name)
    fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8')
    console.log('✓ ' + path.relative(process.cwd(), p))
  }
  write('business-cases.json', {
    generatedAt: taxonomy.generatedAt,
    source: taxonomy.source,
    note: '远程业务用例的结构化视图；不含任何本地 spec 匹配结果，与 local/ 分开',
    total: cases.length,
    cases
  })
  write('action-taxonomy.json', taxonomy)
  console.log(JSON.stringify({ total: cases.length, withSteps: taxonomy.withSteps, derivabilityCounts, actionCounts }, null, 2))
}

try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
