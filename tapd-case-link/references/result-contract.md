# 结果契约

本技能遵循当前技能集 [结果契约](../../transfer-to-vue3/result-contract.md) 的通用状态与确认规则，额外约定如下。每次执行在 `<work>/result.md` 输出一份结果记录。

## 1. 顶层状态

| 状态 | 判定 |
|---|---|
| `completed` | 步骤 1–5 全部完成，静态校验 0 错误，且浏览器渲染已验证 |
| `partial` | 数据链路完成，但浏览器验证 / 人工确认 / 期数精确关联有缺口，已如实标注 |
| `blocked` | TAPD 拉取失败、Playwright 环境不可用、登录态失效或用户中止 |

缺 TAPD 快照、缺人工确认、缺真实浏览器证据时**不得**用 `completed`。

## 2. 必填字段

```markdown
# tapd-case-link 结果

- 状态：completed / partial / blocked
- 触发语义：更新用例 / 执行用例 / 装 hook / 发布汇总
- 输入：TAPD 项目 ID、快照路径、playwright --list 来源、seed / relations / period-rules
- 实际范围：用例数、功能域数、期数、被排除项（废弃路由 / 无用例页面）
- 产物：tapd/*、local/*、_derivation.json、_mapping.csv、results.json、linkage-data.json、report/*
- 命令：逐条列出实际执行的脚本与参数
- 浏览器动作：chrome-devtools / Playwright 的页面、账号、路由、断言、截屏
- 校验证据：validate-dashboard 输出、浏览器渲染检查项、负向测试
- 人工确认：映射确认人、HUMAN-GATE operator、hook 安装确认、发布确认
- 阻塞：现象、原因、复跑命令
- 后续：未确认映射、待采指标、下一期增量
```

## 3. 确认分三类

1. **显式调用**：本技能由「更新用例 / 执行用例」触发；安装 git hook、回写 TAPD、发布在线链接需单独明确指令。
2. **文件范围**：只写 `<work>/` 下的产物与（显式安装时）`.git/hooks/pre-commit`；不改存量 spec、不改 `package.json`、不动用户 `node_modules`。
3. **外部副作用**：`git commit`、TAPD 写操作、静态托管上线，一律先确认再执行；hook 只读暂存区并打印清单，不改写文件、不 `git add`、不 `git commit`。

范围变化（新增功能域、新增期数、切换工作目录）后必须重新确认。

## 4. 真实性红线

- 远程用例数、本地用例数、通过数必须来自本次实际产物，禁止填入估算值。
- `periodSource: inferred` 不能写成「已按 TAPD 计划归期」。
- `candidate` / `weak` 不能计入覆盖；`GAP` / `MANUAL` 不能冒充通过。
- 转换类 Chrome DevTools MCP 证据与 E2E 的 Playwright 证据不能互相替代；`ts:check` / `lint` 不能替代浏览器渲染。
- 不输出 token、cookie、storageState、`.env.e2e` 内容，不在 HTML 中写入本地绝对路径或个人/来源项目信息。
