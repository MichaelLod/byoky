import { describe, it, expect, afterEach, vi } from 'vitest';
import { startBackground, senderFor, walletStorage, EXTENSION_ID, EXTENSION_ORIGIN, PASSWORD } from './helpers/background-harness';

// The wallet's popup and side panel talk to the background with
// runtime.sendMessage, and only they may: a content script has the
// extension's id too, but runs in a web page. The background tells them
// apart by the sender's URL.
//
// In Safari on the Mac the wallet never got past "Loading…": Safari writes
// the extension's address with an upper-case UUID, the background compared
// it with URL.origin (which lower-cases it there), took its own popup for a
// web page, and answered none of its messages.

const APP = 'https://app.example';
// What Safari 27 reports, in runtime.getURL() and in sender.url alike.
const SAFARI_ORIGIN = 'safari-web-extension://BFAC4FAC-BDBD-4AD6-BB34-553DFA83FF73';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("background: messages from the wallet's own pages", () => {
  for (const [browser, origin] of [
    ['Safari', SAFARI_ORIGIN],
    ['Chrome', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'],
    ['Firefox', 'moz-extension://0f8e7d6c-1a2b-4c3d-9e8f-001122334455'],
    ['the test harness', EXTENSION_ORIGIN],
  ] as const) {
    it(`answers the popup and the side panel at ${browser}'s address`, async () => {
      const h = await startBackground({ extensionOrigin: origin, local: await walletStorage([{ id: 'o1', providerId: 'openai', key: 'sk-o' }]) });
      const popup = { id: EXTENSION_ID, url: `${origin}/popup.html` };
      const panel = { id: EXTENSION_ID, url: `${origin}/sidepanel.html` };
      expect(await h.internal('isInitialized', undefined, popup)).toEqual({ initialized: true });
      expect(await h.internal('isUnlocked', undefined, panel)).toEqual({ unlocked: false });
      expect((await h.internal('unlock', { password: PASSWORD }, popup)).success).toBe(true);
      expect(await h.internal('isUnlocked', undefined, panel)).toEqual({ unlocked: true });
    });
  }

  it('answers a Safari page whichever case its address is written in', async () => {
    const h = await startBackground({ extensionOrigin: SAFARI_ORIGIN });
    for (const url of [`${SAFARI_ORIGIN}/popup.html`, `${SAFARI_ORIGIN.toLowerCase()}/popup.html`]) {
      expect(await h.internal('isInitialized', undefined, { id: EXTENSION_ID, url }), url).toEqual({ initialized: false });
    }
  });

  it('does not answer a web page, another extension, or a sender without the extension id', async () => {
    const h = await startBackground({ extensionOrigin: SAFARI_ORIGIN, local: await walletStorage([{ id: 'o1', providerId: 'openai', key: 'sk-o' }]) });
    const popup = { id: EXTENSION_ID, url: `${SAFARI_ORIGIN}/popup.html` };
    await h.internal('unlock', { password: PASSWORD }, popup);
    const strangers = [
      senderFor(APP),
      senderFor(null),
      { id: EXTENSION_ID, url: 'https://BFAC4FAC-BDBD-4AD6-BB34-553DFA83FF73/popup.html' },
      { id: EXTENSION_ID, url: `${APP}/${SAFARI_ORIGIN}/popup.html` },
      { id: EXTENSION_ID, url: 'safari-web-extension://BFAC4FAC-BDBD-4AD6-BB34-553DFA83FF74/popup.html' },
      { id: EXTENSION_ID },
      { id: 'another-extension', url: `${SAFARI_ORIGIN}/popup.html` },
    ];
    for (const sender of strangers) {
      for (const action of ['isInitialized', 'isUnlocked', 'getCredentials', 'lock', 'resetWallet']) {
        expect(await h.internal(action, undefined, sender as never), `${action} from ${JSON.stringify(sender)}`).toBeUndefined();
      }
    }
    // Nothing they sent locked or reset the wallet.
    expect(await h.internal('isUnlocked', undefined, popup)).toEqual({ unlocked: true });
    expect(await h.internal('isInitialized', undefined, popup)).toEqual({ initialized: true });
  });
});
