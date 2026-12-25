import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

// The original Windows task ran "node server.mjs --scan". Load the same
// project settings as the current launcher before storage resolves its path.
// Other entry points, especially the restricted follow-up, keep their own env.
if (process.argv[2] === '--scan' && process.argv.length === 3 &&
    !process.execArgv.some(arg => /^--env-file(?:-if-exists)?(?:=|$)/.test(arg))) {
  try { loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
