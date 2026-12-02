# TAPD 用例联动（tapd-case-link）

> 远程用例定范围，本地 E2E 做关联，按期数出汇总。

把 TAPD 用例、本地 Playwright 用例、真实浏览器执行结果串成一条可复核的链。产物为数据文件 + 映射表 + 自包含 HTML，**不改造存量 spec**。提交门禁由目标项目根目录的 `hooks/` 独立维护，不属于本技能。

## 1. 能力

| 能力 | 说明 |
|---|---|
| 远程拉取 | TAPD REST 拉全量用例、目录、测试计划；Token 只走环境变量 |
| 本地推导 | 解析 `playwright test --list`，产出用例清单与推导 hash |
| 双向关联 | `caseId` 映射表唯一事实源，AI 只给候选，人工确认才计入 |
| 人工闸门 | 支付、扫码、企微回调等由人接管浏览器，证据记 operator |
| 在线汇总 | 总入口 `index.html` + 每期详情 `periods/<slug>.html`，模块页内筛选 |

**两边对齐是独立动作**：拉 TAPD、算 caseId 候选、出汇总只在用户明确说「两边对齐 / 用例联动 / 更新用例」时执行。

## 2. 快速开始

所有命令在目标项目根目录执行，`<技能目录>` 指本目录。

```bash
# 1. 拉 TAPD（TAPD_TOKEN 由环境提供，不写入文件）
TAPD_TOKEN=... node <技能目录>/scripts/tapd-fetch.mjs --work docs/case-linkage --workspace 57359969

# 2. 推导本地用例
node <技能目录>/scripts/playwright-derive.mjs --work docs/case-linkage --project . --list /tmp/e2e-list.txt

# 3. 关联（seed.json 定义功能域 → spec/路由，需人工确认）
node <技能目录>/scripts/build-mapping.mjs --work docs/case-linkage --seed seed.json

# 4. 出汇总并静态校验
node <技能目录>/scripts/build-dashboard.mjs --work docs/case-linkage
node <技能目录>/scripts/validate-dashboard.mjs --work docs/case-linkage
```

走完联动流程后如需复核推导标记：`node <技能目录>/scripts/check-derivation.mjs --work docs/case-linkage --project . --strict`。

提交门禁（改动文件 → 受影响用例）在目标项目根目录的 `hooks/` 下独立维护，安装与用法见该目录的 `README.md`；本技能不提供、不安装、不调用它。

## 3. 数据流

```text
【两边对齐：用户明确说才执行】
TAPD ──fetch──> tapd/*.json ─┐
                             ├─ build-mapping ─> _mapping.csv ─> linkage-data.json ─> build-dashboard ─> report/*.html
Playwright ─derive─> local/*.json + _derivation.json ─┘                         ↑
                                                                        results.json（浏览器/人工执行）

【提交门禁】由目标项目根目录 hooks/ 独立维护，不属于本技能，不在本数据流内。
```

工作目录结构：

```text
<work>/
├── tapd/          tcases.json / categories.json / plans.json / relations.json（可选）
├── local/         playwright-list.txt / local-cases.json
├── _derivation.json   推导标记：三个 hash + 状态 + 命令
├── _mapping.csv       caseId 映射唯一事实源，含 confirmed 列
├── results.json       执行结果（AUTO / HUMAN-GATE / MANUAL）
├── linkage-data.json  看板数据源
├── result.md          本技能结果契约
└── report/
    ├── index.html          总入口
    └── periods/<slug>.html 每期详情
```

## 4. 拆分策略

**按期数拆详情、模块只作页内筛选、总入口保留。**

| 维度 | 是否单独出文件 | 理由 |
|---|---|---|
| 期数（迭代 / 用例批次） | 是，一期一个 HTML | 与 TAPD 计划或用例批次一一对应，稳定、可归档、可回溯 |
| 模块（功能域） | 否，页内 chip 筛选 | 模块随迭代变动，单独拆会形成 N×M 链接矩阵且难维护 |
| 总入口 | 是，`index.html` | 全局指标 + 期数卡片导航 + 全量用例表，永远只有一个入口 |

期数来源优先级：`relations.json`（TAPD 计划-用例精确关联）> `period-rules.json`（人工确认的 ID 段 / 日期段）> 用例 `created` 批次（推断，看板标 `periodSource: inferred`）。**推断不等于确认**，文档里必须写清。

## 5. 质量验收

- `validate-dashboard.mjs` 0 错误；HTML 内嵌数据可解析、期数链接可达、无残留占位符。
- chrome-devtools 打开总入口与至少一个期数详情，确认渲染、筛选、详情联动、无 JS 错误。
- 负向测试：改坏 `_mapping.csv`（重复 caseId / 非法 oracle）与改坏 `local-cases.json`（制造 stale），校验脚本必须挡住。
- 转换类的 Chrome DevTools MCP 证据与 E2E 的 Playwright 证据不能互相替代；`ts:check` / `lint` 也不能替代浏览器验证。

## 6. 目录结构

```text
tapd-case-link/
├── SKILL.md                      # 入口、边界、工作流、触发语义
├── README.md                     # 本文件
├── assets/
│   └── dashboard-template.html   # 渲染引擎，只替换数据区
├── references/                   # 四份规范分册
├── scripts/                      # 六个零依赖 Node 脚本（含 lib）
├── templates/
│   └── seed-template.json        # 功能域种子模板（两边对齐用）
└── .gitignore
```
