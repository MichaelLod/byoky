/**
 * Whether an app origin loads over plain http from a host that isn't this
 * machine: anyone on the network path (a café Wi-Fi, a captive portal, a
 * spoofed DNS answer) can serve a page as it. The wallet still lets such an
 * app connect after an approval, but never trusts it to connect without one.
 */
export function isInsecureOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' && !!url.host && !isLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

/** Hosts browsers treat as potentially trustworthy even over http. */
export function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '[::1]' ||
    /^127(\.\d{1,3}){3}$/.test(hostname)
  );
}

/**
 * Whether `url` is a page of the extension itself: the scheme and host of
 * `extensionUrl`, which is runtime.getURL() of any of its pages.
 *
 * The host is compared without regard to case. Safari names an extension's
 * pages by an upper-case UUID (safari-web-extension://BFAC4FAC-…/popup.html,
 * in runtime.getURL() and in a message's sender.url alike), and URL.origin
 * lower-cases it there. Comparing the two as text took the wallet's own popup
 * for a web page, so none of its messages were answered and the wallet never
 * got past "Loading…" in Safari on the Mac.
 */
export function isExtensionPageUrl(url: string, extensionUrl: string): boolean {
  try {
    const page = new URL(url);
    const own = new URL(extensionUrl);
    return own.host !== '' && page.protocol === own.protocol && page.host.toLowerCase() === own.host.toLowerCase();
  } catch {
    return false;
  }
}
