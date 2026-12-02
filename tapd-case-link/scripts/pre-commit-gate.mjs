#!/usr/bin/env node
/**
 * pre-commit 门禁：按本次提交改动的文件，反推受影响的本地 Playwright 用例。
 *
 * 只推导、不跑测、不关联 TAPD、不改写任何文件、不自动 git add。
 * 环境变量：
 *   E2E_HOOK_MODE=warn（默认，只推导并提示）/ check（代码改了但用例未更新时阻断）
 *   E2E_HOOK_SKIP=1（显式跳过本次推导，仅本次生效，不留痕、不算通过）
 * 由 assets/pre-commit 调用；不直接执行 git commit。
 */
import { parseArgs, need } from './lib.mjs'
import { deriveImpact, formatReport } from './derive-impact.mjs'

function main() {
  const o = parseArgs()
  const work = need(o, 'work')
  const project = o.project || process.cwd()

  if (process.env.E2E_HOOK_SKIP === '1') {
    console.log('[case-link] E2E_HOOK_SKIP=1：显式跳过本次用例影响推导（仅本次生效，不算通过）')
    process.exit(0)
  }

  const mode = process.env.E2E_HOOK_MODE === 'check' ? 'check' : 'warn'
  const report = deriveImpact(work, { project, mode })
  console.log(formatReport(report))
  if (report.verdict.status === 'block') process.exit(1)
}

try { main() } catch (e) { console.error('[case-link] ' + (e.stack || e)); process.exit(1) }
