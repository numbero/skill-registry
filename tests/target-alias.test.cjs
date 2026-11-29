const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('node:test');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('fs-extra');
const {
  getDefaultGlobalConfig, getGlobalConfigPath, loadGlobalConfig,
  loadProjectConfig, saveGlobalConfig, saveProjectConfig
} = require('../dist/lib/config');
const { getSkillPath } = require('../dist/lib/storage');
const { ProjectDocument } = require('../dist/lib/project-yaml');
const { pullProjectSkills } = require('../dist/core/project');
const {
  getProjectTargetAliases, getProjectTargetAlias,
  setProjectTargetAlias, removeProjectTargetAlias
} = require('../dist/core/target-alias');

let sandbox, bootstrap;
const originalHomedir = os.homedir;
const binary = path.resolve(__dirname, '../bin/skill-registry');
const configFile = dir => path.join(dir, '.skill-registry/config.yaml');

before(async () => {
  sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'skill-registry-alias-'));
  const home = path.join(sandbox, 'home');
  os.homedir = () => home;
  bootstrap = path.join(sandbox, 'home.cjs');
  await fs.writeFile(bootstrap, `require('node:os').homedir = () => ${JSON.stringify(home)};\n`);
});
beforeEach(async () => {
  await saveGlobalConfig(getDefaultGlobalConfig());
  for (const id of ['shared', 'review', 'codex-only']) {
    await fs.outputFile(path.join(getSkillPath(id), 'SKILL.md'), `---\nname: ${id}\n---\n`);
  }
});
after(async () => {
  os.homedir = originalHomedir;
  if (sandbox) await fs.remove(sandbox);
});
async function project(config = { skills: ['shared'], targets: { codex: {} } }) {
  const dir = await fs.mkdtemp(path.join(sandbox, 'project-'));
  if (typeof config === 'string') await fs.outputFile(configFile(dir), config);
  else await saveProjectConfig(config, dir);
  return dir;
}
function cli(dir, ...args) {
  return spawnSync(process.execPath, ['--require', bootstrap, binary, ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0' }
  });
}

test('aliases can be preconfigured on detected targets without changing selection or inherited paths', async () => {
  const dir = await project({ skills: ['shared'] });
  await fs.ensureDir(path.join(dir, '.codex'));
  const globalBefore = await fs.readFile(getGlobalConfigPath(), 'utf8');
  assert.equal(await setProjectTargetAlias('codex', 'review', 'Review Space', dir), true);
  assert.deepEqual(await loadProjectConfig(dir), {
    skills: ['shared'], targets: { codex: { aliases: { review: 'Review Space' } } }
  });
  assert.deepEqual(await fs.readdir(path.join(dir, '.codex')), []);
  assert.equal(await fs.readFile(getGlobalConfigPath(), 'utf8'), globalBefore);
});

test('repeated sets preserve exact file contents and inherited mappings', async () => {
  const global = await loadGlobalConfig();
  global.defaults.targets.codex.aliases = { review: 'Global Review', shared: 'Global Shared' };
  await saveGlobalConfig(global);
  const dir = await project();
  const before = await fs.readFile(configFile(dir), 'utf8');
  assert.equal((await getProjectTargetAliases('codex', dir)).source, 'global preset');
  assert.equal(await setProjectTargetAlias('codex', 'review', 'Global Review', dir), false);
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
  await setProjectTargetAlias('codex', 'review', 'Workspace Review', dir);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex.aliases, {
    review: 'Workspace Review', shared: 'Global Shared'
  });
  await fs.appendFile(configFile(dir), '# keep exact formatting on a no-op\n');
  const saved = await fs.readFile(configFile(dir), 'utf8');
  assert.equal(await setProjectTargetAlias('codex', 'review', 'Workspace Review', dir), false);
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), saved);
  assert.equal((await getProjectTargetAliases('codex', dir)).source, 'workspace');
});

