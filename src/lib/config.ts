/**
 * Skill Registry - Configuration Management
 */

import path from 'path';
import fs from 'fs-extra';
import yaml from 'js-yaml';
import os from 'os';
import { GlobalConfig, ProjectConfig, ProjectTargetConfig, ResolvedTargetConfig } from '../types';
import { clearSkillsPathCache } from './storage';
import { detectTargets } from './detect';
import { ProjectDocument } from './project-yaml';

export function getGlobalConfigPath(): string {
  return path.join(os.homedir(), '.skill-registry', 'global.yaml');
}

/**
 * Get default global config
 */
export function getDefaultGlobalConfig(): GlobalConfig {
  return {
    defaults: {
      targets: {
        'claude-code': {
          path: '.claude/skills',
          description: 'Claude Code CLI'
        },
        'claude-code-home': {
          path: '~/.claude/skills',
          description: 'Claude Code (home)'
        },
        cursor: {
          path: '.cursor/rules',
          description: 'Cursor IDE'
        },
        codex: {
          path: '.codex/skills',
          description: 'OpenAI Codex CLI'
        },
        'kiro-steering': {
          path: '.kiro/steering',
          description: 'Kiro Steering'
        },
        windsurf: {
          path: '.windsurf/rules',
          description: 'Windsurf IDE'
        },
        'agent-generic': {
          path: '.agents/skills',
          description: 'Generic Agent (.agents standard)'
        },
        qoder: {
          path: '.qoder/skills',
          description: 'Qoder AI'
        }
      }
    },
    groups: {},
    settings: {
      default_target: 'claude-code'
    }
  };
}

/**
 * Load global config
 * Throws error if not initialized
 */
export async function loadGlobalConfig(): Promise<GlobalConfig> {
  const configPath = getGlobalConfigPath();

  // Check if initialized
  if (!fs.existsSync(configPath)) {
    throw new Error(
      `Global skill-registry not initialized.\n\n` +
      `Run: skill-registry init -g\n` +
      `Or: skill-registry init -g --path <custom-path>`
    );
  }

  const content = await fs.readFile(configPath, 'utf-8');
  const config = yaml.load(content) as GlobalConfig;

  return config;
}

/**
 * Save global config
 */
export async function saveGlobalConfig(config: GlobalConfig): Promise<void> {
  const configPath = getGlobalConfigPath();

  // Ensure directory exists
  await fs.ensureDir(path.dirname(configPath));

  // Write config
  const content = yaml.dump(config, {
    indent: 2,
    lineWidth: -1
  });

  await fs.writeFile(configPath, content);

  // Clear skills path cache in case registry.path changed
  clearSkillsPathCache();
}

/**
 * Get project config path
 */
export function getProjectConfigPath(projectDir?: string): string {
  const baseDir = projectDir || process.cwd();
  return path.join(baseDir, '.skill-registry', 'config.yaml');
}

/**
 * Check if directory is a project
 */
export function isProjectDir(dir: string): boolean {
  const configPath = path.join(dir, '.skill-registry', 'config.yaml');
  return fs.existsSync(configPath);
}

function validateProjectTargets(config: ProjectConfig): void {
  for (const [name, target] of Object.entries(config.targets || {})) {
    if (target?.skills === undefined) {
      continue;
    }

    if (!Array.isArray(target.skills) || target.skills.some(
      skill => typeof skill !== 'string' || skill.trim().length === 0
    )) {
      throw new Error(`targets.${name}.skills must be an array of non-empty skill names.`);
    }
  }
}

/**
 * Load project config
 */
export async function loadProjectConfig(projectDir?: string): Promise<ProjectConfig> {
  const configPath = getProjectConfigPath(projectDir);

  if (!fs.existsSync(configPath)) {
    throw new Error('Not a skill-registry project. Run "skill-registry project init" first.');
  }

  const content = await fs.readFile(configPath, 'utf-8');
  const config = new ProjectDocument(content).active() as ProjectConfig;

  validateProjectTargets(config);

  return config;
}

/**
 * Save project config
 */
