/** Workspace target aliases. Changing configuration never moves deployed entries. */
import path from 'path';
import fs from 'fs-extra';
import { isAlias, visit } from 'yaml';
import { ProjectConfig } from '../types';
import { getGlobalConfigPath, getProjectConfigPath, getProjectTargetDetails } from '../lib/config';
import { ProjectDocument } from '../lib/project-yaml';
import { assertNoTargetEntryConflicts, targetSkillEntries } from '../lib/skill-links';
import { skillExists } from '../lib/storage';
import { resolvePath } from '../lib/utils';

export interface ProjectTargetAliases {
  target: string;
  enabled: boolean;
  source: 'workspace' | 'global preset' | 'registry ID';
  aliases: Record<string, string>;
}

const owns = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
function validateSkillId(skill: string): void {
  targetSkillEntries([], { [skill]: skill });
}

async function loadAliasContext(targetName: string, projectDir?: string) {
  const root = path.resolve(projectDir || process.cwd());
  const file = getProjectConfigPath(root), globalFile = getGlobalConfigPath();
  const [raw, globalRaw] = await Promise.all([fs.readFile(file, 'utf8'), fs.readFile(globalFile, 'utf8')]);
  const document = new ProjectDocument(raw);
  const { targets, disabled } = await getProjectTargetDetails(root);
  const enabled = owns(targets, targetName);
  const target = enabled ? targets[targetName] : owns(disabled, targetName) ? disabled[targetName] : undefined;
  if (!target) throw new Error(`Target '${targetName}' not found in project. Add it with "skill-registry target add ${targetName}" first.`);
  const aliases = target.aliases;
  if (aliases !== undefined && (!aliases || typeof aliases !== 'object' || Array.isArray(aliases))) {
    throw new Error('Target aliases must be a mapping of registry IDs to entry names.');
  }
  const local = document.target(targetName);
  const context = {
    root, file, raw, globalFile, globalRaw, document, targets, target, targetName, enabled,
    project: document.active() as ProjectConfig,
    aliases: { ...aliases },
    source: local && owns(local, 'aliases') ? 'workspace' as const
      : aliases !== undefined ? 'global preset' as const : 'registry ID' as const
  };
  await assertCurrent(context);
  return context;
}

async function assertCurrent(context: { file: string; raw: string; globalFile: string; globalRaw: string }): Promise<void> {
  const [raw, globalRaw] = await Promise.all([fs.readFile(context.file, 'utf8'), fs.readFile(context.globalFile, 'utf8')]);
  if (raw !== context.raw || globalRaw !== context.globalRaw) {
    throw new Error('Configuration changed during the operation. Retry against the latest configuration.');
  }
}

/** Read effective mappings and their whole-field inheritance source without writing. */
export async function getProjectTargetAliases(targetName: string, projectDir?: string): Promise<ProjectTargetAliases> {
  const context = await loadAliasContext(targetName, projectDir);
  targetSkillEntries([], context.aliases);
  return { target: targetName, enabled: context.enabled, source: context.source, aliases: context.aliases };
}

/** Read one mapping, falling back to the registry ID when no mapping is configured. */
export async function getProjectTargetAlias(targetName: string, skill: string, projectDir?: string): Promise<{
  skill: string; entryName: string; source: ProjectTargetAliases['source']; configured: boolean;
}> {
  validateSkillId(skill);
  const result = await getProjectTargetAliases(targetName, projectDir);
  const configured = owns(result.aliases, skill);
  return { skill, entryName: configured ? result.aliases[skill] : skill, source: configured ? result.source : 'registry ID', configured };
}

async function saveAliases(context: Awaited<ReturnType<typeof loadAliasContext>>, aliases: Record<string, string>): Promise<void> {
  // Editing an anchored map could also change other fields referring to it.
  visit(context.document.doc, (_, node) => {
    if (isAlias(node) || (node && typeof node === 'object' && 'anchor' in node && node.anchor)) {
      throw new Error('Configuration contains YAML anchors or aliases. Edit the YAML directly to preserve shared nodes.');
    }
  });
  targetSkillEntries(context.target.skills ?? context.project.skills, aliases);
  const active = { ...context.targets };
  if (context.enabled) active[context.targetName] = { ...context.targets[context.targetName], aliases };
  await assertNoTargetEntryConflicts(Object.entries(active).map(([targetName, target]) => ({
    targetName,
    targetDir: resolvePath(target.path, context.root),
    entries: targetSkillEntries(target.skills ?? context.project.skills, target.aliases)
  })));
  const existing = context.document.target(context.targetName) || {};
  context.document.setTarget(context.targetName, { ...existing, aliases });
  const after = context.document.toString();
  await assertCurrent(context);
  await fs.writeFile(context.file, after);
}

/** Upsert one mapping, copying effective mappings when creating a workspace override. */
export async function setProjectTargetAlias(targetName: string, skill: string, entryName: string, projectDir?: string): Promise<boolean> {
  targetSkillEntries([], { [skill]: entryName });
  const context = await loadAliasContext(targetName, projectDir);
  if (!skillExists(skill)) throw new Error(`Skill '${skill}' not found in registry.`);
  const aliases = { ...context.aliases, [skill]: entryName };
  targetSkillEntries([], aliases);
  if (owns(context.aliases, skill) && context.aliases[skill] === entryName) return false;
  await saveAliases(context, aliases);
  return true;
}

/** Delete an effective mapping; retain {} so a preset alias cannot reappear. */
export async function removeProjectTargetAlias(targetName: string, skill: string, projectDir?: string): Promise<void> {
  validateSkillId(skill);
  const context = await loadAliasContext(targetName, projectDir);
  if (!owns(context.aliases, skill)) throw new Error(`Alias for '${skill}' not found in target '${targetName}'.`);
  const aliases = { ...context.aliases };
  delete aliases[skill];
  await saveAliases(context, aliases);
}
