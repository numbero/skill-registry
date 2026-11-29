const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const fs = require('fs-extra');
const yaml = require('js-yaml');
const { ProjectDocument } = require('../dist/lib/project-yaml');
const {
  getDefaultGlobalConfig,
  getProjectTargets,
  getProjectTargetDetails,
  loadGlobalConfig,
  loadProjectConfig,
  saveGlobalConfig,
  saveProjectConfig
} = require('../dist/lib/config');
const { getSkillPath } = require('../dist/lib/storage');
const {
  pullProjectSkills,
  getProjectInfo,
  addProjectTargetSkills,
  removeProjectTargetSkills,
  clearProjectTargetSkills
} = require('../dist/core/project');

let sandbox;
let bootstrap;
const originalHomedir = os.homedir;
const binary = path.resolve(__dirname, '../bin/skill-registry');

before(async () => {
  sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'skill-registry-target-skills-'));
  const isolatedHome = path.join(sandbox, 'home');
  os.homedir = () => isolatedHome;
  bootstrap = path.join(sandbox, 'isolate-home.cjs');
  await fs.writeFile(bootstrap, `require('node:os').homedir = () => ${JSON.stringify(isolatedHome)};\n`);
});

beforeEach(async () => {
  await saveGlobalConfig(getDefaultGlobalConfig());
  for (const skill of ['shared', 'review', 'codex-only']) {
    await fs.outputFile(path.join(getSkillPath(skill), 'SKILL.md'), `---\nname: ${skill}\n---\n`);
  }
});

after(async () => {
  os.homedir = originalHomedir;
  if (sandbox) await fs.remove(sandbox);
});

async function project(config, markers = []) {
  const dir = await fs.mkdtemp(path.join(sandbox, 'project-'));
  await saveProjectConfig(config, dir);
  for (const marker of markers) await fs.ensureDir(path.join(dir, marker));
  return dir;
}

// Simulate the plugin's YAML edits; the CLI has no target enable/disable mutation API.
async function writeTargetFixture(name, enabled, dir) {
  const file = path.join(dir, '.skill-registry/config.yaml');
  const doc = new ProjectDocument(await fs.readFile(file, 'utf8'));
  doc.setTarget(name, doc.target(name) || {}, { enabled });
  await fs.writeFile(file, doc.toString());
}

async function assertLink(projectDir, relativePath, skill) {
  const link = path.join(projectDir, relativePath, skill);
  assert.equal((await fs.lstat(link)).isSymbolicLink(), true);
  assert.equal(await fs.realpath(link), await fs.realpath(getSkillPath(skill)));
}

function cli(projectDir, ...args) {
  return spawnSync(process.execPath, ['--require', bootstrap, binary, ...args], {
    cwd: projectDir,
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0' }
  });
}

test('target aliases retain the original entry name across pulls and list edits', async () => {
  await fs.outputFile(path.join(getSkillPath('aihot'), 'SKILL.md'), '---\nname: aihot\n---\n');
  const dir = await project({ skills: [], targets: { workbuddy: { path: '.workbuddy/skills', skills: ['aihot'], aliases: { aihot: 'AI HOT' } } } });
  assert.deepEqual((await pullProjectSkills(dir)).pulled, ['aihot → workbuddy']);
  const entry = path.join(dir, '.workbuddy/skills/AI HOT');
  assert.equal(await fs.realpath(entry), await fs.realpath(getSkillPath('aihot')));
  assert.equal(await fs.pathExists(path.join(dir, '.workbuddy/skills/aihot')), false);
  await addProjectTargetSkills('workbuddy', ['review'], dir);
  assert.deepEqual((await loadProjectConfig(dir)).targets.workbuddy.aliases, { aihot: 'AI HOT' });
  const again = await pullProjectSkills(dir);
  assert.deepEqual(again.skipped, ['aihot → workbuddy']);
  assert.deepEqual(again.pulled, ['review → workbuddy']);
});

test('unsafe or colliding aliases fail before any target is written', async () => {
  for (const aliases of [{ review: '../escape' }, { review: '/absolute' }, { review: 'bad\\entry' }, { review: 'SAME', shared: 'same' }]) {
    const dir = await project({ skills: [], targets: {
      first: { path: 'first', skills: ['shared'] },
      second: { path: 'second', skills: ['review', 'shared'], aliases }
    } });
    await assert.rejects(pullProjectSkills(dir), /alias|entry/);
    assert.equal(await fs.pathExists(path.join(dir, 'first')), false);
    assert.equal(await fs.pathExists(path.join(dir, 'second')), false);
  }
});

