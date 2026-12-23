import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: [
      'src/host.ts', 'src/installer.ts', 'src/connect-mode.ts', 'src/hermes-setup.ts', 'src/run-mode.ts',
      'src/token.ts', 'src/native-manifest.ts', 'src/loopback-page.ts', 'src/page-session.ts',
    ],
    format: ['esm'],
    dts: true,
    clean: true,
    target: 'node22',
  },
  {
    // Browser IIFE bundle served to the connect page at /auth-sdk.js.
    entry: { 'auth-sdk': 'src/auth-sdk.ts' },
    format: ['iife'],
    globalName: 'ByokySDK',
    platform: 'browser',
    noExternal: [/.*/],
    dts: false,
    minify: true,
    clean: false,
    outExtension: () => ({ js: '.js' }),
  },
]);
