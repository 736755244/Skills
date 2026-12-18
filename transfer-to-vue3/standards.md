---
title: "Vue3 转换共用规范（边界、实现基线与验证）"
date: 2026-09-17
category: reference
module: "transfer-to-vue3 / html-to-vue3 / dist-to-vue3"
tags:
  - vue3-conversion
  - prototype
  - dist-restore
  - page-delivery
---

# Vue3 转换共用规范

本文件定义跨转换路径的边界、产物结构、实现基线、API/路由最小契约和工程验证。

- 逐页 UI、交互、导出、API 接线与详情跳转的详细实现和验收，以 [page-checklist.md](./page-checklist.md) 为唯一来源。
- 确认门禁、文件范围保护和结果记录，以 [result-contract.md](./result-contract.md) 为唯一来源。
- 源证据、安全边界和用户明确授权优先于交付参考；除 checklist 明确规定或用户明确授权的统一交付偏差外，不得扩展业务、数据、权限或流程。

---

## 一、不可违反的转换边界

1. **忠实还原**：字段、表头、固定数据、DOM/区域顺序、样式、初始化与交互均以输入为准；禁止脑补、合理补全或顺手修复。
2. **完整提取**：脚本、数据、样式、初始化和必要子组件不得遗漏。
3. **阶段隔离**：转换只还原页面；不得推测真实 API、接口契约、权限或业务流程。统一 UI 仅能做等价组件和已授权的表现层适配。
4. **可验证交付**：产物必须遵守固定目录，并使用 Chrome DevTools MCP 对照原始输入与目标 Vue 页面。

---

## 二、输出位置与变更范围

> **强制**：转换产物必须写入项目 `src/`；`.middleproduct/` 仅存放结果文件和解压/解析中间产物，绝不写入代码。

| 产物 | 位置 |
|---|---|
| 页面组件 | `src/views/prototype/{name}/index.vue` 或 `src/views/{业务模块}/{页面}/index.vue` |
| 页面子组件 | 页面同级的 `components/*.vue` |
| Mock 数据 | 页面目录下 `{name}/mock.ts` |
| API 类型与预留位 | `src/api/{业务模块}/{resource}.ts`（`dist-to-vue3` 阶段生成；契约类型集中在文件上部，接口方法在下部） |
| prototype 路由 | `src/router/modules/remaining.ts` 末尾追加 |
| restore 路由 | 定义在 `src/router/modules/restore.ts`，由 `remaining.ts` 在 catch-all 前展开 |

- prototype / restore 一级列表必须可见；详情可 `hidden: true`，但必须可达。
- 文件范围确认、存量保护、删除和全库/目录级/批量操作限制，遵循 [result-contract.md](./result-contract.md)。

---

## 三、Vue 实现与样式基线

- 使用 `<script setup>`、Composition API 与 Element Plus 语义组件；HTML 控件按等价 Element Plus 组件转换。
- DOM 事件和直接 DOM 操作改为响应式状态、Vue 事件和声明式渲染。
- 弹窗使用项目全局 `Dialog`，以 `ref` + `open()` + `defineExpose` 暴露命令式入口；尺寸口径固定下来：宽度只取 `600 / 900 / 1200 / 1400` 四档，高度由内容根节点给唯一一次 `calc(100vh - 300px)` 配 `:scroll="false"`，禁止双层滚动与页内自定义高度；细节见 checklist B-007、B-013。
- **弹窗一律垂直居中，不传 `top`**（2026-12-01 起，全仓适用）：`Dialog.vue` 内部固定 `align-center` + 自身 `margin: auto !important` 兜底，`top` prop 已从组件删除；页面与弹窗组件里**不要再写 `top="8vh"` / `top="6vh"`，也不要再传 `align-center`**（写了只会作为 attr 透传成 `--el-dialog-margin-top`）。居中必须靠 auto margin，**不能**改成 `align-items: center`：内容超过一屏时 auto margin 自动退化为贴顶、overlay 保持可滚动；`align-items: center` 会把弹窗顶部顶出视口且滚不回来。源稿里 `top: 8vh` 之类贴顶写法一律不搬。见 checklist B-014。
- 全局 `Dialog` 的 class 落在 `.el-dialog` **同一个元素**上。在 `Dialog.vue` 里给自身加样式必须写 `&.#{$elNamespace}-dialog`；写成 `.com-dialog .el-dialog` 是后代选择器，命中 0，规则静默失效。同理 `.com-dialog .el-overlay-dialog` 也是反向命中（overlay 是 `.com-dialog` 的祖先），两处历史死代码已于 2026-12-01 删除；**以后要改弹窗容器层（overlay）的样式，别再指望从 `.com-dialog` 往下选**，那层要么交给 `ElDialog` 的 `align-center`，要么用 `modal-class` 单独挂类。
- 未使用的全局组件连同首页挂载一起删除：`App.vue` 里的标签与 `import` 一并去掉；`src/types/auto-components.d.ts` 由 `unplugin-vue-components` 生成，不手改（删了也会重新长出来）。
- Tab 切换不得读取、写入或删除 URL 的 path/hash/query，不得调用 `router.push` / `router.replace`。
- 页面样式写在当前 SFC 的 `<style lang="scss" scoped>`；保留源页面使用的类名、DOM 层级和区域顺序；禁止创建或修改全局 CSS。
- **同一控件在两个页面要「一样」时，抽共享组件，不复制样式**：把形态与样式搬进同模块 `components/` 下的一个小组件（只接受数据 + 一个 `change` 事件），两个页面都挂它；被搬空的那页要顺手删掉自己那份样式块和注释掉的旧实现（如整块 `<!-- <el-button v-for …> -->`）。复制过去的那份 CSS 会在两处各自漂移。转换/还原不留注释掉的旧实现。
- 转换阶段 API 请求只能替换为 Mock 数据读取或安全空函数。逐页实现与验收见 [page-checklist.md](./page-checklist.md)。

### 列表页统一版式（2026-11-04 起，目标仓库已内置全局层）

目标仓库 `src/styles/index.scss` 的 `.list-page` 层与全局组件 `SearchForm` 已承担列表版式。**页面只挂类名，不得在页内重复声明这些间距，也不得改全局层**（全局 `.list-page .x` 特异性 0,2,0，会被页内 `.root .x[data-v]` 0,3,0 压掉，所以页内重复声明只会造成分叉）。

```html
<div class="xxx-page list-page">
  <ContentWrap class="page-body">
    <SearchForm @search="handleQuery" @reset="resetQuery">
      <el-form-item prop="kw"><SearchTypeInput v-model="queryParams.kw" label="关键字" /></el-form-item>
    </SearchForm>
    <div class="table-toolbar"><!-- 操作按钮，批量/更多放最后 --></div>
    <div class="table-inner"><el-table height="100%">…</el-table></div>
    <div class="pagination-wrap"><Pagination … /></div>
  </ContentWrap>
</div>
```

