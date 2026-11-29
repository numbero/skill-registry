import path from 'path';
import fs from 'fs-extra';

const entryKey = (entry: string) => entry.normalize('NFC').toLowerCase();

/** Map registry IDs to single directory entries without changing skill identity. */
export function targetSkillEntries(skills: string[], aliases?: Record<string, string>): { skill: string; entryName: string }[] {
  const validEntry = (value: unknown): value is string => typeof value === 'string' && value.length > 0 &&
    value === value.trim() && !/[\\/\0]/.test(value) && value !== '.' && value !== '..';
  if (aliases !== undefined) {
    if (!aliases || typeof aliases !== 'object' || Array.isArray(aliases)) throw new Error('Target aliases must be a mapping of registry IDs to entry names.');
    for (const [id, entry] of Object.entries(aliases)) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id) || !validEntry(entry)) throw new Error(`Invalid target alias for '${id}': use a single directory entry name.`);
    }
  }
  const destinations = new Set<string>();
  return [...new Set(skills)].map(skill => {
    const entryName = aliases && Object.prototype.hasOwnProperty.call(aliases, skill) ? aliases[skill] : skill;
    if (!validEntry(entryName)) throw new Error(`Invalid skill entry name '${entryName}'.`);
    const key = entryKey(entryName);
    if (destinations.has(key)) throw new Error(`Multiple skills would use target entry '${entryName}'.`);
    destinations.add(key);
    return { skill, entryName };
  });
}

/** Resolve existing parent symlinks without creating a missing deployment directory. */
async function canonicalDirectory(directory: string): Promise<string> {
  try {
    return await fs.realpath(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const parent = path.dirname(directory);
    if (parent === directory) throw error;
    const name = path.basename(directory);
    // Match the default case-insensitive path semantics on macOS and Windows.
    const missingName = process.platform === 'darwin' || process.platform === 'win32' ? entryKey(name) : name;
    return path.join(await canonicalDirectory(parent), missingName);
  }
}

/** Reject different skills competing for the same physical entry, before any writes. */
export async function assertNoTargetEntryConflicts(deployments: {
  targetName: string;
  targetDir: string;
  entries: { skill: string; entryName: string }[];
}[]): Promise<void> {
  const directories = await Promise.all(deployments.map(deployment => deployment.entries.length
    ? canonicalDirectory(deployment.targetDir)
    : deployment.targetDir));
  const destinations = new Map<string, { targetName: string; skill: string }>();
  for (let index = 0; index < deployments.length; index++) {
    const { targetName, targetDir, entries } = deployments[index];
    for (const { skill, entryName } of entries) {
      const key = path.join(directories[index], entryKey(entryName));
      const previous = destinations.get(key);
      if (previous && previous.skill !== skill) {
        throw new Error(
          `Target entry conflict: '${previous.skill}' in target '${previous.targetName}' and ` +
          `'${skill}' in target '${targetName}' both use '${path.join(targetDir, entryName)}'.`
        );
      }
      destinations.set(key, { targetName, skill });
    }
  }
}
