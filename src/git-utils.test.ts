import { afterEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const evalsDir = 'plugin with spaces/evals';
const scenario = `${evalsDir}/scenario.md`;
const fixtures: string[] = [];
afterEach(() => {
  for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'eval-writeback-'));
  fixtures.push(root);
  const cwd = join(root, 'checkout');
  mkdirSync(join(cwd, evalsDir), { recursive: true });
  function git(...args: string[]) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }
  git('init', '-b', 'feature');
  git('init', '--bare', join(root, 'remote.git'));
  git('remote', 'add', 'origin', join(root, 'remote.git'));
  writeFileSync(join(cwd, scenario), 'Original scenario\n');
  writeFileSync(join(cwd, 'README.md'), 'Original readme\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'Initial files');
  git('push', 'origin', 'feature');
  writeFileSync(join(cwd, 'README.md'), 'Change staged by another step\n');
  git('add', 'README.md');
  return { cwd, git };
}

function runWriteback(cwd: string) {
  const moduleUrl = new URL('./git-utils.ts', import.meta.url);
  const program = `
    import { commitGeneratedScenarios } from ${JSON.stringify(moduleUrl.href)};
    const result = await commitGeneratedScenarios([${JSON.stringify(evalsDir)}], {
      ref: 'feature', repoFullName: 'example/repository',
    });
    console.log(JSON.stringify(result));
  `;
  return JSON.parse(execFileSync(process.execPath, ['-e', program], {
    cwd,
    env: { ...process.env, GITHUB_REPOSITORY: 'example/repository' },
    encoding: 'utf8',
  })) as { committed: boolean; commitSha: string };
}

test('pushes only generated scenario changes and preserves unrelated staged files', () => {
  const { cwd, git } = fixture();
  writeFileSync(join(cwd, scenario), 'Generated replacement\n');

  expect(runWriteback(cwd).committed).toBe(true);
  expect(git('show', '--format=', '--name-only', 'origin/feature')).toBe(scenario);
  expect(git('diff', '--cached', '--name-only')).toBe('README.md');
}, 180_000);

test('leaves the remote and index alone when generated scenarios did not change', () => {
  const { cwd, git } = fixture();
  const before = git('rev-parse', 'origin/feature');

  expect(runWriteback(cwd).committed).toBe(false);
  expect(git('rev-parse', 'origin/feature')).toBe(before);
  expect(git('diff', '--cached', '--name-only')).toBe('README.md');
}, 180_000);
