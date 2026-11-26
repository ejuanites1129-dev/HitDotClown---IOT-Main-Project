import { build } from '../../../../public-leaderboard/scripts/build.mjs';
import { loadLocalConfig } from './local-config.mjs';
const env = loadLocalConfig();
build({ PUBLIC_SUPABASE_URL: env.SUPABASE_URL, PUBLIC_SUPABASE_PUBLISHABLE_KEY: env.SUPABASE_PUBLISHABLE_KEY })
  .then(() => console.log('Built only the public leaderboard. No game controls or private credentials were copied.'))
  .catch(() => { console.error('Public leaderboard build failed. Check SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .dev.vars.'); process.exitCode = 1; });
