---
name: tapd-case-link
version: 1.0.0
description: "本地 Playwright 用例与 TAPD 用例联动。TAPD 拉取、caseId 映射、两边对齐、实时报告站点与按期数汇总均为独立动作，必须用户明确说才执行。"
triggers:
  - "更新用例"
  - "执行用例"
  - "用例联动"
  - "两边对齐"
  - "用例映射"
  - "用例汇总"
  - "caseId 映射"
  - "tapd 用例"
  - "实时报告"
  - "打开看板"
  - "执行看板"
---

# TAPD 用例联动

把远程测试用例和本地 E2E 变成一条可复核的链：**TAPD 用例定范围 → Playwright 推导出本地用例 → caseId 双向关联 → 按期数出在线汇总**。产物是数据文件、映射表与自包含 HTML，不改存量 spec。

**提交门禁不在本技能内**：按改动文件反推受影响用例的 git hook 属于目标项目根目录（`hooks/`），不随本技能分发。两边对齐慢且需要人工口径，只有用户明确说才执行，绝不塞进每次提交。

本技能参考 `coding-map` 的「模板引擎 + 数据区 + 静态校验」和 `ddd` 的「入口 + references 分册」组织方式，是当前技能集的一部分。

## 1. 定位与范围

- **TAPD 用例是唯一范围锚点**。本地代码、路由、spec 都只是被关联侧；本地 spec 不在 TAPD 用例范围内时标 `orphan`，不冒充覆盖。
- **只对接 TAPD 上已有用例的功能**。删除的路由、废弃模块、无用例页面不进入范围，避免按代码画范围。
- **前期可以没有用例**，后续迭代通过增量同步追加，不重划历史范围、不改已确认的 caseId。
- 同一 `caseId` 是跨三边的唯一键：TAPD 用例 ID、本地 spec 标题、`results.json` 执行记录、看板节点。

## 2. 核心约束

1. **远程优先**：每次「更新用例 / 执行用例」都先拉 TAPD 快照，不用旧缓存冒充最新；拉取失败则停止，标 `blocked`。
2. **映射不改造存量**：存量 spec 一个字不改，`caseId` 落 `_mapping.csv`，是唯一事实源；只有新增 spec 才在标题带 `TC-xxxxxxx`。
3. **人工确认才计入**：字面相似度只产出候选，任何阈值都不得自动把 `candidate` 升为 `confirmed`。未确认的如实停在 `candidate/weak`。
4. **人工闸门**：支付、扫码、企微回调、短信、真机等动作走 `HUMAN-GATE`，脚本暂停由人接管浏览器，证据记 `operator`；不得用脚本注入或接口直调冒充人工操作。
5. **外部副作用显式确认**：回写 TAPD 执行结果、发布在线链接、执行 `git commit` 都必须用户明确要求；页面出现用例或结果不构成授权。
6. **不自动串联**：不调用 `apifox-link`、`ui-verify-playwright`、`clean-build-vue3` 等其它 Skill，不自动发布、不自动清理。
7. **事实可复核**：区分「已拉取 / 已推导 / 已确认 / 已执行 / 已验证」；拿不到的数字标待采，写清阻断原因与复跑命令，不虚填通过率。
8. **对齐不自动串联**：TAPD 拉取、caseId 映射、结果回流与汇总生成只在用户明确说「两边对齐 / 用例联动 / 更新用例」时执行。提交门禁在目标项目仓库内独立维护，与本技能无调用关系。

## 3. 工作流

工作目录 `--work` 默认 `docs/case-linkage`（目标项目内），所有产物集中在此。

### 3.1 拉 TAPD（步骤 1）

```bash
node <技能目录>/scripts/tapd-fetch.mjs --work <work> --workspace <TAPD 项目 ID> --token-env TAPD_TOKEN
```

产出 `tapd/tcases.json`（规整全量用例）、`tapd/categories.json`（目录→功能域）、`tapd/plans.json`（测试计划清单）。Token 只从环境变量取，不写入任何文件、日志或 HTML。

若需要「计划 → 用例」精确归属，用 TAPD MCP `query_test_plan action=get_tcases` 逐计划导出，规整为 `tapd/relations.json`（格式见 [references/dashboard-data-spec.md](references/dashboard-data-spec.md)），再传 `--relations`。**不要假设 REST 的 `test_plan_id` / `page` 过滤生效**，实测部分 TAPD 接口会忽略这些参数并返回全量，脚本会做数量校验并在异常时标 `unverified`。未提供 relations 时按期数规则推断，看板必须显示 `periodSource: inferred`。

### 3.2 推导本地用例（步骤 2）

```bash
node <技能目录>/scripts/playwright-derive.mjs --work <work> --project <项目根> [--list <playwright --list 输出文件>]
```

从 `playwright test --list` 解析本地用例清单，产出 `local/local-cases.json` 与 `_derivation.json`（含 `localHash` / `tapdHash` / `mappingHash`、命令、时间、数量、`status`）。不跑测试、不写 spec、不读 `.auth` 或 `.env.e2e` 的敏感内容。

### 3.3 关联并确认（步骤 3）

```bash
node <技能目录>/scripts/build-mapping.mjs --work <work> [--seed <seed.json>] [--relations <relations.json>] [--period-rules <rules.json>]
```

