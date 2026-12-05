# 实时报告站点与执行看板

## 1. 定位

`build-dashboard.mjs` 产出的是**静态快照**：`report/index.html` 与 `report/periods/*.html`，内容在生成那一刻固定。
本节描述的是把快照变成**网站**：本地起一个 HTTP 服务，用 SSE 把执行进度实时推给浏览器，看板随跑随变。

```
playwright test
   ↓  tapd-link-reporter（边跑边写）
<work>/results.json
   ↓  fs.watchFile 轮询（700ms）
serve-report.mjs
   ↓  GET /api/stream（SSE）
浏览器看板（甘特时间轴 + 状态看板 + 指标条热更新）
```

**实时不改变数据的唯一事实源**：`results.json` 是执行结果的唯一来源，`_mapping.csv` 是映射的唯一来源。
服务端只在内存里把两者合并后推送，不改写任何文件；落盘仍由 `build-mapping.mjs` / `build-dashboard.mjs` 负责。

## 2. 启动

```bash
node scripts/serve-report.mjs --work <work> [--port 4173] [--host 127.0.0.1] [--open]
```

| 端点 | 用途 |
|---|---|
| `GET /` | 总入口 `report/index.html` |
| `GET /periods/<slug>.html` | 期数详情 |
| `GET /api/data` | 当前合并后的数据（与 SSE 推送体一致） |
| `GET /api/stream` | SSE 事件流，`event: update` |
| `GET /api/health` | 存活与连接数 |

约束：

- 只监听回环地址；带目录穿越防护；静态资源 `Cache-Control: no-store`。
- 每 15 秒发一次心跳注释行，防止代理断连；`retry: 2000` 让浏览器自动重连。
- `--open` 用系统命令打开浏览器（macOS `open` / Linux `xdg-open`），失败不影响服务。

## 3. 看板的实时部分

模板 `assets/dashboard-template.html` 在静态结构上加了两块：

| 区块 | 内容 | 数据来源 |
|---|---|---|
| 实时状态条 | 连接状态、最后更新时刻、TAPD 覆盖进度、通过/失败/阻塞/人工闸门计数 | `DATA.stats` + `DATA.live` |
| 执行看板 | 五列：待执行 / 执行中 / 通过 / 失败 / 阻塞·人工 | `execution.status` + `humanGate` |

行为约定：

- **静态优先**：`file://` 打开或 `EventSource` 不可用时降级为静态快照，页面明确显示「静态快照（未开启实时服务）」。
- **断线可见**：SSE 断开时状态条转红显示「实时断开（显示上次快照）」，不静默停更。
- **期数详情同样实时**：详情页按 `view.caseIds` 过滤推送数据，指标按该期重算，不混入其它期。
- **人工闸门单列**：命中人工动作词的用例在「阻塞 · 人工」列单列，并给出待接管数量提示；不与自动通过率混算。
- **不展示本地执行流水**：本地 Playwright 的逐条执行记录与甘特时间轴不在看板上呈现。
  服务端载荷仍带 `localRuns` / `localStats`，留给后续可能的本地视图，当前模板不消费。

## 4. 执行流水写回（reporter）

`tapd-link-reporter.mjs` 是 Playwright 自定义 reporter，把每条用例的执行结果实时写进 `<work>/results.json`：

```json
{
  "caseId": "TC-1002010",
  "status": "pass | no_pass | blocked | not_run | running",
  "at": "...", "by": "playwright", "operator": null,
  "startedAt": "...", "endedAt": "...", "durationMs": 1234,
  "specFile": "e2e/specs/order-deposit.spec.ts",
  "testTitle": "订单管理 - 定金订单 › 录入归属员工弹窗回显订单ID与预填员工，取消后不写数据",
  "evidence": "..."
}
```

认领 caseId 的顺序：

1. 测试标题内含 `TC-xxxxxxx` → 直接命中（新增 spec 的约定写法）。
2. `_mapping.csv` 中 `localSpec` + `localTitle` 命中（存量 spec 的映射落点）。
3. 都不中 → 记入 `unmapped`，**不冒充已覆盖**。

工程约定：

- 原子写（临时文件 + `rename`），避免看板读到半截 JSON。
- 每次写前重读盘再合并，降低多 worker 互相覆盖的窗口。
- `running` 状态在 `onTestBegin` 就写入，失败/未执行在 `onEnd` 收尾改成 `not_run`（运行中断，未取得结论）。
- 只写 `<work>/results.json`，不读认证文件、不输出 token。

## 5. 一键跑

```bash
node scripts/serve-report.mjs --work <work> --open   # 终端 A：先起站点
TAPD_LINK_WORK=<work> npx playwright test \
  --reporter=list,./e2e/reporters/tapd-link-reporter.mjs   # 终端 B：跑用例
```

## 6. 校验

静态校验（`validate-dashboard.mjs`）不检查实时能力。实时能力必须**真实浏览器**验证：

1. 打开 `http://127.0.0.1:<port>/`，状态条显示「实时已连接」。
2. 跑一条已确认映射的用例，看板「执行中」列出现该用例卡，结束后落到「通过」或「失败」。
3. 状态条上的 TAPD 覆盖计数随之变化。
4. 控制台无 JS 报错。

`ts:check` / `lint` 不能替代这一步。