test('cross-target entry collisions fail before writing any target', async () => {
  for (const [firstEntry, secondEntry, useSecondAlias] of [
    ['same-entry', 'same-entry', true],
    ['SAME', 'same', true],
    ['caf\u00e9', 'cafe\u0301', true],
    ['shared', 'shared', false]
  ]) {
    const dir = await project({ skills: [] });
    await saveProjectConfig({ skills: [], targets: {
      unrelated: { path: 'untouched', skills: ['codex-only'] },
      first: { path: 'output/skills', skills: ['review'], aliases: { review: firstEntry } },
      second: {
        path: path.resolve(dir, 'output', '..', 'output', 'skills'), skills: ['shared'],
        ...(useSecondAlias ? { aliases: { shared: secondEntry } } : {})
      }
    } }, dir);
    await assert.rejects(pullProjectSkills(dir), /Target entry conflict.*first.*second/);
    assert.equal(await fs.pathExists(path.join(dir, 'untouched')), false);
    assert.equal(await fs.pathExists(path.join(dir, 'output')), false);
  }
});

test('cross-target collisions resolve symlinked parents before creating missing directories', async () => {
  const dir = await project({ skills: [] });
  const real = path.join(dir, 'real');
  await fs.ensureDir(real);
  await fs.symlink(real, path.join(dir, 'alias'), 'dir');
  await saveProjectConfig({ skills: [], targets: {
    unrelated: { path: 'untouched', skills: ['codex-only'] },
    first: { path: 'real/new/skills', skills: ['review'], aliases: { review: 'same' } },
    second: { path: 'alias/new/skills', skills: ['shared'], aliases: { shared: 'same' } }
  } }, dir);
  await assert.rejects(pullProjectSkills(dir), /Target entry conflict.*first.*second/);
  assert.equal(await fs.pathExists(path.join(dir, 'untouched')), false);
  assert.deepEqual(await fs.readdir(real), []);
  assert.equal((await fs.lstat(path.join(dir, 'alias'))).isSymbolicLink(), true);
});

test('the same skill may share one entry across multiple targets', async () => {
  const dir = await project({ skills: [], targets: {
    first: { path: 'output/skills', skills: ['review'], aliases: { review: 'same' } },
    second: { path: 'output/skills', skills: ['review'], aliases: { review: 'same' } }
  } });
  const result = await pullProjectSkills(dir);
  assert.deepEqual(result.pulled, ['review → first']);
  assert.deepEqual(result.skipped, ['review → second']);
  assert.equal(await fs.realpath(path.join(dir, 'output/skills/same')), await fs.realpath(getSkillPath('review')));
});

test('different skills may reuse an entry name in separate target directories', async () => {
  const dir = await project({ skills: [], targets: {
    first: { path: 'one/skills', skills: ['review'], aliases: { review: 'same' } },
    second: { path: 'two/skills', skills: ['shared'], aliases: { shared: 'same' } }
  } });
  assert.deepEqual((await pullProjectSkills(dir)).pulled, ['review → first', 'shared → second']);
  assert.equal(await fs.realpath(path.join(dir, 'one/skills/same')), await fs.realpath(getSkillPath('review')));
  assert.equal(await fs.realpath(path.join(dir, 'two/skills/same')), await fs.realpath(getSkillPath('shared')));
});

test('an empty target list does not inspect or create its deployment path', async () => {
  const dir = await project({ skills: [] });
  await fs.writeFile(path.join(dir, 'file-not-directory'), 'keep');
  await saveProjectConfig({ skills: [], targets: {
    empty: { path: 'file-not-directory/skills', skills: [] }
  } }, dir);
  assert.deepEqual((await pullProjectSkills(dir)).pulled, []);
  assert.equal(await fs.readFile(path.join(dir, 'file-not-directory'), 'utf8'), 'keep');
});

test('comment-only targets serialize as an explicit empty mapping', () => {
  const doc = new ProjectDocument('skills: []\n');
  doc.setTarget('codex', {}, { enabled: false });
  const raw = doc.toString();
  assert.deepEqual(yaml.load(raw), { skills: [], targets: {} });
  assert.match(raw, /targets: \{\}/);
  assert.match(raw, /# codex: \{\}/);
  assert.equal(new ProjectDocument(raw).states.codex.enabled, false);
});

test('pull preserves a dangling user link at an aliased destination', async () => {
  const dir = await project({ skills: [], targets: { codex: { skills: ['review'], aliases: { review: 'original-name' } } } });
  const entry = path.join(dir, '.codex/skills/original-name');
  await fs.ensureDir(path.dirname(entry));
  await fs.symlink('missing-original', entry);
  assert.deepEqual((await pullProjectSkills(dir)).skipped, ['review → codex']);
  assert.equal(await fs.readlink(entry), 'missing-original');
});

test('registry IDs remain addressable when the display name differs', async () => {
  await fs.outputFile(path.join(getSkillPath('yuque-pdf-to-obsidian'), 'SKILL.md'), '---\nname: 语雀PDF转Obsidian\n---\n');
  const { getSkillByName } = require('../dist/lib/storage');
  const info = await getSkillByName('yuque-pdf-to-obsidian');
  assert.equal(info.id, 'yuque-pdf-to-obsidian');
  assert.equal(info.name, '语雀PDF转Obsidian');
  const dir = await project({ skills: [] });
  const listed = cli(dir, 'skill', 'list', '-g');
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /yuque-pdf-to-obsidian \(语雀PDF转Obsidian\)/);
});

