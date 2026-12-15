#!/usr/bin/env node
/**
 * Phase 0: install the bundled npu-rep-html skill into a temporary DSH skill
 * root layout and assert discovery shape (directory + SKILL.md frontmatter).
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const skillSrc = join(root, 'skills/npu-rep-html')

function assert(cond, message) {
  if (!cond) throw new Error(message)
}

const home = await mkdtemp(join(tmpdir(), 'dsh-home-skill-'))
const agentsSkills = join(home, 'workspace/.agents/skills')
const dshSkills = join(home, 'skills')

try {
  await mkdir(agentsSkills, { recursive: true })
  await mkdir(dshSkills, { recursive: true })
  await cp(skillSrc, join(agentsSkills, 'npu-rep-html'), { recursive: true })
  await cp(skillSrc, join(dshSkills, 'npu-rep-html'), { recursive: true })

  for (const path of [
    join(agentsSkills, 'npu-rep-html/SKILL.md'),
    join(dshSkills, 'npu-rep-html/SKILL.md'),
  ]) {
    const body = await readFile(path, 'utf8')
    assert(body.startsWith('---\n'), `${path} missing YAML frontmatter`)
    assert(/\nname:\s*npu-rep-html\n/.test(body), `${path} missing name: npu-rep-html`)
    assert(/\ndescription:\s*>/.test(body) || /\ndescription:\s*.+/.test(body), `${path} missing description`)
    assert(body.includes('npu-rep-html.mjs'), `${path} missing CLI instructions`)
  }

  // Simulate a project-root skill drop-in marker for operators.
  const marker = join(home, 'workspace/.agents/skills/npu-rep-html/.dropin-ok')
  await writeFile(marker, 'ok\n', 'utf8')

  console.log('verify-skill-dropin: ok')
  console.log(`  project skill: ${join(agentsSkills, 'npu-rep-html')}`)
  console.log(`  user dsh skill: ${join(dshSkills, 'npu-rep-html')}`)
  console.log(`  DSH_HOME example: export DSH_HOME=${home}`)
} finally {
  // Keep artifacts when DEBUG_KEEP=1 for manual inspection.
  if (process.env.DEBUG_KEEP !== '1') await rm(home, { recursive: true, force: true })
}
