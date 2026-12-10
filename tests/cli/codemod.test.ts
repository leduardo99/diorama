import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ENGINE_SPECIFIERS, migrateHtml, migrateMarkdown, migrateSource } from '../../apps/cli/codemod';

console.log('🧪 Checking the import codemod ...\n');

// The old names of the engine are written out here on purpose: they are the codemod's inputs. This file and
// apps/cli/codemod.ts are the only code that keeps them (`npm run migrate-imports` over the repository skips both).

// Test 1: one import, one change.
{
  const out = migrateSource('a.ts', "import { x } from '@core/volume';");
  assert.equal(out.text, "import { x } from '@diorama/volume';");
  assert.equal(out.changes, 1);
}

// The whole map.
assert.deepEqual(ENGINE_SPECIFIERS, { '@core': '@diorama/core', '@core/draw': '@diorama/draw', '@core/volume': '@diorama/volume', '@core/rig': '@diorama/rig' });

// Test 2: every way to name a module, and the near misses that stay.
{
  const source = [
    "import type { A } from '@core';",
    "export * from '@core';",
    "export { b } from \"@core/draw\";",
    "const lazy = await import('@core/rig');",
    "const code = `import { Round } from '@core/draw';`;",
    "const withHole = `${prefix} from '@core/volume' ${suffix}`;",
    "const keep = ['@core-ish', '@corel', 'my@core/rig', '@core/other', '@core/volume/grid', '@diorama/rig'];",
  ].join('\n');
  const out = migrateSource('a.ts', source);
  assert.equal(out.changes, 6);
  assert.equal(
    out.text,
    [
      "import type { A } from '@diorama/core';",
      "export * from '@diorama/core';",
      "export { b } from \"@diorama/draw\";",
      "const lazy = await import('@diorama/rig');",
      "const code = `import { Round } from '@diorama/draw';`;",
      "const withHole = `${prefix} from '@diorama/volume' ${suffix}`;",
      "const keep = ['@core-ish', '@corel', 'my@core/rig', '@core/other', '@core/volume/grid', '@diorama/rig'];",
    ].join('\n'),
  );
}

// Comments and formatting are not touched.
{
  const source = "// uses @core/rig\nconst   a = 1;   /* @core */\nconst b = 2;\n";
  const out = migrateSource('a.ts', source);
  assert.equal(out.changes, 0);
  assert.equal(out.text, source, 'a file with nothing to rewrite comes back byte for byte');
}

// JSX attributes and .js files are read too.
assert.equal(migrateSource('a.tsx', 'const x = <Import from="@core/draw" />;').text, 'const x = <Import from="@diorama/draw" />;');
assert.equal(migrateSource('a.mjs', "import { a } from '@core';").text, "import { a } from '@diorama/core';");

// Test 3: idempotent.
{
  const once = migrateSource('a.ts', "import { x } from '@core/rig';\nconst t = `from '@core/draw'`;");
  const twice = migrateSource('a.ts', once.text);
  assert.equal(twice.text, once.text);
  assert.equal(twice.changes, 0);
}

// Test 4: Markdown, fenced code and inline code only.
{
  const markdown = [
    'Import from `@core/volume` (prose says @core/volume too).',
    '',
    '```ts',
    "import { Solid } from '@core/volume';",
    '```',
    '',
    'Back in prose: @core/rig stays.',
    '~~~',
    "import { x } from '@core';",
    '~~~',
    '',
  ].join('\n');
  const out = migrateMarkdown(markdown);
  assert.equal(out.changes, 3);
  assert.equal(
    out.text,
    [
      'Import from `@diorama/volume` (prose says @core/volume too).',
      '',
      '```ts',
      "import { Solid } from '@diorama/volume';",
      '```',
      '',
      'Back in prose: @core/rig stays.',
      '~~~',
      "import { x } from '@diorama/core';",
      '~~~',
      '',
    ].join('\n'),
  );
  assert.equal(migrateSource('notes.md', markdown).text, out.text, 'migrateSource sends .md to the Markdown rewrite');
  assert.equal(migrateMarkdown(out.text).changes, 0, 'and it is idempotent');
}

// An HTML page: its script blocks only.
{
  const html = '<p>@core</p>\n<script type="module">\n  import { packGrid } from \'@core\';\n</script>\n';
  const out = migrateHtml(html);
  assert.equal(out.changes, 1);
  assert.equal(out.text, '<p>@core</p>\n<script type="module">\n  import { packGrid } from \'@diorama/core\';\n</script>\n');
}

// Test 5: the command, on a temporary project.
const ROOT = resolve('.');
const scratch = mkdtempSync(join(tmpdir(), 'diorama-codemod-'));
const cli = (args: string[], cwd = ROOT) => {
  const result = spawnSync(process.execPath, [resolve(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), resolve(ROOT, 'apps', 'cli', 'cli.ts'), ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined },
  });
  return { code: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
};

