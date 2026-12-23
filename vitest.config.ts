import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { unstable_readConfig } from 'wrangler';

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));
  const seedSql = await readFile(path.join(import.meta.dirname, 'seed', 'reference-data.sql'), 'utf8');
  const { vars: deployedVars } = unstable_readConfig({ config: path.join(import.meta.dirname, 'wrangler.jsonc') });
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: { TEST_MIGRATIONS: migrations, TEST_SEED_SQL: seedSql, TEST_DEPLOYED_VARS: deployedVars ?? {}, FINDER_TOKEN: 'test-finder-token', ALLOW_FIXTURE_SNAPSHOTS: 'true' },
        },
      }),
    ],
    test: {
      include: ['test/**/*.test.ts'],
      setupFiles: ['./test/setup.ts'],
      // One shared D1 per run; files and tests run one at a time.
      fileParallelism: false,
    },
  };
});
