// A free web instance runs both processes. If either fails, restart the unit.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('../apps/api/', import.meta.url));
const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM');
  const timer = setTimeout(() => {
    for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
  }, 10000);
  timer.unref();
}
// Um único processo (API + processadores, KHUB_PROCESS_ROLE=todos): dois processos
// Node/Nest no plano de 512 MB eram mortos por falta de memória (OOM).
const child = spawn(process.execPath, ['dist/main.js'], {
  cwd,
  env: { ...process.env, KHUB_PROCESS_ROLE: 'todos', NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=330' },
  stdio: 'inherit',
});
children.push(child);
child.on('error', () => { process.stderr.write('Unable to start dist/main.js\n'); stop(1); });
child.on('exit', () => { if (!stopping) stop(1); });
process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
