import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const root = resolve(import.meta.dirname, 'frontend');

export default defineConfig({
  root,
  server: {
    port: 1420,
    strictPort: true
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        main: resolve(import.meta.dirname, 'frontend/index.html')
      }
    }
  },
  plugins: [
    {
      name: 'copy-classic-assets',
      apply: 'build',
      closeBundle() {
        const out = resolve(root, 'dist');
        cpSync(resolve(root, 'lib'), resolve(out, 'lib'), { recursive: true });
        cpSync(resolve(root, 'tooltip.js'), resolve(out, 'tooltip.js'));
      }
    }
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts']
  }
});
