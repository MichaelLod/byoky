import { useId } from 'react';
import {
  DEFAULT_GROUP_ID,
  PROVIDERS,
  autoRouteModelFor,
  isRetired,
  readSuggestedModel,
  sameFamily,
  type CredentialMeta,
  type Group,
  type GroupBackup,
} from '@byoky/core';
import { backupLeavesDevice, keptBackup } from '../../../lib/app-answer';
import type { AppAnswer } from '../../../lib/connect-request';
import { useKeyModels } from '../hooks/useKeyModels';

/** What the user picks to answer an app: a group, or (group '') a key and a model. */
export interface AnswerDraft {
  groupId: string;
  credentialId: string;
  model: string;
}

const nameOf = (providerId: string) => PROVIDERS[providerId]?.name ?? providerId;

/** What is chosen at first: the app's group, or the model it proposes, if there is a key for that. */
export function answerDraft(current: Group | undefined, suggestedModel: string | undefined, credentials: CredentialMeta[]): AnswerDraft {
  const groupId = current?.id ?? DEFAULT_GROUP_ID;
  const wanted = suggestedModel === undefined ? null : readSuggestedModel(suggestedModel);
  if (!wanted || (current?.providerId === wanted.providerId && current.model === wanted.model)) return { groupId, credentialId: '', model: '' };
  const keys = credentials.filter((c) => c.providerId === wanted.providerId && !isRetired(c));
  // The key its group has already, if that is one of them.
  const key = keys.find((c) => c.id === current?.credentialId) ?? keys[0];
  return key ? { groupId: '', credentialId: key.id, model: wanted.model } : { groupId, credentialId: '', model: '' };
}

/** The group the draft stands for, to work out what it does. `own`: the group a key and model would change (ownGroup). */
export function answerGroup(draft: AnswerDraft, own: Group | undefined, groups: Group[], credentials: CredentialMeta[]): Group | undefined {
  if (draft.groupId) return groups.find((g) => g.id === draft.groupId);
  const key = credentials.find((c) => c.id === draft.credentialId);
  if (!key) return undefined;
  const pick = { providerId: key.providerId, credentialId: key.id };
  return { id: 'draft', name: '', ...pick, model: draft.model.trim() || undefined, backup: own && keptBackup(own, pick), createdAt: 0 };
}

/** A backup's key, with the model or provider; null when the key is gone. */
function backupName(backup: GroupBackup, credentials: CredentialMeta[]): string | null {
  const key = backup.credentialId
    ? credentials.find((c) => c.id === backup.credentialId)
    : credentials.find((c) => c.providerId === backup.providerId);
  return key ? `${key.label} (${backup.model ?? nameOf(key.providerId)})` : null;
}

export function backupLine(backup: GroupBackup, credentials: CredentialMeta[]): string {
  return `Backup: ${backupName(backup, credentials) ?? 'its key is no longer in your wallet'}`;
}

/** What steps in when the draft's key can't answer, which may cost money or send prompts elsewhere; null if nothing does. */
export function backupNote(draft: AnswerDraft, own: Group | undefined, groups: Group[], credentials: CredentialMeta[]): string | null {
  const group = answerGroup(draft, own, groups, credentials);
  if (group?.backup) return backupLine(group.backup, credentials);
  if (draft.groupId || !group || !own?.backup || !backupLeavesDevice(own, group)) return null;
  const name = backupName(own.backup, credentials);
  return `Its backup${name ? `, ${name},` : ''} is removed, so that prompts stay on this device.`;
}