test('legacy configuration inherits project skills through the default target', async () => {
  const dir = await project({ skills: ['shared', 'review'] });
  const result = await pullProjectSkills(dir);
  assert.deepEqual(result.pulled, ['shared → claude-code', 'review → claude-code']);
  await assertLink(dir, '.claude/skills', 'shared');
  await assertLink(dir, '.claude/skills', 'review');
  const again = await pullProjectSkills(dir);
  assert.deepEqual(again.pulled, []);
  assert.deepEqual(again.skipped, result.pulled);
});

test('overrides, empty lists, custom targets and auto-detected targets coexist', async () => {
  const dir = await project({
    skills: ['shared', 'review'],
    targets: {
      'claude-code': {},
      codex: { skills: ['codex-only'] },
      cursor: { skills: [] },
      custom: { path: 'deployed/skills', skills: ['review'] }
    }
  }, ['.windsurf', '.codex']);
  const result = await pullProjectSkills(dir);
  assert.deepEqual(result.detected, ['windsurf']);
  assert.deepEqual(result.pulled.sort(), [
    'shared → claude-code', 'review → claude-code',
    'codex-only → codex', 'review → custom',
    'shared → windsurf', 'review → windsurf'
  ].sort());
  await assertLink(dir, '.codex/skills', 'codex-only');
  await assertLink(dir, 'deployed/skills', 'review');
  assert.equal(await fs.pathExists(path.join(dir, '.codex/skills/shared')), false);
  assert.equal(await fs.pathExists(path.join(dir, '.cursor/rules')), false);
});

test('a target override works when the project default list is empty', async () => {
  const dir = await project({ skills: [], targets: { codex: { skills: ['codex-only'] } } });
  assert.deepEqual((await pullProjectSkills(dir)).pulled, ['codex-only → codex']);
  await assertLink(dir, '.codex/skills', 'codex-only');
});

test('new project skills do not leak into an overridden target', async () => {
  const config = { skills: ['shared'], targets: { codex: { skills: ['codex-only'] }, cursor: {} } };
  const dir = await project(config);
  await pullProjectSkills(dir);
  config.skills.push('review');
  await saveProjectConfig(config, dir);
  assert.deepEqual((await pullProjectSkills(dir)).pulled, ['review → cursor']);
  assert.equal(await fs.pathExists(path.join(dir, '.codex/skills/review')), false);
});

test('shrinking a target list preserves deployed links and user-created files', async () => {
  const config = { skills: ['shared'], targets: { codex: { skills: ['codex-only'] } } };
  const dir = await project(config);
  await pullProjectSkills(dir);
  await fs.outputFile(path.join(dir, '.codex/skills/local/SKILL.md'), 'User skill');
  config.targets.codex.skills = [];
  await saveProjectConfig(config, dir);
  assert.deepEqual((await pullProjectSkills(dir)).pulled, []);
  await assertLink(dir, '.codex/skills', 'codex-only');
  assert.equal(await fs.readFile(path.join(dir, '.codex/skills/local/SKILL.md'), 'utf8'), 'User skill');
});

test('project fields override presets without losing unspecified fields', async () => {
  const dir = await project({ skills: ['shared'], targets: {
    codex: { path: '.custom/skills', skills: ['review'] },
    cursor: { description: 'Project cursor', skills: [] }
  } });
  const { targets } = await getProjectTargetDetails(dir);
  assert.equal(targets.codex.path, '.custom/skills');
  assert.equal(targets.codex.description, 'OpenAI Codex CLI');
  assert.equal(targets.cursor.path, '.cursor/rules');
  assert.equal(targets.cursor.description, 'Project cursor');
  assert.deepEqual(targets.cursor.skills, []);
  assert.deepEqual(await loadGlobalConfig(), getDefaultGlobalConfig());
});