| 间距 | 数值 | 由谁给 |
| --- | --- | --- |
| 条件行 ↔ 条件行 | 12px | `SearchForm` 的 `gap: 12px 15px` |
| 搜索区 ↔ 列表区 | 40px | `SearchForm` 的 `margin-bottom` |
| 操作按钮 ↔ 表格 | 24px | `.list-page .table-toolbar` |
| 表格 ↔ 分页 | 20px | `.list-page .pagination-wrap` |
| 分页 ↔ wrap 底部 | 20px | `ContentWrap` 内边距 |
| 提示 / 汇总块 ↔ 下一块 | 24px | `.list-page .page-tip` / `.page-summary` |
| 页面 ↔ 右侧区域 | 14px | `--app-content-padding` |

- 操作行里**只有首位按钮用 `type="primary"`（实心）**，其余按钮不设 `type`、不加 `plain`，走 Element Plus 默认线条（白底灰边）；`danger` / `success` / `warning` 一类彩色按钮不落在操作行，批量删除也是默认线条。首位若是「返回 / 取消」这类退出型按钮，主按钮顺延到下一个动作按钮，不把退出染成实心。操作行**只有一个按钮时它就是首位**——「只有一个导出」「只有导入 + 导出」这类形状不是例外，首位那个要实心（第 38 轮据此修掉 3 处：`order/delivery` 两个页签的「导出订单」、`student/course-detail` 的「导入」）。入口权限用 `v-if` 挂在首位按钮上时（全仓 96 处操作行里有 82 处），无权限账号看到的首位会顺延到下一个线条按钮，这是预期形状，不要为此把第二个按钮也染成实心。
- 操作行内部顺序固定：**新增 / 创建 / 绑定类主动作 → 其他动作（同步、导入、导出）→ 批量 / 更多 → 信息元素**。「上次同步时间」一类标签、`已选中 N`、`上次更新时间` 这些**只读信息排在所有按钮之后**，不插在按钮前面，也不用 `space-between` / `margin-left: auto` 把它推到行尾——跟着按钮走，`gap: 8px` 就够。同步类按钮不占首位：它挤掉新增类动作的主按钮位是常见错排，正确做法是把新增/绑定类按钮挪到首位（首位即实心 primary）。
- 搜索条件与列表**同处一个 `ContentWrap`**，不再拆成上下两块 wrap；页面**不自带顶部描述区**（标题 + 副标题 + 头部按钮那一块），按钮一律落到 `.table-toolbar`。
- 顶部**业务提示语块**与**汇总/统计块**同样是「一张白卡里的第一个块」，不单独开 wrap（蓝湖规范页「带汇总数据或提示语块的列表页：汇总｜提示 + 普通列表页 + 统计」）：提示块写 `<div class="tip-box page-tip">`、统计块写 `<div class="stats-bar page-summary">`，紧跟其后才是 `.table-toolbar` / `<el-tabs>` / `.table-inner`。`.page-tip` 与 `.page-summary` 在全局层**只给间距**（`flex-shrink:0` + `margin-bottom:24px`），**配色、字号、边框一律沿用源页面原样**——合并容器不是重做视觉，别把源里的蓝底提示改成规范页的灰底。合并后原来撑两个 wrap 的 `gap` 与页内复制的白卡声明（背景 / radius / padding）要一并删掉。
- `SearchForm` 默认折叠：只保留能塞进首行的条件，操作条（搜索/重置/更多筛选）作为整体放不下就换到第二行；条件没超出一行时不显示「更多筛选」。页面不自己写折叠逻辑。
- **折叠测量的时机由 `live-measure` 控制，默认关闭且页面不外部设置**（2026-11-06 第 33 轮加开关、第 35 轮定口径）：默认只在「挂载 + 挂载后一帧（图标撑宽按钮）+ KeepAlive 激活 + 点『更多筛选/收起』」这四个初始化/用户动作时量一次，不挂 `ResizeObserver`/`MutationObserver`，因此拖动窗口或收起侧边栏后折叠不重算——这是默认口径的代价，不要为它单独加观察器，也不要在页面里自写重算。全仓 123 个 `SearchForm` 实例统一走默认值，**没有任何页面传这个 prop**：条件项数量会随运行时状态增减的页面（判定依据是 SearchForm 直接子级 `el-form-item` 上有没有 `v-if`/`v-show`，不是「看起来会跳」；prop 固定的子组件实例每次都是重新挂载，算静态）目前也照样默认关闭，实测出现折叠错排再按 prop 文档开启，不预先给开关。组件本体只保留一条 `measure()` 路径，加的是开关不是变体。
- 折叠允许的行数由 `collapse-rows` 控制，**默认 1**（全仓既有页面行为不变）。页面若有一个占满整行的控件（如 `style="width: 100%"` 的数据范围 / 角色切换行），传 `:collapse-rows="2"`，让条件先占满两行再收缩——否则那一整行吃掉唯一配额，其余条件会被全部藏进「更多筛选」。承接学员管理的「服务中学员 / 历史学员」就是这两例。
- 多 Tab 列表页的操作行**放在每个 Tab 自己的列表卡片里**，不放在 `<el-tabs>` 上方：子组件渲染 `<div class="table-toolbar"><slot name="toolbar"></slot> …子组件自己的按钮…</div>`，页壳用 `<template #toolbar>` 传按钮，弹窗与权限判断留在页壳，作用于当前激活的 Tab。
- 页面顶部不放文档提示条一类的通知区（源里的 `doc-alert`、指向使用文档的说明条一律不还原，对应的开关组件与环境变量也不要留）；业务态提示（表单校验说明、风险告警、空态引导）不受此条约束。
- **左右双面板（左树 / 左分组 / 左筛选栏 + 右列表）两块之间 18px**，由 `--app-panel-gap` 统一给：flex 排法在承担横向排列的那个元素上挂全局类 `panel-row`（`display:flex` + `flex-direction:row` + `gap:var(--app-panel-gap)` + `overflow:hidden` + `min-height:0`），页内不再写 `flex-direction: row` 与 `gap`；grid 排法不套这个类，只把 `gap` 写成 `var(--app-panel-gap)`。`panel-row` 既可以挂在页面根节点（与 `.list-page` 同挂，靠它在文件里排在 `.list-page` 之后覆盖纵向流），也可以挂在根节点下的内层容器上（如 `system/user` 的 `.account-layout`），内层容器自己那条 `flex: 1` 保留在页内。
- **双面板页也要一屏**（2026-11-06 第 29 轮补）：根节点 `list-page panel-row` 同挂之后，页内那条 `display:grid; grid-template-columns:280px minmax(0,1fr); min-height:calc(100vh-120px)` 要整块删掉——`min-height` 只保底不封顶，且自算的 120px 与 `--app-page-height` 的 138px 打架，一定出滚动。换成：左面板 `flex: 0 0 280px`、右面板 `flex: 1; min-width: 0`，两块各带 `min-height: 0; overflow: hidden`；卡片头与工具条 `flex-shrink: 0`；左栏那份分类列表 `min-height: 0; overflow-y: auto`（自己在卡里滚）；右栏表格包 `.table-inner` 且 `el-table` 给 `height="100%"`，分页包 `.pagination-wrap`。`.panel-row` 恒为横向，窄屏不再堆叠成单列，与既有双面板页一致。
- **双面板页的右列也是标准列表区**（2026-11-06 第 32 轮补、第 34 轮定页头口径）：右面板内部顺序与单列表页完全一致——`SearchForm` → `.table-toolbar` → `.table-inner` → `.pagination-wrap`，不允许再写页内工具条（`.xxx-toolbar` 里塞 `el-select`/`el-input` + 一个手写重置按钮，配 `padding:16px 20px; border-bottom`）。原型右栏那个页头（`panel-header`）不还原：纯说明性的副标题一律删，整块搬空后标题若只是重复左栏选中项也一起删——quick-reply 的 `reply-header`（第 34 轮）和 `ai/rag/document` 的 `document-header`（第 36 轮）都是整块删除，后者当时读的是 `queryParams.categoryName || '全部文档'`，看着像回显也照样删，因为左栏分类列表本身有选中态和「全部文档」那一项，右栏不需要复述；连带删掉只剩它一个消费者的样式（`.reply-header` / `.document-header` 高度规则 + 仅含它的 `@media` 块）与 computed（`selectedCategory`）。操作按钮从页头右侧挪进 `.table-toolbar`，权限判断（`checkPermi([...])`）跟着按钮一起搬，不能丢。搬完要删净页内那套工具条样式（容器规则 + 各控件的宽度规则 + `@media` 里的对应条目）；`SearchType*` 的宽度是组件行内样式，页内 `width` 类本来就失效，一律回到默认 220。右列的条件若只在前端过滤（接口不吃这些参数），也算「搜索条件」，同样走提交值口径，但**不靠第二份变量**：条件只定义一份（`keyword` / `selectedType`），`filtered*` 不是 computed 而是一个 `ref` + 一个 `applyXxxFilter()` 手动函数，只在「搜索」「重置」「数据加载完成」三类提交点调用（2026-11-06 第 37 轮改成这个形状，样板 `ai/quick-reply`）。`appliedXxx` 只留给真·服务端分页的页面——那里翻页、保存后刷新、外部触发的重载都要复用已提交值而不是输入框当前值，字段是承重的（现存 4 个文件：`ai/rag/permission` 的 `appliedKeyword`、`MaterialMultiPickerDialog` 的 `appliedName`、`delivery-live/tasks/detail/ScriptEditTab` 的 `appliedKeyword`、同目录 `UsersTab` 的 `appliedParams`）；要给这类页面合并成一份，前提是先把所有非搜索触发的重载路径改成「重载前清空条件」，否则未提交的值会跟着切部门/翻页悄悄生效。见 page-checklist S-014。
- **内嵌 iframe 的页面（报表、外部系统）高度只能给一次**：`IFrame.vue` 自带 `h-[calc(100vh-var(--top-tool-height)-var(--tags-view-height)-var(--app-content-padding)*2-2px)]`，这个 calc 数值上等于 `--app-page-height`；把它放进 `ContentWrap`（20px 内边距 + 1px 边框）就是被套了两遍，页面必然比一屏高 42px。写法固定为 `<div class="list-page"><ContentWrap class="page-body"><IFrame :src="src" class="!h-full" /></ContentWrap></div>`——`!h-full` 用 important 压掉组件自带高度，高度由 `.page-body` 给。`ContentWrap` 只声明 `title` / `message` 两个 prop，`:bodyStyle="{ padding: '0px' }"` 与 `!mb-0` 都是 el-card 时代的死属性，不要再写。
- **删页内 `gap` 之前先判主轴方向**：根节点是 `flex-direction: column` 时那句 `gap` 是「搜索 wrap ↔ 列表 wrap」的纵向间距，合并成单 wrap 后确实该删；根节点是横向（`row` 或没写 direction 的默认 row）时那句 `gap` 是**左右面板间距**，删了两块就贴死，必须换成 `panel-row` / `var(--app-panel-gap)` 而不是直接删。同一批删除动作还要回扫块内元素间距（如统计条 `.stat-bar`、行内控件组 `.scope-item`），它们与面板间距无关，按原值保留。
- 表格行操作列的显式 `width` 按「每行最多同时显示的按钮数 + 名称最长的三个按钮字数」计算，并向上取整到十位；与 `OverflowButtonGroup` 默认 `threshold=3` 配套（3 个平铺、4+ 才折叠「更多」）。互斥按钮、动态文案、el-table-v2 的写法差异见 [page-checklist.md](./page-checklist.md) R-009。
- 页面确实不属于该骨架（双面板工作台、卡片网格、嵌套列表、整页滚动）时，保留原排版并在页内注释写明原因，同时按标准数值就地给出所需间距；结果文档记为偏离，不强行套 `.list-page`。**但不套骨架 ≠ 不撑满一屏**：内容不足一屏时最后一张卡也要贴到视口底，写法是根节点 `min-height: var(--app-page-height)`（不用 `height`，内容超出时仍能整页滚动）+ 最后一块 `flex: 1`；块内是 grid 时补 `align-content: start`，否则 `align-content` 默认的 stretch 会把卡片行拉高变形。双面板页即使不套 `.list-page`，面板间距仍走 `panel-row` / `--app-panel-gap`。

