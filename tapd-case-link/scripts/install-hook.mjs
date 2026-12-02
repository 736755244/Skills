#!/usr/bin/env node
/**
 * 显式安装 git pre-commit 门禁。已有非本技能 hook 时拒绝覆盖，--force 会先备份。
 * 用法：node install-hook.mjs --project <项目根> --work <work> [--force]
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { parseArgs, readText, writeText, exists, SKILL_ROOT } from './lib.mjs'

const MARKER = 'tapd-case-link generated pre-commit'

function main() {
  const o = parseArgs()
  // realpath 消除 /tmp → /private/tmp 之类的符号链接差异，避免生成 ../../ 形式的 work 路径
  const root = fs.realpathSync(path.resolve(o.project || '.'))
  if (!o.work || o.work === true) throw new Error('缺少参数 --work')
  const workAbs = path.isAbsolute(o.work) ? path.resolve(o.work) : path.join(root, o.work)
  const relWork = path.relative(root, workAbs) || '.'

  const g = spawnSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: root, encoding: 'utf8' })
  if (g.status !== 0) throw new Error('不是 git 仓库：' + root)
  const hookDir = path.resolve(root, (g.stdout || '').trim())
  fs.mkdirSync(hookDir, { recursive: true })
  const hook = path.join(hookDir, 'pre-commit')

  if (exists(hook)) {
    const old = readText(hook)
    if (!old.includes(MARKER)) {
      if (!o.force) throw new Error('已存在非本技能的 pre-commit，拒绝覆盖：' + hook + '\n确认后可加 --force（会先备份）')
      const bak = hook + '.bak.' + Date.now()
      fs.copyFileSync(hook, bak)
      console.log('已备份原 hook → ' + bak)
    }
  }

  const tpl = readText(path.join(SKILL_ROOT, 'assets', 'pre-commit'))
  const content = tpl.replaceAll('{{SKILL_ROOT}}', SKILL_ROOT).replaceAll('{{WORK}}', relWork)
  writeText(hook, content)
  fs.chmodSync(hook, 0o755)

  console.log(JSON.stringify({
    installed: hook, work: relWork, skillRoot: SKILL_ROOT,
    scope: 'local-only：按改动文件反推受影响的本地 Playwright 用例；不跑测、不关联 TAPD',
    modes: { default: 'warn（只推导并提示）', check: 'E2E_HOOK_MODE=check（用例未随代码更新时阻断）', skip: 'E2E_HOOK_SKIP=1（仅本次生效）' },
    note: '未命中任何本地 spec 源码路径的提交直接放行；安装不等于已执行 commit'
  }, null, 2))
}

try { main() } catch (e) { console.error('✗ ' + (e.stack || e)); process.exit(1) }
