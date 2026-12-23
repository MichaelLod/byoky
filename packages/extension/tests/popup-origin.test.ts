import { describe, it, expect } from 'vitest';
import { describeOrigin } from '../entrypoints/popup/utils/origin';
import { isExtensionPageUrl, isInsecureOrigin } from '../lib/origin';

describe('describeOrigin (F093)', () => {
  it('keeps a non-default port, so two local apps read differently', () => {
    expect(describeOrigin('http://localhost:3000').label).toBe('localhost:3000');
    expect(describeOrigin('http://localhost:8080').label).toBe('localhost:8080');
  });

  it('names the tools of `byoky-bridge run`, with their address', () => {
    expect(describeOrigin('http://127.0.0.1:19285')).toEqual({ label: 'Codex · 127.0.0.1:19285', insecure: false });
    // Not these: another host, another scheme, another port.
    expect(describeOrigin('http://localhost:19285').label).toBe('localhost:19285');
    expect(describeOrigin('https://127.0.0.1:19285').label).toBe('127.0.0.1:19285');
    expect(describeOrigin('http://127.0.0.1.evil.example:19285').label).toBe('127.0.0.1.evil.example:19285');
    expect(describeOrigin('http://127.0.0.1:19284').label).toBe('127.0.0.1:19284');
  });

  it('drops a default port', () => {
    expect(describeOrigin('https://example.com:443').label).toBe('example.com');
    expect(describeOrigin('http://example.com:80').label).toBe('example.com');
    expect(describeOrigin('https://app.example.com').label).toBe('app.example.com');
  });

  it('flags plain http to another host', () => {
    expect(describeOrigin('http://example.com')).toEqual({ label: 'example.com', insecure: true });
    expect(describeOrigin('http://192.168.1.20:3000').insecure).toBe(true);
    expect(describeOrigin('https://example.com').insecure).toBe(false);
  });

  it('does not flag loopback over http', () => {
    for (const o of ['http://localhost:3000', 'http://127.0.0.1:5173', 'http://127.8.9.10', 'http://[::1]:3000', 'http://app.localhost:3000']) {
      expect(describeOrigin(o).insecure, o).toBe(false);
    }
    expect(describeOrigin('http://[::1]:3000').label).toBe('[::1]:3000');
  });

  it('passes unparseable input through unflagged', () => {
    expect(describeOrigin('not an origin')).toEqual({ label: 'not an origin', insecure: false });
    expect(describeOrigin('')).toEqual({ label: '', insecure: false });
  });
});

// F035: the background refuses to trust these, by the same rule.
describe('isInsecureOrigin', () => {
  it('is plain http to a host that is not this machine', () => {
    expect(isInsecureOrigin('http://example.com')).toBe(true);
    expect(isInsecureOrigin('http://192.168.1.20:3000')).toBe(true);
    expect(isInsecureOrigin('http://localhost.example.com')).toBe(true);
  });

  it('is not https, loopback, another scheme or something that is not an origin', () => {
    for (const o of [
      'https://example.com', 'http://localhost:3000', 'http://127.0.0.1:5173', 'http://[::1]:3000',
      'http://app.localhost', 'chrome-extension://abc', 'unknown', '', 'not an origin',
    ]) {
      expect(isInsecureOrigin(o), o).toBe(false);
    }
  });
});

describe('isExtensionPageUrl', () => {
  // What Safari 27 on the Mac reports: an upper-case UUID.
  const SAFARI = 'safari-web-extension://BFAC4FAC-BDBD-4AD6-BB34-553DFA83FF73/popup.html';

  it("is a page under the extension's own scheme and host, in each browser's form", () => {
    expect(isExtensionPageUrl(SAFARI, SAFARI)).toBe(true);
    expect(isExtensionPageUrl('safari-web-extension://BFAC4FAC-BDBD-4AD6-BB34-553DFA83FF73/sidepanel.html?x=1#y', SAFARI)).toBe(true);
    expect(isExtensionPageUrl('chrome-extension://abcdefghijklmnopabcdefghijklmnop/sidepanel.html', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html')).toBe(true);
    expect(isExtensionPageUrl('moz-extension://0f8e7d6c-1a2b-4c3d-9e8f-001122334455/popup.html', 'moz-extension://0f8e7d6c-1a2b-4c3d-9e8f-001122334455/popup.html')).toBe(true);
  });

  it('does not mind the case of the host, which Safari writes both ways', () => {
    expect(isExtensionPageUrl(SAFARI.toLowerCase(), SAFARI)).toBe(true);
    expect(isExtensionPageUrl(SAFARI, SAFARI.toLowerCase())).toBe(true);
  });

  it('is not a web page, another extension, or a URL that only mentions the extension', () => {
    for (const url of [
      'https://app.example/',
      'https://app.example/safari-web-extension://BFAC4FAC-BDBD-4AD6-BB34-553DFA83FF73/popup.html',
      'https://BFAC4FAC-BDBD-4AD6-BB34-553DFA83FF73/popup.html',
      'https://bfac4fac-bdbd-4ad6-bb34-553dfa83ff73.example/popup.html',
      'safari-web-extension://BFAC4FAC-BDBD-4AD6-BB34-553DFA83FF74/popup.html',
      'safari-web-extension://BFAC4FAC-BDBD-4AD6-BB34-553DFA83FF73.example/popup.html',
      'about:srcdoc', 'about:blank', 'data:text/html,x', 'blob:null/1234', 'file:///popup.html', 'null', '',
    ]) {
      expect(isExtensionPageUrl(url, SAFARI), url).toBe(false);
    }
  });

  it('is nothing when the extension has no URL of its own to compare with', () => {
    expect(isExtensionPageUrl('about:blank', 'about:blank')).toBe(false);
    expect(isExtensionPageUrl('file:///popup.html', 'file:///popup.html')).toBe(false);
    expect(isExtensionPageUrl(SAFARI, '')).toBe(false);
  });
});