### 列表加载态与按钮状态（2026-11-27 起）

只保留一个请求中标志 `loading`，列表相关动作一律整表遮罩，列表上方按钮弱化控制。逐条验收见 [page-checklist.md](./page-checklist.md) L-001 ~ L-009。

| 场景 | 正确做法 | 不再出现 |
|---|---|---|
| 请求中标志 | 一个 `const loading = ref(false)`，`try/finally` 复位 | `submitting` / `saving` / `statusSaving` / `sendLoading` / `batchDeleteLoading` 等语义化别名 |
| 行状态切换 | `<el-table v-loading="loading">` 整表遮罩 | `row.statusLoading` / `statusLoading[row.id]` / `UpdatingIds` 行级状态 |
| 行内控件 | 依赖表格遮罩，只保留业务自身 disabled | `:loading="loading"` / `:disabled="... \|\| loading"` |
| 批量动作 | 复用同一个 `loading` | `batchDeleteLoading` / `resendLoading` / 按动作拆开的标志 |
| 多 Tab 页面 | 共用一个 `loading` | `memberLoading` / `availableLoading` 等按 Tab 拆分的标志 |
| 列表上方按钮 | 可点击，校验放函数入口 | `:loading`、`:disabled="!selectedXxx.length"`、`:disabled="loading"` |
| 接口竞态 | 不做防抖/序号判断 | `systemQuerySequence` / `requestSequence` / `if (sequence === xxx)` |
| 上传中通知父级 | `busy` / `@busy` 保留（防抽屉关闭中断上传） | 把 `busy` 当提交别名改成 `loading` |

