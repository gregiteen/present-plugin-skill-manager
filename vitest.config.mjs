import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url';

/**
 * Run this plugin's own specs only.
 *
 * Exclude .agent/, .agents/, .claude/, .hermes/ so vitest does not walk into
 * other plugin repositories through brain symlinks.
 */
export default defineConfig({
  test: {
    env: { TR_PACKAGE_ROOT: process.env.TR_PACKAGE_ROOT || fileURLToPath(new URL('./node_modules/total-recall-brain', import.meta.url)) },
    include: ['*.spec.{mjs,js,ts}', 'test/**/*.spec.{mjs,js,ts}'],
    exclude: [
      '**/node_modules/**',
      '**/.agent/**',
      '**/.agents/**',
      '**/.claude/**',
      '**/.hermes/**',
      '**/dist/**',
      '**/bricks/**',
    ],
  },
})
