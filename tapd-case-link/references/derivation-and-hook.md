# 提交门禁：改动文件 → 本地 Playwright 用例推导

## 1. 这个 hook 到底做什么

**只做一件事**：提交时读 `git diff --cached`，按改动文件反推「哪些本地 Playwright 用例可能受影响」，把清单打印出来，提醒用例要跟着更新。

| 做 | 不做 |
|---|---|
| 读暂存区改动文件 | 不跑任何测试、不启动 Playwright |
| 扫描 `e2e/specs/*.spec.ts`、`e2e/pages/*.ts` 建本地索引 | **不读取 TAPD 快照、`_mapping.csv`、`linkage-data.json`** |
| 列出受影响的 spec、用例标题、命中源码、关联 page object | **不做两边对齐（TAPD ↔ 本地）**，那是独立动作 |
| 判断 spec 有没有随本次提交一起改 | 不改写 spec、不自动 `git add`、不自动 commit、不回写 TAPD |

**边界原因**：两边对齐要拉 TAPD、算候选、等人确认，慢且需要人工口径。放进每次 `git commit` 会拖垮提交、还会把未确认映射当结论。所以**必须用户明确说「两边对齐 / 用例联动 / 更新用例」才执行**，hook 永远不触发它。

## 2. 事实源分两层，别混

| 层 | 文件 | 谁维护 | 何时用 |
|---|---|---|---|
| 本地推导标记 | `_derivation.json` + `local/local-cases.json` | `playwright-derive.mjs` | 走「更新用例 / 两边对齐」流程时校验；**hook 不校验它** |
| 提交门禁 | 暂存区 diff + 本地 spec/page 索引 | `derive-impact.mjs` | 每次 `git commit` |

`check-derivation.mjs` 仍然保留，用于「更新用例」流程结束后复核三个 hash；它读的是 TAPD 快照和映射表，**不属于 hook 链路**。

## 3. 本地索引怎么建（零依赖、纯文件扫描）

`derive-impact.mjs` 在 `<项目根>` 内扫描，不联网、不跑命令：

1. `e2e/pages/*.ts`：抓头注释里的 `src/views/...`、`src/api/...` 路径，去掉文件名与 `/index`，得到**源码目录前缀**。
2. `e2e/specs/*.spec.ts`：抓 `from '../pages/XxxPage'`，得到 **spec → page object** 关系；同时正则扫 `test('...')` 标题作为用例标题兜底。
3. 合并成 **源码前缀 → spec → 本地用例**。另做一条同构推导：`src/views/order/delivery` ↔ `src/api/order/delivery`。
4. 用例标题优先取 `<work>/local/local-cases.json`（来自 `playwright test --list`，最准）；文件不存在时退回 spec 内 `test()` 扫描，报告标 `caseSource: spec-scan`；都没有就只列 spec 名。
5. spec 文件名切词做兜底匹配，**只保留独占词**：`order`、`delivery`、`student` 这类被多个 spec 共享的词会被剔除，避免改一个页面命中全表。

实测（admin_tc）：**104 spec / 101 page object / 243 条源码前缀 / 70 个独占词**，无需任何 TAPD 数据即可工作。

### 3.1 手工补规则

自动索引是启发式，覆盖不到的路径写 `<work>/impact-rules.json`，按 spec 覆盖：

```json
{
  "_note": "本地推导补充规则；只影响 hook，不参与 TAPD 对齐",
  "specs": {
    "e2e/specs/order-delivery.spec.ts": {
      "paths": ["src/views/order/delivery", "src/api/order/delivery", "src/views/order/foo-shared"],
      "tokens": ["fooshared"]
    }
  }
}
```

模板见 `templates/impact-rules-template.json`；也可用 `--rules <file>` 指定别处。

## 4. 文件分类与匹配优先级