真实业务状态锁照旧保留：活动已结束 / 已开播 / 无数据可操作 / `checkPermi` 无权限、以及入口级 `v-if="checkPermi([...])"`。这些是业务约束，不是"未选中"或"请求中"的替代实现。

```vue
<el-table v-loading="loading" :data="list">…</el-table>
<el-dropdown @command="batchAction">…</el-dropdown>
```

```ts
const batchAction = async () => {
  if (!selectedUserIds.value.length) {
    message.warning('请先选择员工')
    return
  }
  loading.value = true
  try {
    await api.batchAction(selectedUserIds.value)
    await loadData()
  } finally {
    loading.value = false
  }
}
```

未选中时**必须给提示**，不能静默 `return`；提示用 `message.warning`（见 checklist P-001），且按钮不能被 `:disabled="!selectedXxx.length"` 拦住，否则提示不可达。跨组件 props 与本地 `loading` 撞名时入站改 `listLoading`，本地保持 `loading`。

### 初始化并行：下拉与列表（2026-12-18 起）

列表列展示依赖下拉选项（如人员、账号、渠道、阶段）时，**下拉请求与列表请求必须并行**，用 `Promise.allSettled` 收口，**禁止**写成串行「先 `await` 下拉再拉列表」；同时用 `initLoading` 控制首屏表格数据与分页总数的展示，避免列表先返回时在半透明遮罩下透出未翻译的编码/空白再跳成中文（闪烁）。

| 规则 | 说明 |
|---|---|
| 仅按需门控 | 列表/详情展示确实用下拉选项翻译时才加 `initLoading`；不依赖下拉的表格保持既有并行加载，不为凑形式延迟渲染 |
| 并行发起 | `initLoading` 初始为 `true`，`onMounted` 中 `await Promise.allSettled([loadXxx(), loadList()])`，`finally` 里置 `initLoading = false` |
| 遮罩合并 | `v-loading="loading || initLoading"`；`loading` 仍负责查询/分页/刷新，`initLoading` 只覆盖首屏初始化 |
| 数据门控 | 初始化完成前不向表格传数据：`:data="initLoading ? [] : rows"`，分页同步 `:total="initLoading ? 0 : total"` |
| 详情页门控 | 整块内容同理：内容区 `v-if="order && !initLoading"`，空态 `v-else-if="!loading && !initLoading"` |
| 具名方法 | 数组中每一项都是具名函数调用；**禁止内联** `.then(res => { xxx.value = res })` 或 `.catch(...)` 匿名块 |
| 下拉方法独立 | `const loadXxx = async () => { xxx.value = await XxxApi.getXxx() }`，内部失败不影响列表展示 |
| 不串行等待 | 请求仍并行发起（不进串行）；只是渲染等两者都返回后一次性展示，不要为消闪改成「先 await 下拉再拉列表」 |
| 展示字段 | 列表/详情展示名优先用后端回传的 `*Name` 字段（如 `saleStageName`），缺失时才用下拉选项本地映射兜底 |
| 覆盖范围 | 列表页、Tab 组件、详情页、详情弹窗同规则；弹窗内详情在 `v-loading` 容器内等下拉就绪后再渲染内容，不透出未翻译数据 |

```vue
<el-table v-loading="loading || initLoading" :data="initLoading ? [] : tableData" height="100%">…</el-table>
<Pagination :total="initLoading ? 0 : total" @pagination="loadList" />
```

```ts
const loading = ref(false)
const initLoading = ref(true)

const loadUserList = async () => {
  userList.value = await UserApi.getSimpleUserList()
}

/** 初始化 **/
onMounted(async () => {
  try {
    await Promise.allSettled([loadUserList(), loadList()])
  } finally {
    initLoading.value = false
  }
})
```

反例：

```ts
// 串行：下拉慢时整页白等（总耗时 = 下拉 + 列表），且切页时在途请求会带上新页面的 menucode
onMounted(async () => {
  loading.value = true
  try {
    userList.value = await UserApi.getSimpleUserList()
  } finally {
    await getList()
  }
})
```

```ts
// 仅靠半透明 v-loading 遮罩：loadList 的 finally 先清掉 loading，表格行先渲染，
// 下拉随后返回时单元格文字从编码变成中文，遮罩下仍能看到闪烁
onMounted(async () => {
  loading.value = true
  await Promise.allSettled([loadUserList(), loadList()])
  loading.value = false
})
```

理由：串行会让下拉接口慢时拖慢整页呈现，切到其他页面时上一个页面的在途请求还会带上新页面的 menucode；并行总耗时取两者最大值，且 `Promise.allSettled` 不因单个失败中断。`initLoading` 让「遮挡」和「渲染」解耦：下拉就绪前表格不挂数据、分页不挂总数，遮罩下不会透出任何过渡内容，下拉与列表均结束后一次性展示最终态。

### 弹层统一：全局 Drawer（2026-11-23 起）

原生的 `<el-drawer>` 一律收敛到项目全局 `Drawer` 组件，与上面的全局 `Dialog` 同构。此条是工程基线，不属于某次转换的临时适配。

| 层 | 正确做法 | 反例（禁止） |
|---|---|---|
| 全局 `Drawer` | `v-model` 受控：props `modelValue` + emits `update:modelValue`，attrs/slots/events 透传 | 做成 `defineExpose({ open, close })` 命令式组件 |
| 业务抽屉组件 | 模板 `<Drawer v-model="visible">`；内部 `open(row)` 做数据初始化 + `visible.value = true`；`defineExpose({ open })` | 在抽屉内部再调 `drawerRef.value.open()` 二次打开 |
| 引入页面 | `xxxRef.value.open(row)` | 页面直接改 `visible` 或用 prop 双向同步 |

`open` 的调用方永远是页面，抽屉内部只负责「置数据 + 置 visible」。业务侧只换标签名，模板内容、属性（size / direction / with-header / append-to-body / destroy-on-close / before-close / custom-class / class）、slot 与事件绑定原样保留；`src/components/Drawer/src/Drawer.vue` 参考实现：

