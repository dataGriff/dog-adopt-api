import type { Env as AppEnv } from '../src/env.js';

declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {
      TEST_MIGRATIONS: D1Migration[];
      TEST_SEED_SQL: string;
      /** `vars` from wrangler.jsonc, as deployed, before the test overrides. */
      TEST_DEPLOYED_VARS: Record<string, unknown>;
    }
  }
}

export {};
