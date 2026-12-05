# 看板数据契约与拆分策略

## 1. 拆分结论

**按期数拆详情、模块只作页内筛选、总入口保留。**

| 维度 | 单独出文件 | 理由 |
|---|---|---|
| 期数（TAPD 测试计划或用例批次） | 是：`report/periods/<slug>.html` | 与远程迭代一一对应，稳定可归档；详情只装该期用例，文件不会膨胀；历史期不删 |
| 模块（TAPD 功能域） | 否：页内 chip 筛选 + 表格列 | 模块随迭代增减，单独拆会形成「期数 × 模块」链接矩阵；且一个用例只属一个域，筛选足够 |
| 总入口 | 是：`report/index.html` | 全局指标、期数导航卡片、全量用例表、TAPD 计划清单，永远只有一个入口 |

单文件自包含（数据内嵌、无外部依赖），可直接静态托管；**发布为在线链接是独立外部动作**，需用户明确要求。

## 2. `linkage-data.json` 顶层字段

```js
{
  meta: {
    title, generatedAt, workspaceId, env,
    periodLabel,            // "测试计划" | "用例创建批次"
    periodSource,           // "relations" | "period-rules" | "inferred"
    sources: [String],      // 每条数据的来源与采集命令
    derived: { localHash, tapdHash, mappingHash, status, derivedAt }
  },
  stats: {
    tapdCases, localCases, localSpecs, domains, periods,
    confirmed, candidate, weak, manual, gap, orphan,
    humanGate, executed, passed, blocked
  },
  domains: [{
    name, menu, routes: [String], specs: [String], mode,
    total, p0, confirmed, candidate, weak, manual, gap, human, passed
  }],
  periods: [{
    slug, name, created, status, source,
    total, p0, confirmed, passed, blocked, human
  }],
  plans: [{ id, name, status, created, linked, note }],  // TAPD 计划清单；linked=false 时说明精确关联未取得
  cases: [Case],
  localCases: [{ file, title }],
  view: { kind: "all" | "period", slug: null | String, caseIds: [String] }
}
```

### 实时服务附加字段（`serve-report.mjs` 推送时才有）

静态 HTML 里没有这两个字段；实时服务在内存里合并后随 SSE 推送。当前看板只渲染 TAPD 侧，
这两个字段**暂未消费**，留给后续可能的本地视图：

```js
{
  localRuns: [{
    testId, caseId,            // caseId 为 null = 本地用例未映射到 TAPD
    status,                    // pass / no_pass / blocked / not_run / running
    specFile, testTitle, startedAt, endedAt, durationMs, evidence
  }],
  localStats: { total, executed, passed, failed, running, notRun, unmapped }
}
```

`localStats.total` 取自 `linkage-data.json.localCases.length`（本地用例总数）。
本地执行流水**不计入 TAPD 覆盖**——两者口径不可混。

### Case 字段

| 字段 | 说明 |
|---|---|
| `caseId` / `tapdId` / `tapdUrl` | 双向关联键与 TAPD 链接 |
| `domain` / `period` | 功能域、期数 slug |
| `name` / `priority` / `steps` / `expectation` / `precondition` / `created` | TAPD 原文，不改写 |
| `seed` | `{specs, routes, menu, mode}` 人工确认种子 |
| `candidate` | `null` 或 `{file, title, score, level}`；`level` = `high` / `weak`，**低置信也必须保留** |
| `link` | `confirmed` / `candidate` / `weak` / `manual` / `gap` / `no-target` |
| `humanGate` | Boolean |
| `execution` | `null` 或 `{status, at, by, operator, route, evidence}` |
| `derived` | `{localSpec, localTitle, derivationHash}` |

## 3. 期数来源优先级

1. **`tapd/relations.json`**（精确）：

```json
{
  "source": "TAPD MCP query_test_plan action=get_tcases",
  "plans": [{ "id": "...", "name": "【V2.8.1支付随机立减】测试计划", "tcaseIds": ["..."] }]
}
```

用 TAPD MCP 逐计划导出，规整后传 `--relations`。注意：**部分 TAPD 接口会忽略 `test_plan_id` / `page` 参数并返回全量**，脚本必须校验「关联用例数 ≤ 全量用例数」且「不同计划关联集合不完全相同」，否则标 `unverified` 并退回推断。

2. **`period-rules.json`**（人工确认）：

```json
{
  "rules": [
    { "slug": "v281-batch", "name": "V2.8.1 批次（按创建日归集，非计划关联）", "idRange": ["1001955", "1002063"] },
    { "slug": "v28-scrm6", "name": "V2.8 SCRM 六期", "idRange": ["1001476", "1001847"] }
  ],
  "fallback": "unscheduled"
}
```

按用例 ID 段或 `created` 日期段归期；未命中的进 `unscheduled`。

3. **推断**（默认）：按 TAPD 用例 `created` 的日期批次分组，slug 用 `batch-YYYYMMDD`，`periodSource: "inferred"`。看板必须在页头显示「推断，待确认」，不得写成 TAPD 计划名。

`plans` 数组始终保留 TAPD 5 个测试计划清单；当 `linked=false` 时显示「计划-用例精确关联未取得」，**不把推断结果冒充计划关联**。

## 4. 模板数据区

`assets/dashboard-template.html` 是唯一渲染引擎，含标记 `/*__DATA__*/`。`build-dashboard.mjs` 对总入口与每个期数各生成一份 HTML：**引擎字节完全相同**，只注入不同的 `view` 与 `caseIds`。

- 模板内不得出现 `</script`、反引号、`${` 等会破坏内联的字面量；`build-dashboard.mjs` 用 `JSON.stringify(...).replaceAll('<', '\\u003c')` 转义。
- `view.kind = "period"` 时，期数卡片区改为返回总入口的链接，表格只渲染 `view.caseIds` 内的用例。
- 模块 chip 与状态 chip 均为页内筛选，不改变 URL 中的数据文件。

## 5. 校验规则（`validate-dashboard.mjs`）

必须 0 错误：

1. 每份 HTML 的 `/*__DATA__*/` 已替换为可解析 JSON，且无残留占位符。
2. `stats` 与 `cases` 实际数量一致；每个 `case.period` 能在 `periods` 中找到。
3. 每个 `periods[].slug` 都有对应的 `report/periods/<slug>.html`，总入口含指向它们的链接。
4. `caseId` 全表唯一；`confirmed` 的用例必须有 `localSpec`。
5. `linkage-data.json` 与所有 HTML 内嵌数据的 `meta.generatedAt` 一致（同一次构建）。
6. `periodSource` 为 `inferred` 时，页面含「推断」提示文案。

有 Chrome 时再用 chrome-devtools 打开总入口与至少一个期数详情，检查：指标卡数量、期数卡片、模块筛选、表格分页、点击用例出三向详情、无 JS 错误。静态校验通过不等于渲染通过。
