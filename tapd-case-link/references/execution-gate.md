# 人工闸门、执行状态与结果回流

## 1. 三态分流

| 模式 | 判定 | 执行方式 | 能否计入自动通过 |
|---|---|---|---|
| `AUTO` | 功能域种子为 AUTO，且用例名未命中人工动作词 | Playwright / chrome-devtools 自动跑 | 可以 |
| `HUMAN-GATE` | 命中 `支付/扫码/二维码/企微/回调/短信/验证码/真机/APP/H5/海报下载/UAT/在职转接/人工` | 脚本跑到闸门处暂停 → 人接管浏览器完成动作 → 脚本继续断言 | 可以，但必须记 `operator` |
| `MANUAL` | 功能域种子为 MANUAL（如企微客户端侧边栏，非后台菜单） | 全程人工，脚本只记录结果 | 不计入自动化通过率 |
| `GAP` | 有运行时菜单路由但无本地 spec | 不执行 | 不计入，看板标缺口 |

`GAP` 与 `MANUAL` 必须如实显示，**不得用「无数据」冒充通过**。

## 2. HUMAN-GATE 协议

1. 脚本执行到需要人工的动作前，暂停并输出：用例 caseId、当前页面 URL、待完成动作、预期状态。
2. 人在同一浏览器会话中完成动作（支付、扫码、确认回调等），不切换账号、不切环境。
3. 人确认后脚本继续做断言；断言依据只能来自页面可见结果与接口返回，不能来自人工口述。
4. `results.json` 记录 `operator`（操作人）、`gateAt`、`gateAction`、`evidence`。
5. 人工动作未完成或超时 → 标 `blocked`，不标 `pass`，允许下次续跑。

浏览器控制优先用 chrome-devtools（可登录、可取运行时菜单、可截图留证）；Playwright 用于可复跑的定向回归。两者证据不能互相替代。

## 3. `results.json` 结构

```json
{
  "generatedAt": "2026-12-02T09:00:00.000Z",
  "env": "test",
  "records": [
    {
      "caseId": "TC-1001984",
      "status": "pass",
      "mode": "AUTO",
      "at": "2026-12-02",
      "by": "chrome-devtools（zmzm / test）",
      "operator": null,
      "route": "/order/delivery",
      "evidence": "交付订单列表 1827 条，手机号列为 178****8582 等前三后四格式；接口 orderPhone 本身为脱敏值；页面无完整号码泄露",
      "screenshot": null,
      "hookSkipped": false
    }
  ]
}
```

`status`：`pass` / `no_pass` / `blocked` / `not_run`。只有 `pass` 计入通过率；`blocked` 必须写原因。

## 4. 证据要求

- 页面断言必须来自真实浏览器渲染；`ts:check` / `lint` / 静态 DOM 文本不能替代。
- 每次执行记录环境、账号、路由、数据来源、截屏或快照路径。
- 人工闸门额外记 operator；无 operator 的 HUMAN-GATE 记录不得标 `pass`。
- 不读取、输出或提交 cookie、token、storageState、`.env.e2e` 内容。

## 5. 回流 TAPD（显式确认）

只有用户明确要求「回写 TAPD / 同步执行结果」时才执行：

1. 先 `query_test_plan action=get_result` 读该用例在计划中的现有结论与关联缺陷，**不覆盖他人结果**。
2. 再用 `manage_test_plan action=execute` 写 `pass` / `no_pass` / `block` 与 `result_remark`。
3. `result_remark` 带 `caseId`、环境、证据摘要；不写账号密码、不写本地绝对路径。
4. `is_automated` 回写只在确认该用例确可复跑后进行；`MANUAL` / `GAP` 不回写为已自动化。
5. 回流失败 → 如实记录，不改本地 `results.json` 的结论。

## 6. 执行进度与看板

`build-mapping.mjs` 把 `results.json` 合并进 `linkage-data.json.cases[].execution`；`build-dashboard.mjs` 据此刷新：

- 总入口的通过数 / 执行数 / 人工闸门数 / 缺口数；
- 每个期数详情的覆盖率与逐条状态；
- 点击用例出三向详情：远程用例（TAPD 链接 + 步骤 + 预期）→ 本地 spec / 路由 / AI 候选与分数 → 执行结果（状态 + 证据 + operator）。

执行一条后重跑 `build-mapping.mjs` 与 `build-dashboard.mjs`，不手改 HTML。

实时执行时不必等这轮跑完：`serve-report.mjs` 起站点后，reporter 边跑边写 `results.json`，
服务端把结果合并进内存副本并用 SSE 推给浏览器，看板实时刷新（甘特时间轴 + 执行看板）。
详见 [live-report.md](live-report.md)。

看板只有**一套口径**：TAPD 覆盖（`cases[].execution`）。
本地 Playwright 的逐条执行记录与甘特时间轴不在看板上呈现；`results.json` 仍是执行结果的事实源，
需要逐条明细时直接读它，不要为了「看板上能看到」而把两套口径混算。
