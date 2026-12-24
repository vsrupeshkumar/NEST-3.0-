import { defineConfig } from 'vite';

/** The command line as one file with nothing to install beside it, for `npx` and the GitHub Action. */
export default defineConfig({
  build: {
    ssr: 'scripts/contextcourt.ts',
    outDir: 'cli',
    emptyOutDir: true,
    target: 'node22',
    rolldownOptions: {
      output: { entryFileNames: 'contextcourt.mjs', banner: '#!/usr/bin/env node', codeSplitting: false },
    },
  },
  ssr: { noExternal: true },
});