| 分类 | 路径 | 匹配方式 |
|---|---|---|
| `spec` | `e2e/specs/*.spec.ts` | 精确等于某 spec → `exact`；否则独占词 |
| `page` | `e2e/pages/*.ts` | 被哪些 spec 引用 → `exact`；否则独占词 |
| `source` | `src/views|api|...`（非公共） | 源码目录前缀命中后，**只有 spec 名与路径共享业务词（如 `order-delivery.spec.ts` ↔ `src/views/order/delivery/`）才算主归属 `exact`**；仅因 page object 注释里的样例路径命中 → `broad` 参考；否则独占词 |
| `route` | `src/router/**` | 标 `route`，提示可能影响全部 spec（软提示，不阻断） |
| `shared` | `src/components|utils|layout|...` | 标 `shared`，提示可能影响全部 spec（软提示，不阻断） |
| `artifact` | `<work>/**` 或联动产物文件名 | 视为用例侧数据，不触发判定 |
| `ignored` | 其它（docs、配置、package 等） | 忽略 |

匹配优先级：`exact` > `token` > `broad` / `route` / `shared`。`broad`（样例路径命中或引用 ≥5 个 page object 的框架契约 spec）、`route`、`shared` 都只列参考，不单独阻断；`exact` 是硬命中，即使 spec 引用很多 page object 也不会被降权。

## 5. 判定与命令

```bash
# 独立查看本次暂存改动的影响（不装 hook 也能用）
node scripts/derive-impact.mjs --project . --work docs/case-linkage --out /tmp/impact.json

# 模拟一组改动
node scripts/derive-impact.mjs --project . --files "M:src/views/order/delivery/index.vue" --mode check --strict
```

| 场景 | 默认 `warn` | `E2E_HOOK_MODE=check` |
|---|---|---|
| 改动未命中任何 spec 的源码路径 | PASS，放行 | PASS，放行 |
| 命中 spec 且对应 spec / page object 随本次提交一起改 | PASS，放行 | PASS，放行 |
| 命中 spec，但 spec 没跟着改 | **WARN**，打印完整清单，不阻断 | **BLOCK**，退出 1 |
| 改路由定义 / 公共目录 | WARN，列出全部可能影响的 spec | 仍只 WARN |
| 新增源码未命中任何 spec | WARN，提示「新代码无用例覆盖」 | 仍只 WARN |
| `E2E_HOOK_SKIP=1` | 打印跳过说明，放行 | 打印跳过说明，放行 |

**默认 `warn`**：推导结果在 `git commit` 输出里直接可见，起到提醒作用，不打断日常提交。需要硬约束时显式设 `E2E_HOOK_MODE=check`。跳过只在本次生效、不落盘、不算通过。

安装（**必须显式调用**）：

```bash
node scripts/install-hook.mjs --project . --work docs/case-linkage
```

目标已有非本技能 `pre-commit` 时拒绝覆盖；`--force` 会先备份为 `pre-commit.bak.<时间戳>`。安装不等于已执行 commit。

## 6. 输出示例（真实数据）

```text
[case-link] 暂存 2 个文件：源码 2 / spec 0 / ...
[case-link] 本地索引：104 spec / 101 page object / 243 条源码前缀 / 70 个独占词 ...
[case-link] 范围：仅本地 Playwright 用例推导，未读取 TAPD、未做两边对齐

受影响的本地用例：
  · e2e/specs/list-page-layout.spec.ts  [broad·参考]  改动 1 文件（新增 0）  8 条用例  状态：未更新
  · e2e/specs/order-delivery.spec.ts  [exact]  改动 1 文件（新增 0）  22 条用例  状态：未更新
      用例示例：订单管理 - 交付订单 › 从侧边栏菜单进入交付订单并展示两个 Tab / ...
      命中源码：src/views/order/delivery/index.vue

判定：WARN（模式 warn）
  - 本次改动命中 1 个本地 spec / 22 条 Playwright 用例，但这些 spec 未随本次提交更新
  - 另有 1 个兜底词命中 / 宽匹配 / 路由 / 公共目录相关 spec 仅供人工参考，不计入门禁
```

## 7. 红线

- hook **不读取 TAPD、不做 caseId 关联、不回写 TAPD**；两边对齐必须由用户明确说才执行。
- hook 不跑 e2e、不启动 Playwright、不依赖登录态 / test 环境 / SSO。
- hook 不改写任何文件（除非独立 CLI 显式 `--out`）、不 `git add`、不 `git commit`、不修改暂存区。
- 不把候选当结论：输出是「可能受影响」，是否真的要改用例由人判断。
- 不用 `ts:check` / `lint` 冒充用例推导结果。
- 无关提交（纯文档、配置、未命中源码路径）直接放行。