产出 `_mapping.csv`（唯一事实源，含 `confirmed` 人工确认列）与 `linkage-data.json`（看板数据源）。候选规则、caseId 规范、确认列语义见 [references/caseid-mapping.md](references/caseid-mapping.md)。重跑时保留已确认行与已执行结果，只追加新用例。

**人工确认写回**（裁决结果落 `_mapping.csv` 的唯一入口）：

```bash
node <技能目录>/scripts/confirm-mapping.mjs --work <work> [--decisions <json>] [--by <确认人>]
```

`confirmations.json` 形如 `{ "TC-xxxxxxx": { "confirmed": "yes", "localSpec": "...", "localTitle": "...", "note": "..." } }`；
只改列出的行，其余人工确认原样保留；`confirmed=yes` 必须同时有 `localSpec` 与 `localTitle`。
**候选不自动升级**：需要建议时用 `propose-confirmations.mjs` 产出建议表，人工裁决后再交给 `confirm-mapping.mjs` 写回。

```bash
node <技能目录>/scripts/propose-confirmations.mjs --work <work>   # 只出建议，不改任何文件
```

### 3.4 复核推导标记（可选）

```bash
node <技能目录>/scripts/check-derivation.mjs --work <work> --strict   # 仅「更新用例」流程后复核
```

- 「更新用例 / 两边对齐」= 步骤 1→2→3→5，才拉 TAPD、算 caseId 候选、出汇总。
- 「执行用例」才进入浏览器：按 [references/execution-gate.md](references/execution-gate.md) 分 `AUTO` / `HUMAN-GATE` / `MANUAL` 三态执行，结果写 `results.json`，再重跑 `build-mapping.mjs` 与 `build-dashboard.mjs` 刷新汇总。
- 回写 TAPD（`manage_test_plan execute`）必须用户明确要求；写入前先用 `query_test_plan get_result` 读现有结论，不覆盖他人结果。

> 提交门禁（改动文件 → 受影响用例）由目标项目根目录的 `hooks/` 独立维护，不属于本技能，也不从本技能安装。

### 3.5 汇总与交付（步骤 5）

```bash
node <技能目录>/scripts/build-dashboard.mjs --work <work>
node <技能目录>/scripts/validate-dashboard.mjs --work <work>
```

产出 `report/index.html`（总入口）与 `report/periods/<slug>.html`（每期详情）。**按期数拆详情、模块只作页内筛选、总入口保留**，理由与字段见 [references/dashboard-data-spec.md](references/dashboard-data-spec.md)。生成只替换模板数据区，不改引擎。

静态校验必须 0 错误；有 Chrome 时还必须用 chrome-devtools 打开总入口与至少一个期数详情，确认无 JS 错误、筛选与详情联动可用，才能声称看板已验证。`ts:check` / `lint` 不能替代真实浏览器渲染。

### 3.6 实时报告站点（可选，步骤 5 之后）

```bash
node <技能目录>/scripts/serve-report.mjs --work <work> [--port 4173] [--open]
```

把静态快照变成可访问的**网站**：`GET /api/stream`（SSE）把执行进度实时推给浏览器，看板随跑随变。
页面含**实时状态条**与**执行看板**（待执行/执行中/通过/失败/阻塞·人工五列）。
执行侧用 Playwright 自定义 reporter（`tapd-link-reporter.mjs`）边跑边写 `results.json`：
`onTestBegin` 即写 `running`，看板的「执行中」列立刻出现该用例。
看板只算 TAPD 覆盖这一套口径，本地逐条执行流水不呈现。

细节见 [references/live-report.md](references/live-report.md)。**实时不改变事实源**：`results.json` 仍是执行结果唯一来源，
`_mapping.csv` 仍是映射唯一来源；服务端只在内存里合并推送，不写任何文件。

**发布为在线链接**是独立外部动作：只有用户明确说「发布 / 上线 / 生成分享链接」时才走发布流程；默认只交付本地 HTML。

## 4. 触发语义

| 用户说 | 执行范围 | 不做什么 |
|---|---|---|
| 两边对齐 / 用例联动 / 更新用例 | 1 → 2 → 3 → 5 | 不打开浏览器、不回写 TAPD |
| 执行用例 | 1 → 2 → 3 → 4 → 5 | 人工闸门仍需人接管，不自动提交 |
| 打开实时报告 / 看板 | 仅 5 + 6（起站点并打开浏览器） | 不改数据、不重跑用例 |
| 发布汇总 | 仅发布步骤 5 产物 | 不改数据、不重跑用例 |

## 5. 结果

输出 `<work>/result.md`，按 [references/result-contract.md](references/result-contract.md) 记录输入、实际范围、产物、命令与浏览器动作、校验证据、人工确认、阻塞与后续。顶层状态只能是 `completed` / `partial` / `blocked`；缺 TAPD 快照、缺人工确认、缺真实浏览器证据时不得用 `completed`。

## 6. 参考索引

| 主题 | 文档 |
|---|---|
| caseId 规范与 `_mapping.csv` | [references/caseid-mapping.md](references/caseid-mapping.md) |
| 人工闸门、执行状态与回流 | [references/execution-gate.md](references/execution-gate.md) |
| 看板数据契约与拆分策略 | [references/dashboard-data-spec.md](references/dashboard-data-spec.md) |
| 实时报告站点与执行看板 | [references/live-report.md](references/live-report.md) |
| 结果契约 | [references/result-contract.md](references/result-contract.md) |