```vue
<template>
  <ElDrawer
    v-bind="getBindValue"
    @update:model-value="emits('update:modelValue', $event)"
    @close="emits('close')"
    @closed="emits('closed')"
    @open="emits('open')"
    @opened="emits('opened')"
  >
    <template v-if="$slots.header" #header><slot name="header"></slot></template>
    <slot></slot>
    <template v-if="$slots.footer" #footer><slot name="footer"></slot></template>
  </ElDrawer>
</template>
<script setup lang="ts">
import { propTypes } from '@/utils/propTypes'
defineOptions({ name: 'Drawer', inheritAttrs: false })
const props = defineProps({ modelValue: propTypes.bool.def(false) })
const emits = defineEmits(['update:modelValue', 'close', 'closed', 'open', 'opened'])
const getBindValue = computed(() => ({ ...useAttrs(), ...props }))
</script>
```

`src/components/Drawer/index.ts` 只导出组件本体，不要额外导出命令式实例类型（受控模式下业务用不到，会误导后来人走回老路）。unplugin-vue-components 扫描 `src/components/**/*.vue` 自动注册为全局 `<Drawer>`，业务模板无需 import；`src/types/auto-components.d.ts` 由生成器维护，不手改。

两个必踩坑：

- **`defineEmits` 声明 `update:modelValue` 会把它从 `$attrs` 摘掉、不再随 `v-bind` 透传给 ElDrawer**，组件自身又没手动 emit，导致原生关闭按钮关了抽屉但父级 `visible` 仍是 `true`。必须显式写 `@update:model-value="emits('update:modelValue', $event)"`。验证时必须点**原生 header 关闭按钮**，不要用模板里的取消按钮设 `visible=false`（那样绕过了受控回写，测不出问题）。
- **`<slot/>` 自闭合触发 ESLint `vue/html-self-closing`**，一律写 `<slot></slot>`。`ts:check` 抓不到模板 lint 错误，只有起服务看浏览器 error overlay 能发现。

批量替换与特殊场景：

- 用脚本逐文件替换 `<el-drawer` → `<Drawer`、`</el-drawer>` → `</Drawer>`，并核对每文件开闭标签计数相等；替换后 `<el-drawer` 应为 0 处。残留的 `el-drawer` 字样只允许是渲染后的 CSS 选择器（`.el-drawer__body` / `__header` / `__footer`，属 Element Plus 内部 class）或注释，禁止替换删除。
- props 双向 + 无 `defineExpose`（如 `defineProps({show, id})` + `watch(show, v => visible = v)`）：删掉 props 和所有相关 watch，改 `open(id)` 内加载数据 + `visible=true` + `defineExpose({open})`；**父组件必须同步改**，删掉 `isShow` / `curId` 一类中间状态和 `handleOpen` / `handleClose`，收敛为 `xxxRef.value?.open(id)`，只改子组件会留下失效的 prop 绑定。
- `watch(visible)` 打开时初始化（`watch(showX, v => { if(!v) return; init() })`）：把回调体提成 `initXxx()`，在打开方法里「打开前」调用后删掉 watch；关闭清理（`watch(visible, v => { if(!v) reset() })`）迁到 `@closed="handleClosed"`。
- 监听业务数据变化的 watch（如 `watch(() => props.session.id, () => visible = false)` 切会话关抽屉）不是显隐双向，保留。命中的 `watch(visible)` 若属于 Dialog 组件（ImportDialog、ReceiverSelectDialog、MaterialPickerDialog 等）不在本次范围。
- 页面内联抽屉同样换 `<Drawer v-model>`，有 watch-visible 的按上条迁移，随页面逻辑走。
- 全库批量替换前按 [result-contract.md](./result-contract.md) 第 3 节展示影响范围和备份位置并确认；先做 1 个简单抽屉 + 1 个带 `watch(visible)` 的样板，真机验证通过再规模化，范围由用户定、不自动扩张。

### 提示条统一：全局 TipAlert（2026-12-01 起）

页面内的说明 / 提示 / 告警块一律收敛到全局组件 `src/components/TipAlert/index.vue`（`unplugin-vue-components` 自动注册，模板直接写 `<TipAlert>`）：不再出现裸 `<el-alert>`，也不再用自绘卡片（原 `StatCardV2` 已删除）。此条是工程基线，不属于某次转换的临时适配。

**默认值由组件给，调用点不重复声明**：

| 属性 | 默认 | 说明 |
|---|---|---|
| `type` | `primary` | 与已删除的 `StatCardV2` 默认档一致（原来蓝色，别收口成灰色）；要中性灰显式写 `type="info"` |
| `showIcon` | `false` | **不显示状态图标**，语义只靠底色与文字色；单个调用点需要图标才显式写 `show-icon`，不改默认值 |
| `closable` | `false` | 提示条不提供右上角关闭 |
| 下间距 | `margin-bottom:16px` | 全局 `.el-alert.tip-alert` 给 |
| 动画 | 无 | 全局关掉 `transition` 与 `.el-alert-fade-*`，不再淡入淡出 |

**调用点只写「这一次才有的东西」**，与默认值相同的属性一个都不要传：

| 不要写 | 原因 |
|---|---|
| `:closable="false"` | 就是默认值；要关闭按钮才写 |
| `type="primary"` | 就是默认值；只有 info / warning / error / success 需要写 |
| `style="margin-bottom: 16px"` | 与全局默认一致，重复声明只会让「哪来的间距」变得不可查 |
| `style="margin-top: 4px"` 一类自定义间距 | 间距统一由全局给，不在调用点微调 |
| `class="mb-4"` / `mb-12px` / `mb-20px` / `mt-8px` 等间距工具类 | 同上，间距类一律不挂 |

页面 `<style>` 里也**不准写 `.el-alert.xxx { margin-* }` 覆盖下边距**（包括 `margin-bottom: 0`）——那是「同一组件在不同页面间距不同」的源头。class 只留给布局用途（`flex: 1` / `flex-shrink: 0`），且选择器里的声明只能剩布局属性；某个 class 的规则块删到只剩 margin 时，连规则块和调用点上的 class 一起删，不留死类。

**`type` 直接复用 el-alert 自己的联合类型，组件不做任何值转换**：

```ts
import type { AlertProps } from 'element-plus'

/** 外部传什么、渲染就是什么 */
type TipAlertType = AlertProps['type'] // primary | success | info | warning | error
```

