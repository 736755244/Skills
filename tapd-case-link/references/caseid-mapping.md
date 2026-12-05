# caseId 规范与映射表

## 1. caseId 格式

```
TC-<TAPD 用例 ID 后 7 位>
```

- 例：TAPD `1157359969001001984` → `TC-1001984`。
- **不改 TAPD 用例名**：TAPD 项目自定义字段为 0 时，caseId 不写回用例标题；只在本地映射表、执行结果备注与看板中使用。
- 稳定：用例 ID 不变则 caseId 永不变；用例删除后 caseId 保留在映射表并标 `retired`，不复用给新用例。
- 本地新增 spec 的标题必须带 caseId，格式 `TC-1001984 · <用例名>`；存量 104 个 spec **一个字不改**，靠映射表关联。

## 2. `_mapping.csv` 是唯一事实源

列定义（固定顺序，UTF-8，含表头）：

| 列 | 必填 | 说明 |
|---|---|---|
| `caseId` | 是 | `TC-xxxxxxx`，全表唯一 |
| `tapdId` | 是 | TAPD 完整用例 ID |
| `tapdUrl` | 是 | TAPD 用例详情链接 |
| `name` | 是 | TAPD 用例名原文，不改写 |
| `domain` | 是 | 功能域，来自 TAPD 目录 |
| `period` | 是 | 期数 slug，看板详情文件名来源 |
| `priority` | 否 | 原样保留 TAPD 优先级 |
| `localSpec` | 否 | 关联的本地 spec 文件名；空 = 无落点 |
| `localTitle` | 否 | 关联的本地用例标题；空 = 只有候选 |
| `score` | 否 | 候选相似度 0–1，人工确认后仍保留供复核 |
| `confirmed` | 是 | `yes` / `no` / `gap` / `retired`；**只有 `yes` 计入覆盖** |
| `confirmedBy` | 否 | 确认人，人工填写 |
| `confirmedAt` | 否 | 确认日期 |
| `mode` | 是 | `AUTO` / `HUMAN-GATE` / `MANUAL` / `GAP` |
| `note` | 否 | 差异、缺口、人工闸门说明 |

约束：

- `caseId` 重复是错误，`build-mapping.mjs` 会拒绝生成。
- `confirmed=yes` 时 `localSpec` 与 `localTitle` 不得为空。
- `confirmed=gap` 表示功能域存在但本地无 spec，不冒充通过。
- 重跑 `build-mapping.mjs` 时**保留**已有 `confirmed*` 列与 `results.json` 结果，只追加新用例；不得清空人工确认。

## 3. 双向查

| 方向 | 查法 |
|---|---|
| TAPD → 本地 | `_mapping.csv` 按 `tapdId` / `caseId` 命中 `localSpec`，再看 `linkage-data.json.cases[].candidate` |
| 本地 → TAPD | 本地 spec 标题含 `TC-xxxxxxx` 直接命中；存量 spec 按 `localSpec` + `localTitle` 反查 |
| 结果 → 两边 | `results.json` 以 `caseId` 为键，`execution` 记录 status / at / by / evidence / operator |

## 4. 候选生成与人工确认

- 候选池按**功能域对齐**（`seed.json` 定义 TAPD 目录 → 本地 spec / 运行时菜单路由），不是全库乱配。
- 相似度用中文 2-gram Jaccard；实测 547 条 TAPD 用例对 958 条本地 spec 只有约 2% 高置信，其余为低置信——TAPD 讲业务规则、spec 讲列头与接口，语义不同层。
- **阈值只分级，不确认**：`score >= 0.16` 标 `candidate`，其余标 `weak` 并保留 AI 建议的本地用例与分数，供人裁决；禁止自动升级为 `confirmed`。
- 看板必须显示候选的 `file / title / score / level`，否则人工确认时看不到建议。

### 辅助工具（只出建议，不做确认）

```bash
node scripts/propose-confirmations.mjs --work <work>   # 产出 confirmations.proposed.json
node scripts/confirm-mapping.mjs --work <work> --by "<确认人>"   # 把人工裁决写回 _mapping.csv
```

`propose-confirmations.mjs` 把 TAPD 用例名按功能词切成「功能短语」，到该功能域的本地 spec 池里找命中同一短语的用例，
按命中长度排序产出建议。它**不改任何文件**；写回必须经 `confirm-mapping.mjs`，
且只改裁决文件里列出的行，其余人工确认原样保留。

## 5. 功能域种子（`seed.json`）

```json
{
  "交付订单": {
    "specs": ["order-delivery.spec.ts"],
    "routes": ["/order/delivery"],
    "menu": "订单管理 › 交付订单",
    "mode": "AUTO"
  }
}
```

- `mode` 取值：`AUTO`（可自动化）、`MANUAL`（企微侧边栏等非后台页面）、`GAP`（有路由无 spec）。
- 路由以**运行时菜单**为准，不靠静态路由文件：用 chrome-devtools 登录后读 `get-permission-info`，删除的路由在静态文件里可能仍有残留。
- 种子是人工确认项，不由脚本猜测；新增功能域先补种子再重跑。

## 6. 增量同步

1. 每次拉 TAPD 后对比 `tapdId` 集合：新增用例追加行（`confirmed=no`），消失的标 `retired`。
2. 已有 `confirmed=yes` 的行不因 TAPD 用例名变化而重置，但看板显示 `nameChanged` 提示复核。
3. 新期数通过 `relations.json` / `period-rules.json` 追加，历史期数详情文件不删除。
4. `retired` 用例仍保留在总入口的全量表中，不进入期数详情的覆盖统计。
