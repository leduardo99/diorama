/**
 * What one run of Node can see of the machine it runs on: the CPU count it is allowed to use, the cgroup
 * limits, and the versions. The CI probe workflow runs it on the host, in a pinned container and under
 * systemd to learn which way of pinning a runner to 2 CPUs and 12 GB actually holds (D-03), before a
 * baseline or a benchmark depends on it.
 *
 * It needs only `node:` modules and erasable TypeScript, so Node runs it directly:
 * `node scripts/ci-probe.ts <mode>`. It prints one JSON object and never reads the environment.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { arch, availableParallelism, cpus, platform } from 'node:os';

const CGROUP_ROOT = '/sys/fs/cgroup';

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return null;
  }
}

/** The cgroup v2 directory this process runs in: under systemd-run it is a scope below the root, in a container it is the root. */
function ownCgroup(): string {
  const line = (readText('/proc/self/cgroup') ?? '').split('\n').find(l => l.startsWith('0::'));
  const path = line ? line.slice(3) : '/';
  const dir = `${CGROUP_ROOT}${path === '/' ? '' : path}`;
  return existsSync(dir) ? dir : CGROUP_ROOT;
}

function nproc(): string | null {
  try {
    return execFileSync('nproc', { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

const CGROUP = ownCgroup();

const probe = {
  mode: process.argv[2] ?? 'unnamed',
  node: process.version,
  arch: arch(),
  platform: platform(),
  nproc: nproc(),
  availableParallelism: availableParallelism(),
  cpuCount: cpus().length,
  cpuModel: cpus()[0]?.model ?? null,
  cgroup: CGROUP,
  cpusetEffective: readText(`${CGROUP}/cpuset.cpus.effective`),
  memoryMax: readText(`${CGROUP}/memory.max`),
  memoryPeakAvailable: existsSync(`${CGROUP}/memory.peak`),
  memoryPeak: readText(`${CGROUP}/memory.peak`),
};

console.log(JSON.stringify(probe));