test('removing an inherited last alias keeps an empty override instead of restoring the preset', async () => {
  const global = await loadGlobalConfig(); global.defaults.targets.codex.aliases = { review: 'Global Review' };
  await saveGlobalConfig(global);
  const globalBefore = await fs.readFile(getGlobalConfigPath(), 'utf8');
  const dir = await project();
  await removeProjectTargetAlias('codex', 'review', dir);
  assert.deepEqual((await loadProjectConfig(dir)).targets.codex, { aliases: {} });
  assert.deepEqual(await getProjectTargetAlias('codex', 'review', dir), {
    skill: 'review', entryName: 'review', configured: false, source: 'registry ID'
  });
  const before = await fs.readFile(configFile(dir), 'utf8');
  await assert.rejects(removeProjectTargetAlias('codex', 'review', dir), /Alias.*not found/);
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
  assert.equal(await fs.readFile(getGlobalConfigPath(), 'utf8'), globalBefore);
});

test('alias writes preserve disabled targets, paused lists, member switches, notes and unknown fields', async () => {
  const dir = await project('# workspace note\nskills: [shared]\ntargets: {}\n  # orphan:\n  #   description: keep # target note\n  #   custom_key: keep\n  #   aliases:\n  #     review: old\n  #   # skills:\n  #   #   - shared\n  #   #   # - review\n');
  await setProjectTargetAlias('orphan', 'review', 'Review Entry', dir);
  let doc = new ProjectDocument(await fs.readFile(configFile(dir), 'utf8'));
  assert.equal(doc.states.orphan.enabled, false);
  assert.equal(doc.states.orphan.custom, false);
  assert.deepEqual(doc.states.orphan.members, [{ id: 'shared', enabled: true }, { id: 'review', enabled: false }]);
  assert.equal(doc.target('orphan').custom_key, 'keep');
  assert.deepEqual(doc.target('orphan').aliases, { review: 'Review Entry' });
  assert.match(doc.original, /workspace note/); assert.match(doc.original, /target note/);
  assert.equal((await getProjectTargetAliases('orphan', dir)).enabled, false);
  await removeProjectTargetAlias('orphan', 'review', dir);
  doc = new ProjectDocument(await fs.readFile(configFile(dir), 'utf8'));
  assert.equal(doc.states.orphan.enabled, false);
  assert.equal(doc.states.orphan.custom, false);
  assert.deepEqual(doc.target('orphan').aliases, {});
});

test('existing mappings remain queryable and removable after the registry source is gone', async () => {
  const dir = await project({ skills: [], targets: { codex: { aliases: { review: 'Review' } } } });
  await fs.remove(getSkillPath('review'));
  assert.equal((await getProjectTargetAlias('codex', 'review', dir)).entryName, 'Review');
  await removeProjectTargetAlias('codex', 'review', dir);
  assert.deepEqual((await getProjectTargetAliases('codex', dir)).aliases, {});
});

test('invalid values, unknown targets and unregistered skill IDs fail without writing', async () => {
  const dir = await project(), before = await fs.readFile(configFile(dir), 'utf8');
  for (const entry of ['', '.', '..', '../escape', '/absolute', 'bad\\entry', ' spaced ', '\0']) {
    await assert.rejects(setProjectTargetAlias('codex', 'review', entry, dir), /alias/);
    assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
  }
  await assert.rejects(setProjectTargetAlias('codex', 'unknown', 'Unknown', dir), /not found in registry/);
  for (const target of ['unknown', 'constructor', 'cursor']) {
    await assert.rejects(setProjectTargetAlias(target, 'review', 'Review', dir), /Target.*not found/);
    await assert.rejects(getProjectTargetAliases(target, dir), /Target.*not found/);
  }
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
});

test('set and remove reject within-target conflicts before saving or deploying', async () => {
  const dir = await project({ skills: ['review', 'shared'], targets: { codex: {} } });
  let before = await fs.readFile(configFile(dir), 'utf8');
  await assert.rejects(setProjectTargetAlias('codex', 'review', 'SHARED', dir), /Multiple skills/);
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
  await saveProjectConfig({ skills: ['review', 'shared'], targets: { codex: { aliases: { review: 'safe', shared: 'review' } } } }, dir);
  before = await fs.readFile(configFile(dir), 'utf8');
  await assert.rejects(removeProjectTargetAlias('codex', 'review', dir), /Multiple skills/);
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
  assert.equal(await fs.pathExists(path.join(dir, '.codex')), false);
});