- 红用 `error`。`danger` 是 button / tag 体系的叫法，**el-alert 没有 `.el-alert--danger` 样式**，直接传会渲染成白底黑字的裸块（图标也是黑的）。组件已在类型层面不收 `danger`，写了就是编译错误——不要再用 `computed` 把它们映射成同一色兜底，错误暴露在编译期比运行期静默降级好。
- 语义分配：`primary` 强调/默认、`info` 中性说明、`success` 通过、`warning` 提醒、`error` 阻断/失败。

**内部排版一律走 el-alert 官方**：页面不写 `font-size` / `color` / `line-height` / `padding`，颜色只用 `type` 表达。提示条**默认不带图标**，文案里也不要加 emoji 当图标（`el-tag` 上的 ⚠️ 一类状态标记不受此限）。

**图标默认关；某个调用点真要开，也按普通档**：EP 对带 `description` 的 alert 会自动切 `is-big`（图标 28px + 右距 12px），比只有标题的普通档（16px + 8px）大一倍，视觉上压过正文。全局层已把它压回普通档，避免显式开图标时突然放大：

```scss
.el-alert.tip-alert { --el-alert-icon-large-size: var(--el-alert-icon-size); }
.el-alert.tip-alert .el-alert__icon.is-big { margin-right: 8px; }
```

**页面级只碰布局，且用工具类表达**：页面里**不出现 `.el-alert` 选择器**——需要占满剩余宽度 / 不被压缩时，直接把 unocss 工具类挂在组件上：`<TipAlert class="flex-1">`、`<TipAlert class="flex-shrink-0">`（`flex-1` = `1 1 0%`，与 `flex: 1` 等价）。**不要**再起 `.tip-card` / `.toolbar-hint` / `.notice` 这类名字、写 `.父级 .el-alert.xxx { flex: 1 }` 的规则块：EP 的 alert 样式按需注入、晚于 `src/styles/index.scss`，为压过它得提到 ≥0,2,0，而这正是同一组件在不同页面长出不同间距的起点。间距、配色、字号一律不改——**包括「把下边距归零」**，那同样是分叉的起点。组件删了/改过之后还要回头清死规则：调用点没了、样式块还留着的情况很常见（如 `GoodsTab` 的 `.head-card .tip-card`）。

**从自绘卡片 / StatCardV2 迁移时的属性映射**：

| 旧写法 | 新写法 |
|---|---|
| `type="primary"` 或不写 | 不写（走默认 primary） |
| `type="danger"` | `type="error"` |
| `label="…"` / `:label="…"` | 默认插槽正文（**不要**塞 `title`，title 是 16px 加粗的另一档） |
| `:accent` / `show-icon` / 自绘图标位 | 删除，提示条不再显示图标 |
| 页内 `.xxx { font-size:13px; color: … }` | 整块删除，字号颜色走官方 |

**批量替换口径**：

- 只替换标签名与属性，**不要顺手跑 Prettier 全量格式化**——一次整篇重排会让 diff 从「属性替换」变成上千行 churn，评审与回归都没法做。用脚本按标签正则替换并保留原缩进。
- 替换完逐处核对 `type` 语义，**原来蓝色的不能变成灰色**：判定不能只看「新代码有没有 `type`」，要拿 HEAD 版的 `StatCardV2` / `el-alert` 标签（含跨行属性）与工作区的 `TipAlert` 逐个对比，并把各自组件的默认值算进去（`StatCardV2` 默认 `primary`、`el-alert` 默认 `info`）。
- 验收：目标目录 `grep -c "<el-alert"` 为 0、`<StatCardV2` 为 0；浏览器里提示条**没有图标节点**（`.el-alert__icon` 不存在）、文字从内边距起排、下间距 16px、无淡入淡出；红色语义用 `error`，灰色说明用 `info`。

三个必踩坑：

- **`<slot></slot>` 不能自闭合**：写 `<slot />` 会触发 ESLint `vue/html-self-closing`，dev overlay 直接卡死整站。`ts:check` 抓不到这类模板 lint 错误，只有起服务看浏览器 error overlay 才能发现。
- **只给 `title` 的提示条会被 el-alert 当成「有描述」**：只要给它传了 default 插槽（哪怕内容为空、哪怕外面包了 `v-if`），它就按「有描述」渲染——标题从 14px 顶到 16px（若开了图标还会切 `is-big` 28px）。所以默认插槽必须写成**具名 + v-if**：`<template v-if="$slots.default" #default><slot></slot></template>`；只包一层非具名的 `<template v-if>` 拦不住，slot 对象里 `default` 依旧存在。症状是「明明只有标题，标题却比页面正文大一号」，验证时量 `.el-alert__title` 的 `fontSize`（14 / 16）。
- **删组件后要手清 `src/types/auto-components.d.ts`**：生成器不会自动删除已删组件的声明，残留声明会让类型指向不存在的文件。
- **提示条内部的标题不要自己画 `<div class="xxx-title">`**：标题走 `#title` 插槽（`<template #title>…</template>`），正文走默认插槽。自己画的标题 div 拿不到官方档位（有正文时 16px 加粗、只有标题时 14px），而且要拆掉原来那层 `<div>` 包裹——默认插槽渲染在 `<p class="el-alert__description">` 里，往里塞 `<div>` 是非法嵌套，浏览器会把 `<p>` 提前闭合。


### 二级页面统一版式（详情 / 编辑 / 配置页，2026-12-16 起）

基线来源：二级页样式原型（商品编辑 / 任务详情 / 单营期结营配置 / 接量人员配置 / 交付订单详情 / 交付课详情 六页）。目标仓库既有约 20 个详情/编辑页形态不一（双层白卡、卡内再嵌 `ContentWrap`、返回按钮两种形态），新增与改造一律按本节；逐条验收见 checklist G-001 ~ G-008。

**一页一张白卡**

- 整页只有**一个** `ContentWrap`，对应原型 `.sheet`；原型的 `.body` 变成卡内内容滚动区。原型每张表外那层 `.table-wrap`（`overflow-x:auto` 的纯滚动 div）**不还原**——`el-table` 自带横向滚动与 `fixed` 列，再包一层就是第二份滚动条 + 固定列失效的源头。
- **卡内禁止再嵌 `ContentWrap`**（`user/taskpush/detail` 的「基础信息 / 推送范围 / 预览」三块套中卡是旧形态）。原型的 section 卡（`.delivery-section` / `.task-basic` / `.lesson-panel` 等）一律降为卡内分节：`<div class="detail-section">` + `<h2>` 节标题，节与节之间 24px；节标题的灰底条一类的源样式按原样保留在节内，不再升格成卡片。
- 「主内容 + 右侧预览列」（原型 `.task-top` 的 `1fr 252px` 双列）保留为卡内两列布局，两列各自的分节仍是节标题，不是卡。

**页头块（对应原型 sticky `.page-header`）**

