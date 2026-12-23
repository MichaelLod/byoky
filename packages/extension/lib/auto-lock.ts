/**
 * How long the unlocked wallet may sit unused before it locks. The user
 * picks one of these; there is no "never", and 4 hours is the most.
 *
 * The choice sits unsigned in storage.local (it is needed before the wallet
 * is unlocked). Whatever is stored there is checked against the list on
 * every read, so a tampered value can at worst select 4 hours.
 */
export const AUTO_LOCK_CHOICES = [5, 20, 60, 240] as const;

export type AutoLockMinutes = (typeof AUTO_LOCK_CHOICES)[number];

/** What every wallet used before there was a choice. */
export const DEFAULT_AUTO_LOCK_MINUTES: AutoLockMinutes = 20;

/** Where storage.local keeps the choice, in minutes. */
export const AUTO_LOCK_KEY = 'autoLockMinutes';

export function isAutoLockChoice(value: unknown): value is AutoLockMinutes {
  return (AUTO_LOCK_CHOICES as readonly unknown[]).includes(value);
}

/** The stored choice, or the default for anything that isn't one of them. */
export function readAutoLockMinutes(stored: unknown): AutoLockMinutes {
  return isAutoLockChoice(stored) ? stored : DEFAULT_AUTO_LOCK_MINUTES;
}
