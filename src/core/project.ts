/**
 * Skill Registry - Project Management Core
 */

import path from 'path';
import fs from 'fs-extra';
import { ProjectConfig, ProjectTargetConfig, ResolvedTargetConfig } from '../types';
import {
  loadProjectConfig,
  saveProjectConfig,
  initProjectConfig,
  getProjectTargetDetails
} from '../lib/config';
import { loadGlobalConfig } from '../lib/config';
import { getSkillPath, skillExists } from '../lib/storage';
import { resolvePath } from '../lib/utils';
import { getProjectConfigPath } from '../lib/config';
import { ProjectDocument } from '../lib/project-yaml';
import { assertNoTargetEntryConflicts, targetSkillEntries } from '../lib/skill-links';

/**
 * Initialize project
 */
export async function initProject(projectDir?: string): Promise<void> {
  await initProjectConfig(projectDir);
}

/**
 * Add skill to project
 */
export async function addProjectSkill(skillName: string, projectDir?: string): Promise<void> {
  // Check if skill exists in registry
  if (!skillExists(skillName)) {
    throw new Error(
      `Skill '${skillName}' not found in registry.\n\n` +
      `To register a new skill:\n` +
      `  skill-registry skill add <source>`
    );
  }

  // Load project config
  const config = await loadProjectConfig(projectDir);

  // Check if already added
  if (config.skills.includes(skillName)) {
    throw new Error(`Skill '${skillName}' already in project.`);
  }

  // Add skill
  config.skills.push(skillName);

  // Save config
  await saveProjectConfig(config, projectDir);
}

/**
 * Remove skill from project
 */
export async function removeProjectSkill(skillName: string, projectDir?: string): Promise<void> {
  // Load project config
  const config = await loadProjectConfig(projectDir);

  // Check if skill exists
  const index = config.skills.indexOf(skillName);
  if (index === -1) {
    throw new Error(`Skill '${skillName}' not in project.`);
  }

  // Remove skill
  config.skills.splice(index, 1);

  // Save config
  await saveProjectConfig(config, projectDir);
}

/**
 * Add group to project
 */
export async function addProjectGroup(groupName: string, projectDir?: string): Promise<string[]> {
  // Load global config
  const globalConfig = await loadGlobalConfig();

  // Check if group exists
  if (!globalConfig.groups[groupName]) {
    throw new Error(`Group '${groupName}' not found.`);
  }

  // Get group skills
  const groupSkills = globalConfig.groups[groupName].skills;

  // Load project config
  const config = await loadProjectConfig(projectDir);

  // Add skills (avoid duplicates)
  const addedSkills: string[] = [];
  for (const skillName of groupSkills) {
    if (!config.skills.includes(skillName)) {
      config.skills.push(skillName);
      addedSkills.push(skillName);
    }
  }

  // Save config
  await saveProjectConfig(config, projectDir);

  return addedSkills;
}

/**
 * Add target to project
 */
export async function addProjectTarget(
  targetName: string,
  targetPath?: string,
  projectDir?: string
): Promise<void> {
  // Load global config
  const globalConfig = await loadGlobalConfig();

  // Check if target exists in global defaults
  let targetConfig = globalConfig.defaults.targets[targetName];

  if (!targetConfig) {
    // Not in global, require path
    if (!targetPath) {
      throw new Error(
        `Target '${targetName}' not found in global defaults.\n\n` +
        `Please specify a path:\n` +
        `  skill-registry project target add ${targetName} --path <path>`
      );
    }

    // Create new target config
    targetConfig = {
      path: targetPath
    };
  } else if (targetPath) {
    // Override path
    targetConfig = {
      ...targetConfig,
      path: targetPath
    };
  }

  // Load project config
  const config = await loadProjectConfig(projectDir);

  // Initialize targets if not exists
  if (!config.targets) {
    config.targets = {};
  }

  // Check if already exists
  if (config.targets[targetName] || new ProjectDocument(await fs.readFile(getProjectConfigPath(projectDir), 'utf8')).states[targetName]) {
    throw new Error(`Target '${targetName}' already in project.`);
  }

  // Add target
  config.targets[targetName] = targetConfig;

  // Save config
  await saveProjectConfig(config, projectDir);
}

/** Remove an explicit or comment-retained target, including its saved configuration. */
export async function removeProjectTarget(name: string, projectDir?: string): Promise<void> {
  const file = getProjectConfigPath(projectDir), doc = new ProjectDocument(await fs.readFile(file, 'utf8'));
  if (!doc.target(name)) throw new Error(`Target '${name}' not found in project configuration.`);
  doc.removeTarget(name);
  await fs.writeFile(file, doc.toString());
}

async function loadProjectWithTarget(targetName: string, projectDir?: string): Promise<ProjectDocument> {
  const { targets, disabled } = await getProjectTargetDetails(projectDir);
  if (!targets[targetName] && !disabled[targetName]) throw new Error(`Target '${targetName}' not found in project. Add it with "skill-registry target add ${targetName}" first.`);
  return new ProjectDocument(await fs.readFile(getProjectConfigPath(projectDir), 'utf8'));
}
async function saveTargetDocument(doc: ProjectDocument, projectDir?: string) {
  await fs.writeFile(getProjectConfigPath(projectDir), doc.toString());
}