try {
  const project = join(scratch, 'old-project');
  for (const folder of ['src', 'sheets', 'assets', 'review', 'node_modules/pkg']) mkdirSync(join(project, folder), { recursive: true });
  const oldSource = "import { Solid } from '@core/volume';\nexport const a = Solid;\n";
  writeFileSync(join(project, 'src/a.ts'), oldSource);
  writeFileSync(join(project, 'src/clean.ts'), "import { Solid } from '@diorama/volume';\nexport const c = Solid;\n");
  writeFileSync(join(project, 'sheets/a.ts'), "export { a as default } from '../src/a';\n");
  writeFileSync(join(project, 'sheets/b.ts'), "import { defineAsset } from '@core';\nexport default defineAsset;\n");
  writeFileSync(join(project, 'assets/a.json'), '{"note":"@core/rig"}\n');
  writeFileSync(join(project, 'review/notes.md'), '```ts\nimport { x } from \'@core\';\n```\n');
  writeFileSync(join(project, 'node_modules/pkg/index.ts'), "import { x } from '@core';\n");

  const dry = cli(['migrate-imports', project, '--dry']);
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stdout, /src[\\/]a\.ts/, 'the dry run lists the file it would change');
  assert.match(dry.stdout, /sheets[\\/]b\.ts/);
  assert.doesNotMatch(dry.stdout, /clean\.ts|assets|review|node_modules/, 'it lists nothing it would leave alone');
  assert.equal(readFileSync(join(project, 'src/a.ts'), 'utf8'), oldSource, '--dry writes nothing');

  const real = cli(['migrate-imports', project]);
  assert.equal(real.code, 0, real.stderr);
  assert.match(real.stdout, /migrated 2 files/);
  assert.equal(readFileSync(join(project, 'src/a.ts'), 'utf8'), "import { Solid } from '@diorama/volume';\nexport const a = Solid;\n");
  assert.equal(readFileSync(join(project, 'sheets/b.ts'), 'utf8'), "import { defineAsset } from '@diorama/core';\nexport default defineAsset;\n");
  assert.equal(readFileSync(join(project, 'assets/a.json'), 'utf8'), '{"note":"@core/rig"}\n', 'assets/ is never touched');
  assert.match(readFileSync(join(project, 'review/notes.md'), 'utf8'), /@core/, 'review/ is never touched');
  assert.match(readFileSync(join(project, 'node_modules/pkg/index.ts'), 'utf8'), /@core/, 'node_modules is never touched');

  const again = cli(['migrate-imports', project]);
  assert.equal(again.code, 0, again.stderr);
  assert.match(again.stdout, /nothing to migrate/, 'the second run changes nothing');

  const json = cli(['migrate-imports', project, '--json']);
  assert.equal(JSON.parse(json.stdout).changed.length, 0);

  const missing = cli(['migrate-imports', join(scratch, 'nowhere')]);
  assert.notEqual(missing.code, 0, 'a folder that does not exist is an error');
  assert.match(missing.stderr, /nowhere/);

  // `npm run check` on a project that still imports the old names names the file and the command that fixes it.
  const checked = `zz-codemod-test-${Date.now()}`;
  const checkedDir = resolve(ROOT, 'projects', checked);
  try {
    cpSync(resolve(ROOT, 'templates', 'project'), checkedDir, { recursive: true });
    mkdirSync(join(checkedDir, 'sheets'), { recursive: true });
    mkdirSync(join(checkedDir, 'src'), { recursive: true });
    writeFileSync(join(checkedDir, 'src', 'old.ts'), "import { Solid } from '@core/volume';\nexport const old = Solid;\n");
    writeFileSync(join(checkedDir, 'sheets', 'old.ts'), "export { old as default } from '../src/old';\n");
    const layout = cli(['layout', checked, '--json']);
    assert.equal(layout.code, 1, 'layout fails on an old engine import');
    const report = JSON.parse(layout.stdout) as { errors: { rule: string; path: string; message: string }[] };
    const found = report.errors.find((e) => e.rule === 'engine-import');
    assert.ok(found, `layout reports the old import: ${layout.stdout}`);
    assert.equal(found.path, 'src/old.ts');
    assert.match(found.message, /@core\/volume/);
    assert.match(found.message, new RegExp(`npm run migrate-imports -- ${checked}`));

    const migrated = cli(['migrate-imports', checked]);
    assert.equal(migrated.code, 0, migrated.stderr);
    const after = JSON.parse(cli(['layout', checked, '--json']).stdout) as { errors: { rule: string }[] };
    assert.equal(after.errors.filter((e) => e.rule === 'engine-import').length, 0, 'after the command, the check is satisfied');
  } finally {
    rmSync(checkedDir, { recursive: true, force: true });
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
assert.ok(!existsSync(join(scratch, 'old-project')), 'the temporary project is gone');

console.log('✅ codemod checks passed');