export async function saveProjectConfig(config: ProjectConfig, projectDir?: string): Promise<void> {
  validateProjectTargets(config);

  const configPath = getProjectConfigPath(projectDir);

  // Ensure directory exists
  await fs.ensureDir(path.dirname(configPath));

  const exists = await fs.pathExists(configPath);
  const original = exists ? await fs.readFile(configPath, 'utf8') : yaml.dump(config, { indent: 2, lineWidth: -1 });
  const document = new ProjectDocument(original);
  if (exists) document.update(config);
  await fs.writeFile(configPath, document.toString());
}

/**
 * Initialize project config
 */
export async function initProjectConfig(projectDir?: string): Promise<void> {
  const configPath = getProjectConfigPath(projectDir);

  // Check if already initialized
  if (fs.existsSync(configPath)) {
    throw new Error('Project already initialized.');
  }

  // Create default config
  const config: ProjectConfig = {
    skills: []
  };

  await saveProjectConfig(config, projectDir);
}

/**
 * Get project targets with detection details.
 *
 * Resolution order (union semantics):
 * 1. Explicit targets from project config.yaml (override preset fields)
 * 2. Auto-detected global preset targets (marker dirs present in project root)
 * 3. Fallback to global default_target when the union is empty
 * 4. Skip commented target blocks (including detected presets), without a second fallback
 */
export async function getProjectTargetDetails(projectDir?: string): Promise<{
  targets: Record<string, ResolvedTargetConfig>;
  disabled: Record<string, ProjectTargetConfig>;
  detected: string[];
}> {
  // Load global config
  const globalConfig = await loadGlobalConfig();

  // Check if project dir exists
  const baseDir = projectDir || process.cwd();
  if (!isProjectDir(baseDir)) {
    // Not a project, return empty
    return { targets: {}, disabled: {}, detected: [] };
  }

  // Load project config
  const projectConfig = await loadProjectConfig(projectDir);
  const explicit = projectConfig.targets || {};
  const raw = await fs.readFile(getProjectConfigPath(projectDir), 'utf8');
  const document = new ProjectDocument(raw);
  const disabled: Record<string, ProjectTargetConfig> = {};
  for (const [name, state] of Object.entries(document.states)) {
    if (!state.enabled) {
      const target: Record<string, any> = { ...globalConfig.defaults.targets[name], ...document.target(name) };
      if (!state.custom) delete target.skills;
      else target.skills = state.members.filter(m => m.enabled).map(m => m.id);
      disabled[name] = target;
    }
  }

  // Auto-detect matching global preset targets
  const detectedConfigs = detectTargets(baseDir, globalConfig.defaults.targets);

  // Explicit targets inherit preset fields even when the preset was not detected.
  const candidates: Record<string, ProjectTargetConfig> = { ...detectedConfigs };
  for (const [name, override] of Object.entries(explicit)) {
    candidates[name] = { ...globalConfig.defaults.targets[name], ...override };
  }

  if (Object.keys(candidates).length === 0 && Object.keys(disabled).length === 0) {
    // Nothing explicit and nothing detected: fall back to global default
    const defaultTargetName = globalConfig.settings.default_target;
    const defaultTarget = globalConfig.defaults.targets[defaultTargetName];

    if (defaultTarget) {
      candidates[defaultTargetName] = defaultTarget;
    }
  }

  const targets: Record<string, ResolvedTargetConfig> = {};
  for (const [name, target] of Object.entries(candidates)) {
    if (disabled[name]) continue;
    if (typeof target.path !== 'string' || target.path.trim().length === 0) {
      throw new Error(`Target '${name}' has no path. Set targets.${name}.path or add a global preset.`);
    }
    targets[name] = { ...target, path: target.path };
  }
  const detected = Object.keys(detectedConfigs).filter(name => !explicit[name] && targets[name]);

  return { targets, disabled, detected };
}

/**
 * Get project targets (explicit config ∪ auto-detected presets)
 */
export async function getProjectTargets(projectDir?: string): Promise<Record<string, ResolvedTargetConfig>> {
  const { targets } = await getProjectTargetDetails(projectDir);
  return targets;
}
