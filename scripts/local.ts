// A copy of EZPoll for this computer, with the pretend sign-in that takes any username and password.
//   node scripts/local.ts dev   the client with hot reload, and the server restarted on changes
//   node scripts/local.ts       both built once, on the server's port
import { spawn } from 'node:child_process';
import { build, createServer } from 'vite';

process.env.LOCAL_SIGN_IN = '1';
if (process.argv[2] === 'dev') {
  const server = spawn(process.execPath, ['--watch', '--watch-preserve-output', 'server/server.ts'], { stdio: 'inherit' });
  // On Linux and macOS it would otherwise go on after this process has ended
  process.on('exit', () => server.kill());
  const site = await createServer();
  await site.listen();
  site.printUrls();
} else {
  // Never in dist, which is what gets published
  process.env.DIST_DIR = 'dist-local';
  await build({ build: { outDir: process.env.DIST_DIR }, logLevel: 'warn' });
  await import('../server/server.ts');
}