- 卡内第一块，三列 grid：`32px | minmax(0,1fr) | auto`，gap 12px——
  - 返回按钮：32×32 图标按钮（`ep:arrow-left`），`title` / `aria-label` 写「返回{父级页名}」；不再出现「返回列表」文字按钮和裸 `Icon` 两种旧形态混用。
  - 标题区：`h1`（18px/600）+ 状态标签（`el-tag`）+ 副标题（12px 灰，放 ID/名称一类识别信息）。
  - 操作区：右对齐 `gap: 8px`；主按钮口径与一级页操作行一致——保存/确认类排首且 `type="primary"` 实心，返回/取消/复制等退出与辅助按钮走默认线条；「实付金额」一类头部汇总（原型 `.header-summary`）放操作区尾部，右对齐，不是按钮。
- 原型 `position: sticky` **不还原**：仓库一屏口径是根节点 `height: var(--app-page-height)` + 页头 `flex-shrink: 0` + 内容区 `flex: 1; min-height: 0; overflow-y: auto`，头天然固定、只滚内容，不需要 sticky 和它的 z-index。
- **页头分隔线与内容区之间 22px**（原型 `.body { padding-top: 22px }`）由页面内容容器给 `padding-top`；页头组件自身只含 16px 下内边距 + 分隔线，不管自己的外边距——改造时最容易漏的就是这一段，漏了标题下内容直接贴分隔线。
- 页头块六个页面长得一样 → **抽共享组件**（`DetailPageHeader`，props：`title` / `subtitle` / `back-label`，slots：`status` / `actions`，emit：`back`），页内不复制页头 CSS——同控件跨页复制样式是 standards 三-60 行的既有禁令。

**返回操作**

- 跳转协议沿用 E-001 / E-002：唯一 `routeParams` 解码源 → `closeCurrent()` → `router.push(backUrl || 默认列表路径)`；**禁 `router.back()`**。
- 可编辑页（表单 / 配置类）返回前两层保护，对齐原型 `back` action 的形状：
  1. 请求 / 文件读取进行中：不跳转，`message.warning('操作处理中，请稍后再返回')`。
  2. 有未保存修改（`dirty`）：先弹「放弃未保存的修改？离开后，本页尚未保存的修改将被清除。」确认框（全局 Dialog / `ElMessageBox`，确认按钮文案「放弃修改」），确认 → 重置草稿并返回，取消 → 留在本页。
- 编辑页的「取消」**不是返回的别名**：原型 `cancel-product` 是「重置草稿、留在本页」；源同时有「取消 + 保存」时保持这个分工，离开由页头返回按钮负责。
- 原型 `beforeunload` 拦截不还原（TagsView 关签 + 上面的放弃确认已覆盖）。

**表单与校验**

- 原型 `.form-row`（112px 右对齐标签 + 内容 `max-width:520px`、wide 行 800px）映射 `el-form label-width="112px"`；单列表单控件不拉满整行卡宽，宽度上限照源。
- `.error-summary` 汇总错误块**不还原**：必填 / 长度校验走 rules 内联红字（F-001），提交失败 `await validate()` 中断并滚动到首个错误字段（`scrollToField`）。
- 保存按钮**不判断 dirty**（2026-12-16 拍板，简化逻辑，原型 `updateSaveButton` 的 `!dirty` 禁用不照搬）：常可点，仅请求进行中禁用；dirty 判断落在「取消」按钮上——`:disabled="!dirty"`，无修改时取消禁用。请求进行中用内容区 `v-loading`，按钮不再叠 `:loading`（口径同 L-006）。

**Tab 与内嵌列表**

- 原型交付课的 hash tab（`delivery-course/products` 写 `location.hash`）**不照搬**：Tab 切换不读写 URL（本节以上既有规则），只留 `el-tabs` 状态。
- 详情页内嵌列表（任务详情「任务人员」）留在卡内分节里：筛选行 → `el-table` → `Pagination` 顺序照源，不再开卡、不加滚动 wrapper；表格高度按源内容自然撑开，整页滚动交给内容区。
- **只读查看态不渲染禁用表单**：详情/查看场景下的配置类区块（如推送范围规则）按原型渲染为描述块（标签列 + 值、`dl` 两列 grid、长值换行），编辑态才用表单控件；共用组件内以 `readonly` 分支区分，名称回显优先用后端回传的 `*Names` 字段、缺失再回退本地选项映射。**边界**：原型里本来就是「禁用控件」的（如 `.range-fine` 的启用 checkbox）照源保留 disabled 控件形态，不转成「已启用/未启用」文字，也不在组件外另造一份文字行。
- **列表选中提示条（全选本页 / 已选计数）统一中性灰底**：对齐原型 `.selection-bar`——`padding:8px 12px; gap:16px; background:#f7f9fc; border:1px solid #edf0f5; radius:4px; color:#697486`，**不用 `primary-light-9` 蓝底蓝边**；条内计数文字 14px 同灰色，不自造 13px 一档。
- **概览统计指标用「标签+数字同行」而非 `el-statistic` 上下结构**：对齐原型 `.task-count`——`flex; gap:10px; align-items:baseline`，标签 12px 次要色、数字 16px/500 `tabular-nums`，三项 `grid repeat(3, minmax(0,1fr))` gap 24px；`el-statistic` 的标题在上数值在下，与原型形态不符，不要为省标签结构硬套。
- **查看态排版对齐原型时字号必须显式写**：描述块 dt/dd、规则标题、说明文字各自 14/14/12px 直接落在选择器上，靠继承会被外层（分节标题、表单、全局 14）带偏出 16px 这类跳档；配色一律用 `--el-*` token，不搬原型 hex。

---

## 四、API 与权限最小契约

