import { useEffect, useState } from 'react';
import { modelsForProvider } from '@byoky/core';
import { useWalletStore } from '../store';

/**
 * The models to offer for a key: what its provider lists for it, and until
 * that is there, or without it, core's own list. The user can type any other
 * name. `credentialId` empty: any key of the provider. The phones do the same.
 */
export function useKeyModels(providerId: string, credentialId: string, hasKey: boolean): Array<{ id: string; displayName: string }> {
  const listKeyModels = useWalletStore((s) => s.listKeyModels);
  const listKey = `${providerId} ${credentialId}`;
  const [listed, setListed] = useState<{ for: string; models: Array<{ id: string; displayName: string }> } | null>(null);
  useEffect(() => {
    if (!hasKey) return;
    let current = true;
    void listKeyModels(providerId, credentialId || null).then((models) => {
      if (current && models) setListed({ for: listKey, models });
    });
    return () => { current = false; };
  }, [hasKey, listKey, providerId, credentialId, listKeyModels]);
  return hasKey && listed?.for === listKey ? listed.models : modelsForProvider(providerId);
}
