export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  world: 'MAIN',
  allFrames: true,

  main() {
    // Safari can run this script twice in a frame; defining the property
    // again would throw.
    if (Object.prototype.hasOwnProperty.call(window, '__byoky__')) return;
    // Inject the byoky provider into the page context
    Object.defineProperty(window, '__byoky__', {
      value: Object.freeze({
        version: '0.3.0',
        isByoky: true,
      }),
      writable: false,
      configurable: false,
    });
  },
});