- 转换/还原不得推测接口 URL、方法、入参、响应类型、菜单权限、按钮权限或权限码；不得调用真实 API，尤其不得执行真实写操作。
- `html-to-vue3` 不创建 API 文件，仅使用 Mock 或安全空函数。
- `dist-to-vue3` 仅可依据输入中可核实的证据生成接口契约类型和无真实调用的预留方法；无 URL、字段、入参或响应证据时必须写 `TODO`，不得猜测。
- 真实接口接入仅能在用户显式调用 `apifox-link`、完成契约核对并确认范围后进行；API 文件存在不构成请求授权。
- API 文件仅包含契约 `type` / `interface`、必要请求封装 import、API 方法及证据/TODO 注释。每个方法仅接受一个业务入参：GET 使用 `params`，POST/PUT/DELETE 使用 `data`，并原样透传。
- **API 文件内部只有三段，顺序固定**：① `import`；② 类型区——本文件全部 `type` / `interface` 集中在此，连同各自的文档注释和 `// ===== xxx =====` 分段注释一起上移，**不得穿插在方法之间或写在方法之后**；③ 接口方法区——`export const` 方法与其证据/TODO 注释、运行时常量（字典 code 一类）。新增契约类型只往类型区追加，不就近插在调用它的方法上面。
- **方法签名里不写匿名对象类型**：`(params: { pageNo: number; keyword?: string })` 这类内联字面量必须提取为类型区的命名 `interface`；`request.get<{ list: X[]; total: number }>` 这类内联响应同样如此，分页响应直接复用全局 `PageResult<T>`，同文件已有同形状类型直接引用不重复声明。内联写法的坏处是类型不在类型区、调用方无法复用、契约改动散落在方法体上。
- API 层不得改字段、拼请求体、做类型转换/默认值/业务校验，也不得解包、映射、格式化或补充响应；这些业务适配由调用方或页面邻近 `utils.ts` 完成。
- 接口契约类型（请求入参、响应体、行/项、字典枚举）只定义在 `src/api/{业务模块}/*.ts`（或同模块 `types.ts`），`src/views/**`、页面级 `utils.ts`、`src/types/**` 都不接受契约类型；组件仅导入使用。**豁免**：组件本地类型可以留在组件内——`interface Props` / `interface Emits` / 弹窗 `open()` 参数形状 / composable 的入参与返回类型 / `Pick`、`Omit` 派生的纯 UI 类型。判定口径是「这个类型描述的是后端契约还是前端控件的形态」，不是「这个类型在哪个目录」。
- 请求封装已处理响应/错误时，调用方直接 `await`，不重复解包或自造响应协议；同一原始接口数据只请求一次。
- 不因 API、Mock、字段或按钮存在推断权限。详细验收见 checklist E-007、E-008。
- 用户显式授权接按钮权限时，权限只挂**页面级的写操作 / 执行类入口**（新增、编辑、删除、导入、导出、开播等）。两类一律不挂：**弹窗 / 抽屉内部的按钮**（入口按钮已通过校验，内部再校验是重复）、**query 类 key**（`*:query`、`*:category-query`、`*:stat:query` 等查询/统计语义，含表格操作列的「详情 / 进度 / 历史」跳转与「管理分类」一类入口）——能看到页面即已具备查询权限，挂上去只会让搜索区、详情跳转、Tab / 区域整体凭空消失；尤其不得把 query 判断写进 `getList()`，那会让无该权限的人列表永远空白。菜单里某个 key 的唯一落点属于这两类时，按「无落点（规则排除）」写进结果文档，不硬塞。
- 例外：若某块的 query 权限是**成套设计**（如聊天工作台的 tab 可见性 + API 层按权限跳过对应端点），不拆——拆了会让门控 tab 对所有人可见并发出 403 请求；这类按偏离记录，等用户拍板。

---

## 五、路由架构与详情参数协议

- **prototype**：在 `remaining.ts` 末尾追加 `Layout` 顶级分组；多 Tab 页面组只注册一个指向入口 `index.vue` 的 child。
- **restore**：在 `restore.ts` 按业务模块定义路由；由 `remaining.ts` 在 catch-all 前展开 `...restoreRouter`。
- 仅当输入证据确认存在详情页及其跳转时，详情才作为所属模块 `Layout` 下的 `hidden: true` `detail/:params` child 创建；不凭规范补造详情页。
- 来源页将 `id`、`backUrl: route.fullPath` 和必要上下文合并为一个对象，经 `encodeRouteParam` 写入 `detail/:params`；不得使用旧查询参数返回协议。
- 编解码工具应提供失败兜底。详情页从 `route.params.params` 建立唯一 `routeParams` 解码源，其余字段均从该对象读取；不在多个位置重复解码。
- 返回时先关闭当前 TagsView，再跳转解码的 `backUrl`；缺失或非法参数时跳转明确的默认列表路径，禁止 `router.back()`。
- 编码仅用于路径参数序列化和降低可读性，**不是**加密、脱敏、防篡改、鉴权或授权措施；敏感数据不得放入路由，访问控制必须由后端负责。详细实现和验收见 checklist E-001、E-002。

---

## 六、参考页与验证

- **仅表现层参考，不替代源证据**：标准列表 `product-manage/library`、`live-manage`、`system/post`、`wecom/corp`、`order/lead`；树形 + 列表 `system/user`；多 Tab `transfer-student/undertake`、`order/refund-approval`；双面板 + 右列就是标准列表区（根节点 `list-page panel-row`，第 29/32 轮改造完）`ai/rag/document`、`ai/quick-reply`；双面板工作台（不套标准骨架，见上条偏离口径）`student/tag`、`system/role`。
- 使用 Chrome DevTools MCP 检查可导航性、404/Console Error、标题、表格、弹窗、Tab、文案和必要样式对照；逐页验收按 [page-checklist.md](./page-checklist.md)。
- 类型检查使用 `pnpm ts:check`；只对本次目录运行不带 `--fix` 的 `npx eslint --ext .ts,.vue`。
- **禁止**使用 `pnpm lint:eslint <路径>` 校验产物：该脚本会退化为全库 `--fix`。
- **类型错误用基线对比判定，不看总数增减**：改动前后各跑一次 `ts:check` 落盘，grep 本次改动文件名逐条比对。项目本身有历史类型错误时，总数不变不代表无新增；同一错误只是行号偏移（某文件删了几行）属于既有错误，只有 before 没有、after 才出现的才算引入。
- **裸挂载业务组件报 `setupContext` 是脚手架假阳性**：业务组件用了自动导入的 `useMessage` / `useRouter` / pinia store，裸 `createApp` 挂载会报 `Cannot read properties of null (reading 'setupContext')`（缺 provider 注入）。判别方法是挂载一个未改动的对照组件，报同样错即可证明与改动无关。验组件契约就挂无外部依赖的全局组件本体，验业务组件要走真实页面导航让真实 app 提供上下文。
- console 里的 `登录超时,请重新登录!`、资源 404 等若与被测交互无关，记为既有环境问题，不算改造失败；关注组件解析失败、编译错误、v-model 不回写这类真正相关的错误。未拿到真实浏览器证据的条目按结果契约标 `blocked` / `not_run`，不得标 `success`。
- 若 `src/types/auto-components.d.ts` 这类未纳入 git 的生成文件被历史脏数据写坏（混入 `*.md`、`vite.config.mts.timestamp*` 等非法标识符）导致 `ts:check` 直接报语法错误：跑检查前临时替换为最小干净声明、跑完立即还原备份；生成器管理的文件不手动清理脏条目（会与生成器冲突），在结果里如实标注为既有问题。

---

## 七、文件操作约束

- 单次写入最大 500 行或 50KB；读取超过 500 行或 100KB 的文件时必须分片。
