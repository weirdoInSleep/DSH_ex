import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createProjectManager } from '../src/projects.js'
import { createOrganizationStore } from '../src/store.js'

const silent = { info() {}, warn() {}, error() {} }

function tempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-org-projects-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('projects own isolated store files and survive a manager reload', (t) => {
  const rootDir = tempRoot(t)
  const manager = createProjectManager({ rootDir, logger: silent })
  const alpha = manager.createProject({
    workspaceId: 'workspace-alpha',
    workspacePath: 'F:/projects/alpha',
    workspaceTitle: 'Alpha',
    name: 'Alpha Project',
    defaultPermissionPreset: 'danger-full-access',
  })
  const beta = manager.createProject({
    workspaceId: 'workspace-beta',
    workspacePath: 'F:/projects/beta',
    workspaceTitle: 'Beta',
    name: 'Beta Project',
    defaultPermissionPreset: 'workspace-write',
  })

  assert.equal(alpha.workspaceId, 'workspace-alpha')
  assert.equal(alpha.name, 'Alpha Project')
  assert.equal(alpha.defaultPermissionPreset, 'danger-full-access')
  assert.equal(beta.defaultPermissionPreset, 'workspace-write')
  assert.notEqual(manager.fileFor('workspace-alpha'), manager.fileFor('workspace-beta'))

  const alphaStore = manager.getStore('workspace-alpha')
  const betaStore = manager.getStore('workspace-beta')
  assert.ok(alphaStore && betaStore)
  alphaStore.saveTeam({ name: 'Alpha Team' })
  betaStore.saveTeam({ name: 'Beta Team' })
  alphaStore.saveEmployee({ id: 'emp-frontend', name: 'Alpha 前端' })
  assert.equal(manager.getStore('workspace-alpha').snapshot().team.name, 'Alpha Team')
  assert.equal(manager.getStore('workspace-beta').snapshot().team.name, 'Beta Team')
  assert.notEqual(
    manager.getStore('workspace-alpha').getEmployee('emp-frontend').name,
    manager.getStore('workspace-beta').getEmployee('emp-frontend').name,
  )
  assert.equal(manager.getStore('unknown-workspace'), null)

  const reloaded = createProjectManager({ rootDir, logger: silent })
  assert.equal(reloaded.listProjects().length, 2)
  assert.equal(reloaded.getProject('workspace-alpha').name, 'Alpha Project')
  assert.equal(reloaded.getStore('workspace-alpha').snapshot().team.name, 'Alpha Team')
  assert.equal(reloaded.getStore('workspace-beta').snapshot().team.name, 'Beta Team')
})

test('project creation is idempotent and validates before writing', (t) => {
  const rootDir = tempRoot(t)
  const manager = createProjectManager({ rootDir, logger: silent })
  const first = manager.createProject({
    workspaceId: 'workspace-one',
    workspacePath: 'F:/projects/one',
    workspaceTitle: 'One',
  })
  const second = manager.createProject({
    workspaceId: 'workspace-one',
    workspacePath: 'F:/projects/one',
    workspaceTitle: 'One',
    name: 'Changed',
  })
  assert.deepEqual(second, first)
  assert.equal(manager.listProjects().length, 1)

  assert.throws(
    () => manager.createProject({
      workspaceId: 'workspace-two',
      workspacePath: 'F:/projects/two',
      workspaceTitle: 'Two',
      name: 'x'.repeat(500),
    }),
    /项目名称不能超过/,
  )
  assert.equal(manager.getProject('workspace-two'), null)
  assert.equal(fs.existsSync(manager.fileFor('workspace-two')), false)

  assert.throws(
    () => manager.createProject({ workspaceId: 'workspace-three' }),
    /需要有效的 DSH 工作区/,
  )
})

test('project metadata updates persist and reject invalid values', (t) => {
  const rootDir = tempRoot(t)
  const manager = createProjectManager({ rootDir, logger: silent })
  manager.createProject({
    workspaceId: 'workspace-one',
    workspacePath: 'F:/projects/one',
    workspaceTitle: 'One',
  })
  const updated = manager.updateProject('workspace-one', {
    name: 'Renamed Project',
    description: 'Isolated work',
    defaultPermissionPreset: 'danger-full-access',
  })
  assert.equal(updated.name, 'Renamed Project')
  assert.equal(updated.description, 'Isolated work')
  assert.equal(updated.defaultPermissionPreset, 'danger-full-access')

  assert.throws(
    () => manager.updateProject('workspace-one', { defaultPermissionPreset: 'x'.repeat(500) }),
    /DSH 权限预设不能超过/,
  )
  assert.throws(
    () => manager.updateProject('workspace-one', { name: '   ' }),
    /项目名称不能为空/,
  )
  assert.throws(() => manager.updateProject('missing', { name: 'X' }), /项目组织不存在/)
  assert.equal(
    createProjectManager({ rootDir, logger: silent }).getProject('workspace-one').name,
    'Renamed Project',
  )
})

test('legacy single-organization data migrates into the initial workspace', (t) => {
  const rootDir = tempRoot(t)
  const legacyFile = path.join(rootDir, 'data.json')
  const legacyStore = createOrganizationStore({ filePath: legacyFile, logger: silent })
  legacyStore.saveTeam({ name: 'Legacy Team' })
  legacyStore.saveEmployee({ id: 'emp-frontend', name: 'Legacy 前端' })

  const manager = createProjectManager({
    rootDir,
    initialWorkspace: { id: 'workspace-old', path: 'F:/projects/old', title: 'Old Project' },
    logger: silent,
  })
  assert.equal(manager.listProjects().length, 1)
  assert.equal(manager.getProject('workspace-old').workspacePath, 'F:/projects/old')
  assert.equal(manager.getProject('workspace-old').defaultPermissionPreset, null)
  assert.equal(manager.getStore('workspace-old').snapshot().team.name, 'Legacy Team')
  assert.equal(manager.getStore('workspace-old').getEmployee('emp-frontend').name, 'Legacy 前端')
  assert.ok(fs.existsSync(legacyFile), 'legacy file is kept as a safety copy')
  assert.ok(fs.existsSync(manager.registryFile))

  const other = createProjectManager({ rootDir, logger: silent })
  assert.equal(other.listProjects().length, 1)
  assert.equal(other.getStore('workspace-old').snapshot().team.name, 'Legacy Team')
})

test('legacy data can be adopted on the first resolved workspace', (t) => {
  const rootDir = tempRoot(t)
  const legacyStore = createOrganizationStore({
    filePath: path.join(rootDir, 'data.json'),
    logger: silent,
  })
  legacyStore.saveTeam({ name: 'Pending Legacy Team' })

  const manager = createProjectManager({ rootDir, logger: silent })
  assert.equal(manager.listProjects().length, 0)
  assert.equal(manager.adoptLegacyWorkspace({
    id: 'workspace-first',
    path: 'F:/projects/first',
    title: 'First',
  }), true)
  assert.equal(manager.getStore('workspace-first').snapshot().team.name, 'Pending Legacy Team')
  assert.equal(manager.adoptLegacyWorkspace({
    id: 'workspace-second',
    path: 'F:/projects/second',
    title: 'Second',
  }), false)
  assert.equal(manager.listProjects().length, 1)
})
