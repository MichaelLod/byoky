import { localToolName } from '../../../lib/local-tools';
import { isInsecureOrigin } from '../../../lib/origin';

export interface OriginDescription {
  /** Host with any non-default port ("localhost:3000"), behind the name of a known local tool ("Codex · 127.0.0.1:19285"), or the raw string if it doesn't parse. */
  label: string;
  /** Plain http to a host that isn't this machine: anyone on the network path can be the page. */
  insecure: boolean;
}

/**
 * How to name an app origin in the wallet. Trust and sessions are per full
 * origin, so the label keeps the port (http://localhost:3000 and :8080 are
 * different apps); URL already drops a scheme's default port.
 */
export function describeOrigin(origin: string): OriginDescription {
  try {
    const url = new URL(origin);
    if (!url.host) return { label: origin, insecure: false };
    const tool = localToolName(url);
    return { label: tool ? `${tool} · ${url.host}` : url.host, insecure: isInsecureOrigin(origin) };
  } catch {
    return { label: origin, insecure: false };
  }
}