test('incremental changes to a detected target list preserve project defaults', async () => {
  const dir = await project({ skills: ['shared'] }, ['.codex']);
  await addProjectTargetSkills('codex', ['codex-only', 'codex-only'], dir);
  let config = await loadProjectConfig(dir);
  assert.deepEqual(config.skills, ['shared']);
  assert.deepEqual(config.targets.codex, { skills: ['codex-only'] });
  await addProjectTargetSkills('codex', ['review', 'codex-only'], dir);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex.skills, ['codex-only', 'review']);
  await pullProjectSkills(dir);
  await removeProjectTargetSkills('codex', ['review', 'codex-only', 'review'], dir);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex.skills, []);
  assert.deepEqual((await pullProjectSkills(dir)).pulled, []);
  await clearProjectTargetSkills('codex', dir);
  config = await loadProjectConfig(dir);
  assert.equal(Object.hasOwn(config.targets.codex, 'skills'), false);
  assert.deepEqual(config.skills, ['shared']);
  assert.deepEqual((await pullProjectSkills(dir)).pulled, ['shared → codex']);
});

test('unknown targets and missing skills fail without modifying configuration', async () => {
  const dir = await project({ skills: ['shared'], targets: { codex: {} } });
  const configPath = path.join(dir, '.skill-registry/config.yaml');
  const original = await fs.readFile(configPath, 'utf8');
  await assert.rejects(addProjectTargetSkills('unknown', ['shared'], dir), /Target 'unknown' not found/);
  await assert.rejects(clearProjectTargetSkills('unknown', dir), /Target 'unknown' not found/);
  await assert.rejects(addProjectTargetSkills('codex', ['review', 'missing'], dir), /Skill 'missing' not found/);
  assert.equal(await fs.readFile(configPath, 'utf8'), original);
});

test('removal validates the entire custom list request and can remove unregistered skills', async () => {
  const dir = await project({ skills: ['shared'], targets: { codex: {} } });
  const configPath = path.join(dir, '.skill-registry/config.yaml');
  let original = await fs.readFile(configPath, 'utf8');
  await assert.rejects(removeProjectTargetSkills('codex', ['shared'], dir), /has no custom skill list/);
  assert.equal(await fs.readFile(configPath, 'utf8'), original);

  await addProjectTargetSkills('codex', ['codex-only', 'review'], dir);
  original = await fs.readFile(configPath, 'utf8');
  await assert.rejects(removeProjectTargetSkills('codex', ['review', 'missing'], dir), /Skill 'missing' not in target/);
  assert.equal(await fs.readFile(configPath, 'utf8'), original);

  await fs.remove(getSkillPath('codex-only'));
  await removeProjectTargetSkills('codex', ['codex-only'], dir);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex.skills, ['review']);
});

test('clear removes only the skills override and is harmless when already inherited', async () => {
  const dir = await project({ skills: ['shared'], targets: { codex: {
    path: '.custom/skills', description: 'Custom Codex', skills: ['review']
  } } });
  await clearProjectTargetSkills('codex', dir);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex, {
    path: '.custom/skills', description: 'Custom Codex'
  });
  const configPath = path.join(dir, '.skill-registry/config.yaml');
  const original = await fs.readFile(configPath, 'utf8');
  await clearProjectTargetSkills('codex', dir);
  assert.equal(await fs.readFile(configPath, 'utf8'), original);
  await pullProjectSkills(dir);
  await assertLink(dir, '.custom/skills', 'shared');

  const detectedDir = await project({ skills: ['shared'] }, ['.codex']);
  await clearProjectTargetSkills('codex', detectedDir);
  assert.deepEqual(await loadProjectConfig(detectedDir), { skills: ['shared'] });
});

test('custom targets require a path before any skills are deployed', async () => {
  const dir = await project({ skills: ['shared'], targets: { codex: {}, custom: { skills: [] } } });
  await assert.rejects(pullProjectSkills(dir), /Target 'custom' has no path/);
  assert.equal(await fs.pathExists(path.join(dir, '.codex')), false);
});

test('malformed target skill lists fail before deployment instead of inheriting defaults', async () => {
  for (const skills of [null, 'shared', 42, {}, ['shared', null], [''], ['   ']]) {
    const dir = await project({ skills: ['shared'] });
    await fs.writeFile(path.join(dir, '.skill-registry/config.yaml'), yaml.dump({
      skills: ['shared'], targets: { 'claude-code': {}, codex: { skills } }
    }));
    await assert.rejects(pullProjectSkills(dir), /targets.codex.skills must be an array/);
    assert.equal(await fs.pathExists(path.join(dir, '.claude')), false);
  }
});

test('a missing skill in a YAML override warns without falling back to project defaults', async () => {
  const dir = await project({ skills: ['shared'], targets: { codex: { skills: ['missing', 'codex-only'] } } });
  const result = cli(dir, 'pull');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Skill 'missing' not found in registry \(target 'codex'\)/);
  await assertLink(dir, '.codex/skills', 'codex-only');
  assert.equal(await fs.pathExists(path.join(dir, '.codex/skills/shared')), false);
});

