import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AUTO_LOCK_CHOICES, readAutoLockMinutes, type AutoLockMinutes } from '../../../lib/auto-lock';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { useFormInUse } from '../hooks/useFormInUse';
import { lockedUntilFrom, useLockoutCountdown } from '../hooks/useLockoutCountdown';
import { useWalletStore } from '../store';
import { FormError, LockoutEndedStatus, LockoutError } from './FormError';

async function sendInternal(action: string, payload?: unknown): Promise<Record<string, unknown>> {
  return browser.runtime.sendMessage({
    type: 'BYOKY_INTERNAL',
    action,
    payload,
  }) as Promise<Record<string, unknown>>;
}

function timeLabel(minutes: AutoLockMinutes): string {
  if (minutes < 60) return `${minutes} minutes`;
  return minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
}

/**
 * How long the wallet stays open unused. The background decides which
 * change takes the wallet password (a longer time does), so another open
 * wallet view can't make this one ask for the wrong thing.
 */
export function AutoLockSetting() {
  // Null until the background has said what it is.
  const [minutes, setMinutes] = useState<AutoLockMinutes | null>(null);
  // The longer time picked, while the dialog asks for the password.
  const [longer, setLonger] = useState<AutoLockMinutes | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    sendInternal('getAutoLock')
      .then((result) => { if (current) setMinutes(readAutoLockMinutes(result.minutes)); })
      .catch(() => {});
    return () => { current = false; };
  }, []);

  async function choose(next: AutoLockMinutes) {
    setError('');
    try {
      const result = await sendInternal('setAutoLock', { minutes: next });
      if (result.passwordRequired) setLonger(next);
      else if (result.error) setError(result.error as string);
      else setMinutes(next);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <div className="form-group">
        <label htmlFor="auto-lock">Lock after</label>
        <select
          id="auto-lock"
          value={minutes ?? ''}
          disabled={minutes === null}
          onChange={(e) => choose(readAutoLockMinutes(Number(e.target.value)))}
          aria-describedby={error ? 'auto-lock-error' : 'auto-lock-note'}
        >
          {AUTO_LOCK_CHOICES.map((choice) => (
            <option key={choice} value={choice}>{timeLabel(choice)}</option>
          ))}
        </select>
        {error && <FormError id="auto-lock-error">{error}</FormError>}
        <p id="auto-lock-note" className="settings-note">
          The wallet locks when it hasn&apos;t been used for this long. A longer time needs your password.
        </p>
      </div>
      {longer !== null && (
        <LongerTimeDialog
          minutes={longer}
          onCancel={() => setLonger(null)}
          onDone={() => {
            setMinutes(longer);
            setLonger(null);
          }}
        />
      )}
    </>
  );
}

function LongerTimeDialog({
  minutes, onCancel, onDone,
}: {
  minutes: AutoLockMinutes;
  onCancel: () => void;
  onDone: () => void;
}) {
  useFormInUse();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Set when a lockout ran out, for screen readers, until the next try.
  const [lockoutEnded, setLockoutEnded] = useState(false);
  // The password check shares the unlock lockout.
  const { lockedUntil, setLockedUntil } = useWalletStore();
  const lockoutSeconds = useLockoutCountdown(lockedUntil, () => {
    setLockedUntil(null);
    setError('');
    setLockoutEnded(true);
  });
  const lockedOut = lockoutSeconds > 0;
  const hasError = lockedOut || !!error;
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, { onEscape: busy ? undefined : onCancel, initialFocus: '#auto-lock-password' });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || lockedOut || !password) return;
    setError('');
    setLockoutEnded(false);
    setBusy(true);
    try {
      const result = await sendInternal('setAutoLock', { minutes, password });
      if (result.success) {
        onDone();
        return;
      }
      const until = lockedUntilFrom(result);
      if (until) setLockedUntil(until);
      setError((result.error as string | undefined) ?? 'Could not change the time');
    } catch (err) {
      setError((err as Error).message);
    }
    setPassword('');
    setBusy(false);
  }

  return (
    <div className="dialog-backdrop">
      <div ref={dialogRef} className="dialog" role="dialog" aria-modal="true" aria-labelledby="auto-lock-title" tabIndex={-1}>
        <h2 id="auto-lock-title" className="dialog-title">Lock later?</h2>
        <p className="dialog-text">
          The wallet will stay open for {timeLabel(minutes)} without being used. Anyone at this
          device can use it until then. Enter your wallet password to confirm.
        </p>
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="auto-lock-password">Wallet password</label>
            <input
              id="auto-lock-password"
              type="password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setError(''); }}
              autoComplete="current-password"
              aria-invalid={hasError}
              aria-describedby={hasError ? 'auto-lock-password-error' : undefined}
            />
          </div>
          {lockedOut
            ? <LockoutError key={lockedUntil} id="auto-lock-password-error" seconds={lockoutSeconds} />
            : error && <FormError id="auto-lock-password-error">{error}</FormError>}
          <LockoutEndedStatus ended={lockoutEnded} />
          <div className="dialog-actions">
            <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || lockedOut || !password}>
              {busy ? 'Checking...' : 'Confirm'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
