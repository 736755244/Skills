---
name: tapd-case-link
version: 1.0.0
description: "本地 Playwright 用例与 TAPD 用例联动。提交门禁只做纯本地推导：按本次改动文件反推受影响的本地用例，不跑测、不关联 TAPD。TAPD 拉取、caseId 映射、两边对齐与按期数汇总均为独立动作，必须用户明确说才执行。"
triggers:
  - "更新用例"
  - "执行用例"
  - "用例联动"
  - "两边对齐"
  - "用例映射"
  - "用例汇总"
  - "caseId 映射"
  - "tapd 用例"
---

# TAPD 用例联动

把远程测试用例和本地 E2E 变成一条可复核的链：**TAPD 用例定范围 → Playwright 推导出本地用例 → caseId 双向关联 → 按期数出在线汇总**。产物是数据文件、映射表、git hook 与自包含 HTML，不改存量 spec。

**git hook 不在这条链里**：它只做纯本地推导（改动文件 → 受影响的本地用例），不拉 TAPD、不跑测、不做两边对齐。两边对齐慢且需要人工口径，只有用户明确说才执行，绝不塞进每次提交。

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
4. **hook 只做本地推导，不碰 TAPD**：`pre-commit` 按本次改动文件反推受影响的本地 Playwright 用例，打印清单；不读取 TAPD 快照 / `_mapping.csv` / `linkage-data.json`、不跑测、不启动 Playwright、不做两边对齐。`_derivation.json` 标记只在「更新用例」流程里校验，hook 不检查它。
5. **人工闸门**：支付、扫码、企微回调、短信、真机等动作走 `HUMAN-GATE`，脚本暂停由人接管浏览器，证据记 `operator`；不得用脚本注入或接口直调冒充人工操作。
6. **外部副作用显式确认**：回写 TAPD 执行结果、安装 git hook、发布在线链接、执行 `git commit` 都必须用户明确要求；页面出现用例或结果不构成授权。
7. **不自动串联**：不调用 `apifox-link`、`ui-verify-playwright`、`clean-build-vue3` 等其它 Skill，不自动发布、不自动清理。
8. **事实可复核**：区分「已拉取 / 已推导 / 已确认 / 已执行 / 已验证」；拿不到的数字标待采，写清阻断原因与复跑命令，不虚填通过率。
9. **对齐不自动串联**：hook 与任何门禁都不得触发 TAPD 拉取、caseId 映射、结果回流或汇总生成；这些只在用户明确说「两边对齐 / 用例联动 / 更新用例」时执行。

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

### 3.4 提交门禁（纯本地，独立于联动流程）

```bash
node <技能目录>/scripts/derive-impact.mjs --project <项目根> --work <work>   # 不装 hook 也能看影响
node <技能目录>/scripts/install-hook.mjs --project <项目根> --work <work>    # 需显式调用
node <技能目录>/scripts/check-derivation.mjs --work <work> --strict         # 仅「更新用例」流程后复核
```

- **hook 只反推本地用例**：读 `git diff --cached`，按改动文件命中 `e2e/specs` / `e2e/pages` 的本地索引，列出受影响的 spec、用例标题、命中源码。默认 `warn` 只提示，`E2E_HOOK_MODE=check` 才在「代码改了但 spec 没跟着改」时阻断。**不跑测、不拉 TAPD、不读映射表、不改写文件**。协议见 [references/derivation-and-hook.md](references/derivation-and-hook.md)。
- 「更新用例 / 两边对齐」= 步骤 1→2→3→5，才拉 TAPD、算 caseId 候选、出汇总；hook 绝不触发这一步。
- 「执行用例」才进入浏览器：按 [references/execution-gate.md](references/execution-gate.md) 分 `AUTO` / `HUMAN-GATE` / `MANUAL` 三态执行，结果写 `results.json`，再重跑 `build-mapping.mjs` 与 `build-dashboard.mjs` 刷新汇总。
- 回写 TAPD（`manage_test_plan execute`）必须用户明确要求；写入前先用 `query_test_plan get_result` 读现有结论，不覆盖他人结果。

### 3.5 汇总与交付（步骤 5）

```bash
node <技能目录>/scripts/build-dashboard.mjs --work <work>
node <技能目录>/scripts/validate-dashboard.mjs --work <work>
```

产出 `report/index.html`（总入口）与 `report/periods/<slug>.html`（每期详情）。**按期数拆详情、模块只作页内筛选、总入口保留**，理由与字段见 [references/dashboard-data-spec.md](references/dashboard-data-spec.md)。生成只替换模板数据区，不改引擎。

静态校验必须 0 错误；有 Chrome 时还必须用 chrome-devtools 打开总入口与至少一个期数详情，确认无 JS 错误、筛选与详情联动可用，才能声称看板已验证。`ts:check` / `lint` 不能替代真实浏览器渲染。

**发布为在线链接**是独立外部动作：只有用户明确说「发布 / 上线 / 生成分享链接」时才走发布流程；默认只交付本地 HTML。

## 4. 触发语义

| 用户说 | 执行范围 | 不做什么 |
|---|---|---|
| 两边对齐 / 用例联动 / 更新用例 | 1 → 2 → 3 → 5 | 不打开浏览器、不回写 TAPD、不装 hook |
| 执行用例 | 1 → 2 → 3 → 4 → 5 | 人工闸门仍需人接管，不自动提交 |
| 装 hook / 提交前推导用例 | 仅 `derive-impact` + 安装 | **不拉 TAPD、不做映射、不跑测**、不改存量 spec、不自动 commit |
| 发布汇总 | 仅发布步骤 5 产物 | 不改数据、不重跑用例 |

## 5. 结果

输出 `<work>/result.md`，按 [references/result-contract.md](references/result-contract.md) 记录输入、实际范围、产物、命令与浏览器动作、校验证据、人工确认、阻塞与后续。顶层状态只能是 `completed` / `partial` / `blocked`；缺 TAPD 快照、缺人工确认、缺真实浏览器证据时不得用 `completed`。

## 6. 参考索引

| 主题 | 文档 |
|---|---|
| caseId 规范与 `_mapping.csv` | [references/caseid-mapping.md](references/caseid-mapping.md) |
| 提交门禁：改动文件 → 本地用例推导 | [references/derivation-and-hook.md](references/derivation-and-hook.md) |
| 人工闸门、执行状态与回流 | [references/execution-gate.md](references/execution-gate.md) |
| 看板数据契约与拆分策略 | [references/dashboard-data-spec.md](references/dashboard-data-spec.md) |
| 结果契约 | [references/result-contract.md](references/result-contract.md) |