test('project updates include target-only skills and skip skills outside effective target lists', async () => {
  const dir = await project({ skills: [], targets: { codex: { skills: ['codex-only'] } } });
  let result = cli(dir, 'skill', 'update');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /codex-only \(not a Git repository\)/);
  assert.match(result.stdout, /0 updated, 1 skipped, 0 failed/);
  assert.doesNotMatch(result.stdout, /No skills to update|shared|review/);

  await saveProjectConfig({ skills: ['shared'], targets: { codex: { skills: [] } } }, dir);
  result = cli(dir, 'skill', 'update');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No skills to update/);
});

test('the binary configures target skills and shows effective lists across viewing commands', async () => {
  const dir = await project({ skills: ['shared'], targets: { codex: {}, 'claude-code': {} } });
  let result = cli(dir, 'target', 'codex', 'add', 'codex-only');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex.skills, ['codex-only']);

  for (const args of [['show'], ['status'], ['target', 'list']]) {
    result = cli(dir, ...args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Skills \(target override\): codex-only/);
    assert.match(result.stdout, /Skills \(project defaults\): shared/);
  }

  result = cli(dir, 'pull');
  assert.equal(result.status, 0, result.stderr);
  await assertLink(dir, '.codex/skills', 'codex-only');
  result = cli(dir, 'target', 'codex', 'add', 'review', 'shared', 'review');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex.skills, ['codex-only', 'review', 'shared']);
  result = cli(dir, 'target', 'codex', 'remove', 'codex-only', 'review', 'shared');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex.skills, []);
  assert.match(cli(dir, 'show').stdout, /Skills \(target override\): \(none\)/);
  result = cli(dir, 'pull');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await fs.pathExists(path.join(dir, '.codex/skills/shared')), false);
  await assertLink(dir, '.codex/skills', 'codex-only');

  const beforeInvalid = await loadProjectConfig(dir);
  result = cli(dir, 'target', 'codex', 'clear', 'review');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /clear action does not accept skill names/);
  result = cli(dir, 'target', 'codex', 'add', 'review', 'missing');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Skill 'missing' not found/);
  assert.deepEqual(await loadProjectConfig(dir), beforeInvalid);

  result = cli(dir, 'target', 'codex', 'clear');
  assert.equal(result.status, 0, result.stderr);
  assert.equal((await loadProjectConfig(dir)).targets.codex.skills, undefined);
  result = cli(dir, 'pull');
  assert.equal(result.status, 0, result.stderr);
  await assertLink(dir, '.codex/skills', 'shared');
  await assertLink(dir, '.codex/skills', 'codex-only');
});

test('missing actions and empty mutations report usage without changing configuration', async () => {
  const dir = await project({ skills: ['shared'], targets: { codex: { skills: ['review'] } } });
  const configPath = path.join(dir, '.skill-registry/config.yaml');
  const original = await fs.readFile(configPath, 'utf8');
  for (const args of [
    ['codex'], ['codex', 'add'], ['codex', 'remove'],
    ['codex', 'unknown'], ['codex', 'clear', 'review'],
    ['codex', 'remove', 'review', 'missing'], ['skills', 'codex', 'review']
  ]) {
    const result = cli(dir, 'target', ...args);
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.equal(await fs.readFile(configPath, 'utf8'), original);
  }
  const help = cli(dir, 'target', '--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /target <name> add <skills\.\.\.>/);
  assert.match(help.stdout, /target <name> clear/);
  assert.equal(cli(dir, 'target').status, 0);
  assert.equal(await fs.readFile(configPath, 'utf8'), original);
});

test('existing target management commands keep their meaning', async () => {
  const dir = await project({ skills: ['shared'] });
  let result = cli(dir, 'target', 'add', 'codex');
  assert.equal(result.status, 0, result.stderr);
  assert.equal((await loadProjectConfig(dir)).targets.codex.path, '.codex/skills');
  result = cli(dir, 'target', 'default', '-g', 'cursor');
  assert.equal(result.status, 0, result.stderr);
  assert.equal((await loadGlobalConfig()).settings.default_target, 'cursor');
  result = cli(dir, 'target', 'add', '-g', 'custom', '--path', '.custom/skills');
  assert.equal(result.status, 0, result.stderr);
  assert.equal((await loadGlobalConfig()).defaults.targets.custom.path, '.custom/skills');
  result = cli(dir, 'target', 'list', '-g');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Global Preset Targets/);
  result = cli(dir, 'target', 'remove', '-g', 'custom');
  assert.equal(result.status, 0, result.stderr);
  assert.equal((await loadGlobalConfig()).defaults.targets.custom, undefined);
  result = cli(dir, 'target', 'restore', '-g', 'codex');
  assert.equal(result.status, 0, result.stderr);
  result = cli(dir, 'target', 'remove', 'codex');
  assert.equal(result.status, 0, result.stderr);
  assert.equal((await loadProjectConfig(dir)).targets.codex, undefined);
});