test('set and remove reject cross-target destination conflicts without modifying config', async () => {
  const dir = await project({ skills: [], targets: {
    first: { path: 'output', skills: ['review'], aliases: { review: 'Review' } },
    second: { path: 'output', skills: ['shared'] }
  } });
  let before = await fs.readFile(configFile(dir), 'utf8');
  await assert.rejects(setProjectTargetAlias('second', 'shared', 'review', dir), /Target entry conflict/);
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
  await assert.rejects(setProjectTargetAlias('first', 'review', 'shared', dir), /Target entry conflict/);
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
  assert.equal(await fs.pathExists(path.join(dir, 'output')), false);
  await saveProjectConfig({ skills: [], targets: {
    first: { path: 'output', skills: ['review'], aliases: { review: 'safe' } },
    second: { path: 'output', skills: ['shared'], aliases: { shared: 'review' } }
  } }, dir);
  before = await fs.readFile(configFile(dir), 'utf8');
  await assert.rejects(removeProjectTargetAlias('first', 'review', dir), /Target entry conflict/);
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
});

test('query commands are read-only, and writes refuse shared YAML anchor nodes', async () => {
  const dir = await project('skills: [shared]\ncustom: &notes {value: keep}\ncopy: *notes\ntargets:\n  codex: {}\n');
  const before = await fs.readFile(configFile(dir), 'utf8');
  assert.deepEqual((await getProjectTargetAliases('codex', dir)).aliases, {});
  assert.equal((await getProjectTargetAlias('codex', 'review', dir)).entryName, 'review');
  await assert.rejects(setProjectTargetAlias('codex', 'review', 'Review', dir), /YAML anchors or aliases/);
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
});

test('the binary manages aliases from nested directories and preserves deployed old links', async () => {
  const dir = await project(), nested = path.join(dir, 'nested'); await fs.ensureDir(nested);
  let result = cli(nested, 'target', 'codex', 'alias', 'list');
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /No aliases configured/);
  result = cli(nested, 'target', 'codex', 'alias', 'set', 'shared', 'Shared Entry');
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /Set alias.*shared → Shared Entry/);
  assert.equal(await fs.pathExists(path.join(dir, '.codex')), false);
  const saved = await fs.readFile(configFile(dir), 'utf8');
  for (const args of [['get', 'shared'], ['list']]) {
    result = cli(nested, 'target', 'codex', 'alias', ...args);
    assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /Shared Entry.*workspace/);
    assert.equal(await fs.readFile(configFile(dir), 'utf8'), saved);
  }
  result = cli(nested, 'target', 'codex', 'alias', 'set', 'shared', 'Shared Entry');
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /Alias unchanged/);
  await pullProjectSkills(dir);
  const old = path.join(dir, '.codex/skills/Shared Entry');
  result = cli(nested, 'target', 'codex', 'alias', 'remove', 'shared');
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /Existing links are retained/);
  assert.equal((await fs.lstat(old)).isSymbolicLink(), true);
  assert.equal(await fs.pathExists(path.join(dir, '.codex/skills/shared')), false);
  await pullProjectSkills(dir);
  assert.equal((await fs.lstat(path.join(dir, '.codex/skills/shared'))).isSymbolicLink(), true);
  assert.equal((await fs.lstat(old)).isSymbolicLink(), true);
  result = cli(nested, 'target', 'codex', 'alias', 'get', 'shared');
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /No alias.*Entry name: shared \(registry ID\)/);
});

test('alias help, errors and parameter counts follow the existing target command style', async () => {
  const dir = await project(), before = await fs.readFile(configFile(dir), 'utf8');
  for (const args of [[], ['set'], ['set', 'review'], ['set', 'review', 'Name', 'extra'], ['remove'], ['remove', 'review'], ['get'], ['get', 'review', 'extra'], ['list', 'extra'], ['unknown'], ['list', '-g'], ['set', 'review', '../escape']]) {
    const result = cli(dir, 'target', 'codex', 'alias', ...args);
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
  }
  const help = cli(dir, 'target', 'codex', 'alias', '--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /target <name> alias set <skill> <entry>/);
  assert.match(help.stdout, /target <name> alias remove <skill>/);
  assert.match(help.stdout, /target <name> alias list/);
  assert.match(help.stdout, /target <name> alias get <skill>/);
  assert.equal(await fs.readFile(configFile(dir), 'utf8'), before);
});