/** What to send the background, or what is still missing. null: as it is now. */
export function readAnswer(draft: AnswerDraft, current: Group | undefined, asked: string[], credentials: CredentialMeta[]): { answer: AppAnswer | null } | { missing: 'key' | 'model' } {
  if (draft.groupId) return { answer: draft.groupId === (current?.id ?? DEFAULT_GROUP_ID) ? null : { groupId: draft.groupId } };
  const key = credentials.find((c) => c.id === draft.credentialId);
  if (!key) return { missing: 'key' };
  const model = draft.model.trim();
  // Another family's app has to be told which model to use, unless routing knows one.
  const translated = asked.some((id) => id !== key.providerId && !sameFamily(id, key.providerId));
  if (!model && translated && !autoRouteModelFor(key.providerId)) return { missing: 'model' };
  return { answer: { credentialId: key.id, ...(model ? { model } : {}) } };
}

/** What a draft that can't be used yet still needs (readAnswer). */
export const MISSING_ANSWER = {
  key: 'Choose a key.',
  model: 'Choose a model: this provider has no default one.',
};

type FieldsProps = {
  draft: AnswerDraft;
  credentials: CredentialMeta[];
  onChange: (draft: AnswerDraft) => void;
};

/** The first key to offer, with no model named. */
export const firstKey = (credentials: CredentialMeta[]): AnswerDraft => ({ groupId: '', credentialId: credentials.find((c) => !isRetired(c))?.id ?? '', model: '' });

/** The key and model a group has, to change them; the first key for one that has none. */
export function groupDraft(group: Group, credentials: CredentialMeta[]): AnswerDraft {
  const keys = credentials.filter((c) => c.providerId === group.providerId && !isRetired(c));
  const key = keys.find((c) => c.id === group.credentialId) ?? keys[0];
  return key ? { groupId: '', credentialId: key.id, model: group.model ?? '' } : firstKey(credentials);
}

/** Which key and model answer an app. */
export function KeyModelFields({ draft, credentials, onChange }: FieldsProps) {
  const uid = useId();
  const keys = credentials.filter((c) => !isRetired(c));
  const key = keys.find((c) => c.id === draft.credentialId);
  const models = useKeyModels(key?.providerId ?? '', key?.id ?? '', !!key);
  const list = `${uid}-models-${key?.id ?? ''}`;
  return (
    <>
      <div className="form-group">
        <label htmlFor={`${uid}-key`}>Key</label>
        <select id={`${uid}-key`} value={draft.credentialId} onChange={(e) => onChange({ groupId: '', credentialId: e.target.value, model: '' })}>
          {keys.map((c) => <option key={c.id} value={c.id}>{c.label} · {nameOf(c.providerId)}</option>)}
        </select>
      </div>
      <div className="form-group">
        <label htmlFor={`${uid}-model`}>Model</label>
        <input
          id={`${uid}-model`}
          type="text"
          value={draft.model}
          placeholder={models[0] ? `e.g. ${models[0].id}` : ''}
          onChange={(e) => onChange({ ...draft, model: e.target.value })}
          maxLength={200}
          list={list}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
        />
        <datalist id={list}>
          {models.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
        </datalist>
      </div>
    </>
  );
}

/** What answers an app: what it asks for, a group, or a key and model. */
export function AnswerFields({ groups, ...fields }: FieldsProps & { groups: Group[] }) {
  const uid = useId();
  const { draft, credentials, onChange } = fields;
  return (
    <>
      <div className="form-group">
        <label htmlFor={`${uid}-answer`}>Answered by</label>
        <select
          id={`${uid}-answer`}
          value={draft.groupId}
          onChange={(e) => onChange(e.target.value ? { groupId: e.target.value, credentialId: '', model: '' } : firstKey(credentials))}
        >
          <option value={DEFAULT_GROUP_ID}>What the app asks for</option>
          {groups.filter((g) => g.id !== DEFAULT_GROUP_ID).map((g) => (
            <option key={g.id} value={g.id}>{g.name} · {g.model ?? nameOf(g.providerId)}</option>
          ))}
          {firstKey(credentials).credentialId && <option value="">A key and model…</option>}
        </select>
      </div>
      {!draft.groupId && <KeyModelFields {...fields} />}
    </>
  );
}
