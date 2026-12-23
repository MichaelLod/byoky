import { useId } from 'react';
import { PROVIDERS, autoRouteModelFor, isLocalServerProvider, modelsForProvider, type CredentialMeta, type Group, type GroupBackup } from '@byoky/core';

/** What the group editor holds of a backup. */
export interface BackupDraft {
  /** The backup key's id; empty for none. */
  credentialId: string;
  model: string;
  /** The user has read that a local group's prompts will leave the device. */
  leavesDevice: boolean;
}

const nameOf = (providerId: string) => PROVIDERS[providerId]?.name ?? providerId;

export function backupDraft(group: Group | undefined, credentials: CredentialMeta[]): BackupDraft {
  const backup = group?.backup;
  if (!backup) return { credentialId: '', model: '', leavesDevice: false };
  const credentialId = backup.credentialId ?? credentials.find((c) => c.providerId === backup.providerId && c.authMethod === 'api_key')?.id ?? '';
  // Read when it was saved, if it applied to the group then.
  return { credentialId, model: backup.model ?? '', leavesDevice: leavesDevice(group.providerId, backup.providerId) };
}

/** Why the draft can't be saved for a group on `providerId`, or the backup to save (null: none). */
export function readBackup(draft: BackupDraft, providerId: string, group: Group | undefined, credentials: CredentialMeta[]): { backup: GroupBackup | null } | { missing: 'model' | 'confirmation' } {
  if (!draft.credentialId) return { backup: null };
  const key = credentials.find((c) => c.id === draft.credentialId);
  // Deleted meanwhile: kept as it was until the user picks another.
  if (!key) return { backup: group?.backup ?? null };
  const model = draft.model.trim();
  if (!model && needsModel(key.providerId, providerId)) return { missing: 'model' };
  if (leavesDevice(providerId, key.providerId) && !draft.leavesDevice) return { missing: 'confirmation' };
  return { backup: { providerId: key.providerId, credentialId: key.id, ...(model ? { model } : {}) } };
}

/** Another provider has to be told which model to use, unless routing knows one for it. */
const needsModel = (backupProvider: string, providerId: string) => backupProvider !== providerId && !autoRouteModelFor(backupProvider);
const leavesDevice = (providerId: string, backupProvider: string) => isLocalServerProvider(providerId) && !isLocalServerProvider(backupProvider);

/** The part of the group editor that picks what serves requests the group's own key can't. */
export function BackupFields({ providerId, credentialId, model, credentials, draft, onChange }: {
  providerId: string;
  /** The group's own model; empty for the one the app asks for. */
  model: string;
  /** The group's own key; empty for any of the provider's. */
  credentialId: string;
  credentials: CredentialMeta[];
  draft: BackupDraft;
  onChange: (draft: BackupDraft) => void;
}) {
  const uid = useId();
  const own = credentials.filter((c) => c.providerId === providerId);
  const ownKey = own.find((c) => c.id === credentialId) ?? own[0];
  if (ownKey?.authMethod === 'oauth') {
    return <p className="card-subtitle" style={{ marginBottom: '12px' }}>A group on a Claude setup token can&rsquo;t have a backup. Backups work between API keys.</p>;
  }
  // The same provider's keys first: their answers are the most alike.
  const keys = credentials
    .filter((c) => c.authMethod === 'api_key' && c.id !== credentialId)
    .sort((a, b) => Number(b.providerId === providerId) - Number(a.providerId === providerId));
  const key = keys.find((c) => c.id === draft.credentialId);
  const gone = !!draft.credentialId && !credentials.some((c) => c.id === draft.credentialId);
  const required = !!key && needsModel(key.providerId, providerId);
  // What routing takes without one (core's resolveBackupRoute).
  const defaultModel = key && (key.providerId === providerId ? model : autoRouteModelFor(key.providerId));

  return (
    <>
      <div className="form-group">
        <label htmlFor={`${uid}-backup`}>Backup key (optional)</label>
        <select
          id={`${uid}-backup`}
          value={key || gone ? draft.credentialId : ''}
          onChange={(e) => onChange({ credentialId: e.target.value, model: '', leavesDevice: false })}
          aria-describedby={`${uid}-backup-hint`}
        >
          <option value="">No backup</option>
          {gone && <option value={draft.credentialId}>A key you have deleted</option>}
          {keys.map((c) => <option key={c.id} value={c.id}>{c.label} · {nameOf(c.providerId)}</option>)}
        </select>
        <div id={`${uid}-backup-hint`} className="card-subtitle" style={{ marginTop: '4px' }}>
          {gone
            ? 'The backup key is no longer in your wallet. Pick another one.'
            : 'Answers when the group’s own key is out of credit, over its limit or its provider is down. It costs what that key costs.'}
        </div>
      </div>
      {key && (
        <div className="form-group">
          <label htmlFor={`${uid}-backup-model`}>Backup model{required ? '' : ' (optional)'}</label>
          <input
            id={`${uid}-backup-model`}
            type="text"
            value={draft.model}
            onChange={(e) => onChange({ ...draft, model: e.target.value })}
            maxLength={200}
            list={`${uid}-backup-models`}
            aria-describedby={`${uid}-backup-model-hint`}
            aria-required={required}
          />
          <datalist id={`${uid}-backup-models`}>
            {modelsForProvider(key.providerId).map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
          </datalist>
          <div id={`${uid}-backup-model-hint`} className="card-subtitle" style={{ marginTop: '4px' }}>
            {required
              ? `${nameOf(key.providerId)} needs to know which model to use.`
              : `Leave empty for ${defaultModel || 'the model the app asks for'}.`}
          </div>
        </div>
      )}
      {key && leavesDevice(providerId, key.providerId) && (
        <label className="warning-box" style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', marginBottom: '12px' }}>
          <input type="checkbox" checked={draft.leavesDevice} onChange={(e) => onChange({ ...draft, leavesDevice: e.target.checked })} style={{ width: 'auto', marginTop: '2px' }} />
          <span>When {nameOf(providerId)} doesn&rsquo;t answer, prompts leave this device and go to {nameOf(key.providerId)}. I want that.</span>
        </label>
      )}
    </>
  );
}