/**
 * Append skills to a target's custom list, starting with an empty custom list.
 */
export async function addProjectTargetSkills(
  targetName: string,
  skills: string[],
  projectDir?: string
): Promise<void> {
  if (skills.length === 0) {
    throw new Error('Specify at least one skill to add.');
  }

  const document = await loadProjectWithTarget(targetName, projectDir);
  for (const skill of skills) {
    if (!skillExists(skill)) {
      throw new Error(`Skill '${skill}' not found in registry.`);
    }
  }

  const target = document.target(targetName) || {};
  const members = document.states[targetName]?.custom ? [...document.states[targetName].members] : [];
  for (const id of new Set(skills)) {
    const member = members.find(m => m.id === id);
    if (member) member.enabled = true; else members.push({ id, enabled: true });
  }
  document.setTarget(targetName, { ...target, skills: members.map(m => m.id) }, { custom: true, members });
  await saveTargetDocument(document, projectDir);
}

/**
 * Remove skills from a target's custom list, retaining an explicit empty list.
 */
export async function removeProjectTargetSkills(
  targetName: string,
  skills: string[],
  projectDir?: string
): Promise<void> {
  if (skills.length === 0) {
    throw new Error('Specify at least one skill to remove.');
  }

  const document = await loadProjectWithTarget(targetName, projectDir);
  const target = document.target(targetName) || {}, state = document.states[targetName];
  if (!state?.custom) throw new Error(`Target '${targetName}' has no custom skill list.`);
  for (const skill of skills) if (!state.members.some(m => m.id === skill)) throw new Error(`Skill '${skill}' not in target '${targetName}' custom skill list.`);
  const members = state.members.filter(m => !skills.includes(m.id));
  document.setTarget(targetName, { ...target, skills: members.map(m => m.id) }, { members });
  await saveTargetDocument(document, projectDir);
}

/**
 * Remove only the custom skill list so the target inherits project skills again.
 */
export async function clearProjectTargetSkills(targetName: string, projectDir?: string): Promise<void> {
  const document = await loadProjectWithTarget(targetName, projectDir);
  const target = document.target(targetName);
  if (!target || !document.states[targetName]?.custom) return;
  delete target.skills;
  document.setTarget(targetName, target, { custom: false, members: [] });
  await saveTargetDocument(document, projectDir);
}

/**
 * Pull skills to targets
 */
export async function pullProjectSkills(projectDir?: string): Promise<{
  pulled: string[];
  skipped: string[];
  detected: string[];
  targets: string[];
  disabled: string[];
}> {
  // Load project config
  const config = await loadProjectConfig(projectDir);

  // Get project targets (explicit ∪ auto-detected)
  const { targets, disabled, detected } = await getProjectTargetDetails(projectDir);

  if (Object.keys(targets).length === 0 && Object.keys(disabled).length === 0) {
    throw new Error('No targets configured for this project.');
  }

  const result = {
    pulled: [] as string[],
    skipped: [] as string[],
    detected,
    targets: Object.keys(targets),
    disabled: Object.keys(disabled)
  };

  // Resolve every name before creating anything, including alias collisions.
  const baseDir = projectDir || process.cwd();
  const deployments = Object.entries(targets).map(([targetName, targetConfig]) => ({
    targetName,
    targetDir: resolvePath(targetConfig.path, baseDir),
    entries: targetSkillEntries(targetConfig.skills ?? config.skills, targetConfig.aliases)
  }));
  await assertNoTargetEntryConflicts(deployments);
  for (const { targetName, targetDir, entries } of deployments) {
    for (const { skill: skillName, entryName } of entries) {
      const skillPath = getSkillPath(skillName);

      if (!fs.existsSync(skillPath)) {
        console.warn(`Warning: Skill '${skillName}' not found in registry (target '${targetName}').`);
        continue;
      }

      // Create target directory
      await fs.ensureDir(targetDir);

      // Create link path
      const linkPath = path.join(targetDir, entryName);

      // Check if already exists (single-direction pull)
      const existing = await fs.lstat(linkPath).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (existing) {
        result.skipped.push(`${skillName} → ${targetName}`);
        continue;
      }

      // Create symlink
      await fs.ensureSymlink(skillPath, linkPath);
      result.pulled.push(`${skillName} → ${targetName}`);
    }
  }

  return result;
}

/**
 * Get project info
 */
export async function getProjectInfo(projectDir?: string): Promise<{
  config: ProjectConfig;
  targets: Record<string, ResolvedTargetConfig>;
  disabled: Record<string, ProjectTargetConfig>;
  detected: string[];
}> {
  const config = await loadProjectConfig(projectDir);
  const { targets, disabled, detected } = await getProjectTargetDetails(projectDir);

  return { config, targets, disabled, detected };
}
