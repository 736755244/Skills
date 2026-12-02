# TAPD 用例联动（tapd-case-link）

> 远程用例定范围，本地 E2E 做关联，提交前可门禁，按期数出汇总。

把 TAPD 用例、本地 Playwright 用例、真实浏览器执行结果串成一条可复核的链。产物为数据文件 + 映射表 + git hook + 自包含 HTML，**不改造存量 spec**。

## 1. 能力

| 能力 | 说明 |
|---|---|
| 远程拉取 | TAPD REST 拉全量用例、目录、测试计划；Token 只走环境变量 |
| 本地推导 | 解析 `playwright test --list`，产出用例清单与推导 hash |
| 双向关联 | `caseId` 映射表唯一事实源，AI 只给候选，人工确认才计入 |
| 提交门禁（纯本地） | `pre-commit` 按改动文件反推受影响的本地 spec 与用例，只推导、不跑测、不关联 TAPD |
| 人工闸门 | 支付、扫码、企微回调等由人接管浏览器，证据记 operator |
| 在线汇总 | 总入口 `index.html` + 每期详情 `periods/<slug>.html`，模块页内筛选 |

**两边对齐是独立动作**：拉 TAPD、算 caseId 候选、出汇总只在用户明确说「两边对齐 / 用例联动 / 更新用例」时执行，hook 与提交门禁永远不触发。

## 2. 快速开始

所有命令在目标项目根目录执行，`<技能目录>` 指本目录。

```bash
# 1. 拉 TAPD（TAPD_TOKEN 由环境提供，不写入文件）
TAPD_TOKEN=... node <技能目录>/scripts/tapd-fetch.mjs --work docs/case-linkage --workspace 57359969

# 2. 推导本地用例
node <技能目录>/scripts/playwright-derive.mjs --work docs/case-linkage --project . --list /tmp/e2e-list.txt

# 3. 关联（seed.json 定义功能域 → spec/路由，需人工确认）
node <技能目录>/scripts/build-mapping.mjs --work docs/case-linkage --seed seed.json

# 4. 看本次提交会牵动哪些本地用例（纯本地，不装 hook 也能用）
node <技能目录>/scripts/derive-impact.mjs --project . --work docs/case-linkage

# 5. 出汇总并静态校验
node <技能目录>/scripts/build-dashboard.mjs --work docs/case-linkage
node <技能目录>/scripts/validate-dashboard.mjs --work docs/case-linkage
```

走完联动流程后如需复核推导标记：`node <技能目录>/scripts/check-derivation.mjs --work docs/case-linkage --project . --strict`（**hook 不调用它**）。

安装提交门禁（**显式调用**）：

```bash
node <技能目录>/scripts/install-hook.mjs --project . --work docs/case-linkage
```

默认 `warn`：只推导并打印受影响用例清单，不阻断。要硬门禁：

```bash
E2E_HOOK_MODE=check git commit -m "feat: ..."
```

## 3. 数据流

```text
【两边对齐：用户明确说才执行】
TAPD ──fetch──> tapd/*.json ─┐
                             ├─ build-mapping ─> _mapping.csv ─> linkage-data.json ─> build-dashboard ─> report/*.html
Playwright ─derive─> local/*.json + _derivation.json ─┘                         ↑
                                                                        results.json（浏览器/人工执行）

【提交门禁：独立、纯本地、每次 commit 自动跑】
git diff --cached ─> derive-impact（扫 e2e/specs + e2e/pages 建本地索引）
                  ─> 受影响的本地 spec / 用例清单 ─> 打印（warn 不阻断 / check 阻断）
      不读取 tapd/*、_mapping.csv、linkage-data.json；不跑测、不 git add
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

## 5. 取舍：hook 的边界

| 方案 | 判断 | 结果 |
|---|---|---|
| hook 里拉 TAPD / 算 caseId 映射 | 慢、需人工口径、会把未确认候选当结论，每次提交都被拖住 | **不采用**，两边对齐必须用户明确说 |
| hook 里跑定向 e2e | 958 例规模、依赖登录态与 test 环境、当前 webServer 有已知阻断 | **不采用**，执行用例走独立流程 |
| hook 只按改动文件反推本地用例 | 纯文件扫描、毫秒级、无网络无环境依赖 | **采用** |
| 默认阻断 | 重构 / 样式改动不需要改用例时会误伤 | **不采用**，默认 `warn` 只提示 |
| 默认只提示 | 提醒在 commit 输出里可见但不打断开发 | **采用**；要硬门禁显式 `E2E_HOOK_MODE=check` |

职责分开：`_derivation.json` 标记是「更新用例」流程的事实源（hook 不检查）；`derive-impact.mjs` 是提交门禁（不需要标记也能工作）。两者不互相替代，详见 [references/derivation-and-hook.md](references/derivation-and-hook.md)。

## 6. 质量验收

- `validate-dashboard.mjs` 0 错误；HTML 内嵌数据可解析、期数链接可达、无残留占位符。
- chrome-devtools 打开总入口与至少一个期数详情，确认渲染、筛选、详情联动、无 JS 错误。
- 负向测试：改坏 `_mapping.csv`（重复 caseId / 非法 oracle）与改坏 `local-cases.json`（制造 stale），校验脚本必须挡住。
- `derive-impact.mjs` 场景：只改源码 → `warn` / `check` 阻断；源码 + 对应 spec 同改 → `pass`；新增未映射源码 → 提示无用例覆盖；输出里不得出现任何 TAPD / caseId 字段。
- 转换类的 Chrome DevTools MCP 证据与 E2E 的 Playwright 证据不能互相替代；`ts:check` / `lint` 也不能替代浏览器验证。

## 7. 目录结构

```text
tapd-case-link/
├── SKILL.md                      # 入口、边界、工作流、触发语义
├── README.md                     # 本文件
├── assets/
│   ├── dashboard-template.html   # 渲染引擎，只替换数据区
│   └── pre-commit                # git hook 模板
├── references/                   # 五份规范分册
├── scripts/                      # 十个零依赖 Node 脚本（含 lib）
├── templates/
│   ├── seed-template.json           # 功能域种子模板（两边对齐用）
│   └── impact-rules-template.json   # 本地推导补充规则（hook 用）
└── .gitignore
```