test('target skill mutations resolve the workspace from a nested directory', async () => {
  const dir = await project({ skills: ['shared'], targets: { codex: {} } });
  const nested = path.join(dir, 'nested');
  await fs.ensureDir(nested);
  const result = cli(nested, 'target', 'codex', 'add', 'codex-only');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex.skills, ['codex-only']);
  assert.equal(await fs.pathExists(path.join(nested, '.skill-registry/config.yaml')), false);
});

test('an uncommented sparse target inherits its preset path without requiring a marker', async () => {
  const dir = await project({ skills: ['shared'] });
  await writeTargetFixture('codex', true, dir);
  assert.deepEqual(await loadProjectConfig(dir), {
    skills: ['shared'], targets: { codex: {} }
  });
  assert.deepEqual(await loadGlobalConfig(), getDefaultGlobalConfig());
  assert.equal(await fs.pathExists(path.join(dir, '.codex')), false);
  const result = await pullProjectSkills(dir);
  assert.deepEqual(result.targets, ['codex']);
  assert.deepEqual(result.pulled, ['shared → codex']);
  await assertLink(dir, '.codex/skills', 'shared');
});

test('a commented target suppresses autodetection while other targets still pull', async () => {
  const dir = await project({ skills: ['shared'] }, ['.codex', '.cursor']);
  await writeTargetFixture('codex', false, dir);
  assert.equal((await loadProjectConfig(dir)).targets.codex, undefined);
  assert.match(await fs.readFile(path.join(dir, '.skill-registry/config.yaml'), 'utf8'), /# codex: \{\}/);
  const result = await pullProjectSkills(dir);
  assert.deepEqual(result.targets, ['cursor']);
  assert.deepEqual(result.detected, ['cursor']);
  assert.deepEqual(result.disabled, ['codex']);
  await assertLink(dir, '.cursor/rules', 'shared');
  assert.equal(await fs.pathExists(path.join(dir, '.codex/skills')), false);
});

test('commenting the last detected target never activates a fallback target', async () => {
  const dir = await project({ skills: ['shared'] }, ['.codex']);
  await writeTargetFixture('codex', false, dir);
  const globalConfig = await loadGlobalConfig();
  globalConfig.settings.default_target = 'cursor';
  await saveGlobalConfig(globalConfig);
  const result = await pullProjectSkills(dir);
  assert.deepEqual(result.targets, []);
  assert.deepEqual(result.pulled, []);
  assert.deepEqual(result.disabled, ['codex']);
  const output = cli(dir, 'pull');
  assert.equal(output.status, 0, output.stderr);
  assert.match(output.stdout, /No enabled targets\. Nothing to pull/);
  assert.equal(await fs.pathExists(path.join(dir, '.claude')), false);
  assert.equal(await fs.pathExists(path.join(dir, '.cursor')), false);
  assert.equal(await fs.pathExists(path.join(dir, '.codex/skills')), false);
});

test('a commented default target is excluded before its marker directory exists', async () => {
  const dir = await project({ skills: ['shared'] });
  await writeTargetFixture('claude-code', false, dir);
  const { targets, disabled } = await getProjectTargetDetails(dir);
  assert.deepEqual(targets, {});
  assert.equal(disabled['claude-code'].path, '.claude/skills');
  assert.deepEqual((await pullProjectSkills(dir)).pulled, []);
  assert.equal(await fs.pathExists(path.join(dir, '.claude')), false);
});

test('commented metadata is preserved and CLI skill edits never uncomment the target', async () => {
  const dir = await project({ skills: ['shared'], targets: { codex: {
    path: '.custom/skills', description: 'My Codex', skills: ['codex-only']
  } } });
  await pullProjectSkills(dir);
  await writeTargetFixture('codex', false, dir);
  assert.deepEqual((await getProjectTargetDetails(dir)).disabled.codex, {
    path: '.custom/skills', description: 'My Codex', skills: ['codex-only']
  });
  await addProjectTargetSkills('codex', ['review'], dir);
  await removeProjectTargetSkills('codex', ['codex-only'], dir);
  assert.deepEqual((await getProjectTargetDetails(dir)).disabled.codex.skills, ['review']);
  await clearProjectTargetSkills('codex', dir);
  assert.deepEqual((await getProjectTargetDetails(dir)).disabled.codex, {
    path: '.custom/skills', description: 'My Codex'
  });
  assert.deepEqual((await pullProjectSkills(dir)).pulled, []);
  await assertLink(dir, '.custom/skills', 'codex-only');
  await writeTargetFixture('codex', true, dir);
  assert.deepEqual((await pullProjectSkills(dir)).pulled, ['shared → codex']);
  await assertLink(dir, '.custom/skills', 'shared');
  await assertLink(dir, '.custom/skills', 'codex-only');
});

test('commented orphan targets remain readable and active targets still require paths', async () => {
  const dir = await project({ skills: ['shared'], targets: { orphan: {} } });
  await writeTargetFixture('orphan', false, dir);
  assert.deepEqual((await pullProjectSkills(dir)).disabled, ['orphan']);
  const configPath = path.join(dir, '.skill-registry/config.yaml');
  const original = await fs.readFile(configPath, 'utf8');
  assert.equal(await fs.readFile(configPath, 'utf8'), original);
  const output = cli(dir, 'target', 'list');
  assert.equal(output.status, 0, output.stderr);
  assert.match(output.stdout, /orphan.*\(no path\).*\(disabled\)/);

  const invalidOverrideDir = await project({ skills: ['shared'], targets: {
    codex: { path: null }
  } });
  await writeTargetFixture('codex', true, invalidOverrideDir);
  await assert.rejects(pullProjectSkills(invalidOverrideDir), /Target 'codex' has no path/);
  await writeTargetFixture('codex', false, invalidOverrideDir);
  assert.equal((await getProjectTargetDetails(invalidOverrideDir)).disabled.codex.path, null);
});

test('YAML enable and enabled fields have no state, validation or migration semantics', async () => {
  for (const field of ['enable', 'enabled']) {
    for (const value of [false, true, null, 'false', 0, [], {}]) {
      const dir = await project({ skills: ['shared'], targets: { codex: {} } });
      const file = path.join(dir, '.skill-registry/config.yaml');
      const data = { skills: ['shared'], targets: { codex: { [field]: value } } };
      await fs.writeFile(file, yaml.dump(data));
      const result = await pullProjectSkills(dir);
      assert.deepEqual(result.targets, ['codex']);
      assert.deepEqual(result.disabled, []);
      assert.deepEqual((await loadProjectConfig(dir)).targets.codex[field], value);
      await saveProjectConfig(await loadProjectConfig(dir), dir);
      const saved = await fs.readFile(file, 'utf8');
      assert.deepEqual(yaml.load(saved), data);
      assert.doesNotMatch(saved, /# codex:/);
    }
  }
});

test('view commands display disabled targets while updates select only enabled targets', async () => {
  const dir = await project({ skills: ['shared'], targets: {
    codex: { skills: ['codex-only'] }, cursor: {}
  } });
  await writeTargetFixture('codex', false, dir);
  const info = await getProjectInfo(dir);
  assert.deepEqual(Object.keys(info.targets), ['cursor']);
  assert.deepEqual(Object.keys(info.disabled), ['codex']);
  assert.deepEqual(Object.keys(await getProjectTargets(dir)), ['cursor']);
  for (const args of [['show'], ['status'], ['target', 'list']]) {
    const output = cli(dir, ...args);
    assert.equal(output.status, 0, output.stderr);
    assert.match(output.stdout, /codex.*\(disabled\)/);
    assert.match(output.stdout, /cursor.*\(enabled\)/);
    assert.match(output.stdout, /Skills \(target override\): codex-only/);
  }
  const update = cli(dir, 'skill', 'update');
  assert.equal(update.status, 0, update.stderr);
  assert.match(update.stdout, /0 updated, 1 skipped, 0 failed/);
  assert.doesNotMatch(update.stdout, /codex-only/);
});

test('target enable and disable commands and the corresponding public API are removed', async () => {
  const dir = await project({ skills: ['shared'], targets: { codex: { skills: ['codex-only'] } } });
  const nested = path.join(dir, 'nested'); await fs.ensureDir(nested);
  const file = path.join(dir, '.skill-registry/config.yaml'), original = await fs.readFile(file, 'utf8');
  for (const cwd of [dir, nested]) {
    for (const args of [
      ['enable', 'codex'], ['disable', 'codex'], ['enable'], ['disable'],
      ['enable', 'unknown'], ['disable', 'unknown'], ['disable', 'codex', '-g']
    ]) {
      const output = cli(cwd, 'target', ...args);
      assert.equal(output.status, 1, JSON.stringify(args));
      assert.equal(await fs.readFile(file, 'utf8'), original);
    }
  }
  const help = cli(dir, 'target', '--help');
  assert.equal(help.status, 0, help.stderr);
  assert.doesNotMatch(help.stdout, /^\s+(?:enable|disable)\b/m);
  assert.equal(Object.hasOwn(require('../dist/core/project'), 'setProjectTargetEnabled'), false);
  assert.equal(Object.hasOwn(require('../dist/index'), 'setProjectTargetEnabled'), false);
});

test('read-only CLI commands leave comment-retained state and notes untouched', async () => {
  const dir = await project({ skills: ['shared'] });
  await writeTargetFixture('codex', false, dir);
  const file = path.join(dir, '.skill-registry/config.yaml');
  await fs.appendFile(file, '# Keep this user note\n');
  const original = await fs.readFile(file, 'utf8');
  for (const args of [['show'], ['status'], ['target', 'list'], ['pull']]) {
    const output = cli(dir, ...args);
    assert.equal(output.status, 0, output.stderr);
    assert.match(output.stdout, args[0] === 'pull' ? /No enabled targets/ : /codex.*\(disabled\)/);
    assert.equal(await fs.readFile(file, 'utf8'), original);
  }
});


test('ordinary commented targets suppress detection and preserve nested comment state across CLI writes', async () => {
  const dir = await project({ skills: ['shared'] }, ['.codex']);
  const file = path.join(dir, '.skill-registry/config.yaml');
  await fs.writeFile(file, `# Personal workspace
skills: [shared]
targets: {}
  # codex:
  #   path: .custom/skills # Keep path note
  #   custom_key: untouched
  #   # skills:
  #   #   - review
  #   #   # - codex-only
`);
  assert.deepEqual((await pullProjectSkills(dir)).targets, []);
  const config = await loadProjectConfig(dir); config.skills.push('review');
  await saveProjectConfig(config, dir);
  let doc = new ProjectDocument(await fs.readFile(file, 'utf8'));
  assert.equal(doc.states.codex.enabled, false);
  assert.equal(doc.states.codex.custom, false);
  assert.deepEqual(doc.states.codex.members, [{ id: 'review', enabled: true }, { id: 'codex-only', enabled: false }]);
  await writeTargetFixture('codex', true, dir);
  doc = new ProjectDocument(await fs.readFile(file, 'utf8'));
  assert.equal(doc.states.codex.custom, false);
  assert.equal(doc.target('codex').custom_key, 'untouched');
  assert.match(doc.original, /Personal workspace/);
  assert.match(doc.original, /Keep path note/);
  assert.doesNotMatch(doc.original, /enabled:/);
  assert.deepEqual((await getProjectTargets(dir)).codex.skills, undefined);
});

test('all custom members disabled stay an explicit empty list and restore without fallback', async () => {
  const dir = await project({ skills: ['shared'] });
  const file = path.join(dir, '.skill-registry/config.yaml');
  await fs.writeFile(file, 'skills: [shared]\ntargets:\n  codex:\n    skills: []\n      # - review\n      # - codex-only\n');
  assert.deepEqual((await pullProjectSkills(dir)).pulled, []);
  await writeTargetFixture('codex', false, dir);
  await writeTargetFixture('codex', true, dir);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex.skills, []);
  const doc = new ProjectDocument(await fs.readFile(file, 'utf8'));
  assert.deepEqual(doc.states.codex.members.map(m => m.enabled), [false, false]);
  assert.deepEqual((await pullProjectSkills(dir)).pulled, []);
});

test('ambiguous commented blocks are rejected rather than silently restored', () => {
  assert.throws(() => new ProjectDocument('skills: []\ntargets:\n  codex: {}\n  # codex: {}\n'), /Ambiguous/);
});

test('commented targets containing only a paused list can be restored and removed', async () => {
  const dir = await project({ skills: ['shared'] });
  const file = path.join(dir, '.skill-registry/config.yaml');
  await fs.writeFile(file, 'skills: [shared]\ntargets: {}\n  # codex:\n  #   # skills:\n  #   #   - review\n  #   #   # - codex-only\n');
  assert.deepEqual((await pullProjectSkills(dir)).disabled, ['codex']);
  await writeTargetFixture('codex', true, dir);
  const doc = new ProjectDocument(await fs.readFile(file, 'utf8'));
  assert.equal(doc.states.codex.custom, false);
  assert.deepEqual(doc.states.codex.members.map(m => m.enabled), [true, false]);
  await writeTargetFixture('codex', false, dir);
  assert.equal(cli(dir, 'target', 'add', 'codex').status, 1);
  assert.equal(cli(dir, 'target', 'remove', 'codex').status, 0);
  assert.equal(new ProjectDocument(await fs.readFile(file, 'utf8')).states.codex, undefined);
});

test('CLI clear is harmless for a paused list and the first add starts a new independent list', async () => {
  const dir = await project({ skills: ['shared'] });
  const file = path.join(dir, '.skill-registry/config.yaml');
  const raw = 'skills: [shared]\ntargets:\n  codex: {}\n    # skills:\n    #   - review\n    #   # - codex-only\n';
  await fs.writeFile(file, raw);
  await clearProjectTargetSkills('codex', dir);
  assert.equal(await fs.readFile(file, 'utf8'), raw);
  await addProjectTargetSkills('codex', ['codex-only'], dir);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex.skills, ['codex-only']);
});
