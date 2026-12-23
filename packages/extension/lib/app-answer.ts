import { DEFAULT_GROUP_ID, isLocalServerProvider, type Group, type GroupBackup } from '@byoky/core';
import { localToolName } from './local-tools';

/**
 * What choosing a key and a model for an app does to its group. The
 * background applies it, and the popup shows it before the user agrees.
 */

/** An app's name for its group: the tool's, or its address without the scheme. */
export function appName(origin: string): string {
  try {
    const url = new URL(origin);
    return (localToolName(url) ?? url.host).slice(0, 180) || origin.slice(0, 180);
  } catch {
    return origin.slice(0, 180);
  }
}

/** The group an app has to itself, named after it: the one such a choice changes instead of making another. */
export function ownGroup(origin: string, groups: Group[], appGroups: Record<string, string>): Group | undefined {
  if (!Object.hasOwn(appGroups, origin)) return undefined;
  return groups.find((g) => g.id !== DEFAULT_GROUP_ID && g.id === appGroups[origin]
    && g.name.replace(/ \d+$/, '') === appName(origin)
    && Object.entries(appGroups).every(([app, id]) => app === origin || id !== g.id));
}

/** Whether `group`'s backup would send elsewhere what `pick` keeps on this device. The user agreed to that for another provider at most. */
export function backupLeavesDevice(group: Group, pick: { providerId: string }): boolean {
  return !!group.backup && group.providerId !== pick.providerId
    && isLocalServerProvider(pick.providerId) && !isLocalServerProvider(group.backup.providerId);
}

/** The backup `group` still has once `pick` answers for it. */
export function keptBackup(group: Group, pick: { providerId: string; credentialId: string }): GroupBackup | undefined {
  const { backup } = group;
  // A key can't step in for itself.
  if (!backup || backup.credentialId === pick.credentialId || backupLeavesDevice(group, pick)) return undefined;
  // One without a model used the group's, which is another provider's now.
  const model = backup.model ?? (backup.providerId === group.providerId && pick.providerId !== group.providerId ? group.model : undefined);
  return model ? { ...backup, model } : backup;
}
