import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { run, transparentPng } from './helpers';

console.log('🧪 Checking layout and check on a broken layout, and game...\n');

const layoutProject = `zz-cli-layout-${Date.now()}`;
const layoutDir = resolve('projects', layoutProject);

try {
  // 10. The layout checker (npm run layout, and npm run check): each rule fails with a message that says what to move where.
  assert.equal(run(`npm run --silent new-project -- ${layoutProject}`).code, 0);
  const layoutOf = (args = '') => run(`npm run --silent layout -- ${layoutProject} ${args}`);
  const clean = layoutOf();
  assert.ok(clean.code === 0 && clean.stdout.includes('layout follows docs/ARCHITECTURE.md'), `a new project follows the layout: ${clean.stdout}`);
  assert.equal(run(`npm run --silent new-asset -- ${layoutProject} props/crate`).code, 0);
  const unexported = layoutOf();
  assert.ok(unexported.code === 0 && unexported.stdout.includes('not exported yet'), `a sheet without its export is a warning: ${unexported.stdout}`);
  const strict = layoutOf('--strict');
  assert.ok(strict.code !== 0 && strict.stdout.includes('sheets/props/crate.ts has no export yet') && strict.stdout.includes(`npm run export -- ${layoutProject} props/crate`), `--strict fails on it and says how to export it: ${strict.stdout}`);
  // Each broken rule, one at a time: write the file, check the message, remove it.
  const breaks = (file: string, content: string, expected: string[], why: string) => {
    const full = resolve(layoutDir, file);
    mkdirSync(resolve(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf8');
    try {
      const result = layoutOf();
      assert.notEqual(result.code, 0, `${why} must fail the layout check`);
      for (const text of expected) assert.ok(result.stdout.includes(text), `${why}: the message must say "${text}": ${result.stdout}`);
      return result;
    } finally {
      rmSync(full, { force: true });
    }
  };
  breaks('notes.txt', 'todo\n', ['notes.txt is not allowed at the project root', 'README.md or STYLE.md'], 'a stray file at the root');
  breaks('drafts/crate.ts', 'export {};\n', ['drafts/ is not allowed at the project root', 'src/drafts/'], 'a stray folder at the root');
  rmSync(resolve(layoutDir, 'drafts'), { recursive: true, force: true });
  // The schema's own words (`<file>: <path>: <hint> [<code>]`, D-19), one line per problem.
  breaks('diorama.config.json', '{"scale": 2, "unknownKey": true}\n', ['diorama.config.json: unknownKey: unknown key "unknownKey"', 'Allowed keys: outDir, scale, format, cols, gap', '[schema.unknown-key]'], 'an unknown key in diorama.config.json');
  breaks('diorama.config.json', '{"outdir": "x"}\n', ['diorama.config.json: outdir: unknown key "outdir" (did you mean "outDir"?)', '[schema.unknown-key]'], 'a key that differs from a known one only in case');
  breaks('diorama.config.json', '{"scale": "2"}\n', ['diorama.config.json: scale: expected a number, got a string [schema.wrong-type]'], 'a wrong type in diorama.config.json');
  breaks('diorama.config.json', '{', ['diorama.config.json: (root): not valid JSON', '[schema.not-json]'], 'invalid JSON in diorama.config.json');
  breaks('diorama.config.json', '[]', ['diorama.config.json: (root): expected an object, got an array [schema.wrong-type]'], 'a non-object diorama.config.json');
  breaks('diorama.config.json', '', ['diorama.config.json: (root): the file is empty', '[schema.empty]'], 'an empty diorama.config.json');
  writeFileSync(resolve(layoutDir, 'diorama.config.json'), '{"scale": 2, "format": "png"}\n', 'utf8');
  assert.equal(layoutOf().code, 0, 'known keys in diorama.config.json are allowed');
  rmSync(resolve(layoutDir, 'diorama.config.json'));
  breaks('src/_helpers.ts', 'export const x = 1;\n', ['src/_helpers.ts: no underscore prefixes', 'rename it to src/helpers.ts'], 'an underscore file in src/');
  breaks('sheets/_shared.ts', 'export const x = 1;\n', ['sheets/_shared.ts: no underscore prefixes', 'Every file in sheets/ is a sheet'], 'an underscore file in sheets/');
  breaks('src/BigCrate.ts', 'export const x = 1;\n', ['names are kebab-case', 'src/big-crate.ts'], 'a name that is not kebab-case');
  breaks('src/_draft.md', '# Draft\n', ['src/_draft.md: no underscore prefixes', 'rename it to src/draft.md'], 'an underscore markdown file in src/');
  breaks('src/My Notes.md', '# Notes\n', ['names are kebab-case', 'src/my-notes.md'], 'a markdown file with spaces in src/');
  writeFileSync(resolve(layoutDir, 'src', 'README.md'), '# Notes\n', 'utf8');
  writeFileSync(resolve(layoutDir, 'src', 'CHANGELOG.md'), '# Changes\n', 'utf8');
  assert.equal(layoutOf().code, 0, 'markdown files in src/ are allowed');
  rmSync(resolve(layoutDir, 'src', 'README.md'));
  rmSync(resolve(layoutDir, 'src', 'CHANGELOG.md'));
  const fat = `import { defineAsset } from '@diorama/core';

export default defineAsset({
  width: 32,
  height: 32,
  render({ ctx }) {
    ctx.fillRect(0, 0, 4, 4);
  },
});
`;
  breaks('sheets/props/fat.ts', fat, ['sheets/props/fat.ts declares a function or a class', 'drawing code lives in src/', "export { fat as default } from '../../src/props/fat'"], 'a sheet with drawing code');
  const long = `import { defineAsset } from '@diorama/core';\n\nconst SIZES = [\n${Array.from({ length: 24 }, (_, i) => `  ${i},`).join('\n')}\n];\n\nexport default defineAsset({ width: SIZES.length, height: 1 } as never);\n`;
  breaks('sheets/props/long.ts', long, ['sheets/props/long.ts has 28 lines of code', 'at most 20'], 'a long sheet');
  breaks('src/uses-sheet.ts', "import crate from '../sheets/props/crate';\n\nexport const again = crate;\n", ['src/uses-sheet.ts imports "../sheets/props/crate", a sheet', 'src/ never imports sheets/'], 'src/ importing a sheet');
  breaks('sheets/props/twin.ts', "export { default } from './crate';\n", ['sheets/props/twin.ts imports "./crate", another sheet'], 'a sheet importing a sheet');
  breaks('sheets/gear/helm.ts', "export { crate as default } from '../../src/props/crate';\n", ['has lost its "// Generated by npm run gear-items" first line', `npm run gear-items -- ${layoutProject}`], 'a generated sheet without its header');
  breaks('src/kit/catalog.ts', 'export const KIT = {};\n', ['src/kit/ has a catalog.ts but no index.ts'], 'a kit without its index');
  rmSync(resolve(layoutDir, 'src', 'kit'), { recursive: true, force: true });
  breaks('assets/notes.txt', 'x\n', ['assets/notes.txt: assets/ holds only exported images (PNG) and atlas JSON'], 'a stray file in assets/');
  // Rule 8: a game/ is code and data that plays the exports through the packages. Its own clock, dice and colours are fine.
  const gameDir = resolve(layoutDir, 'game');
  mkdirSync(gameDir, { recursive: true });
  writeFileSync(resolve(gameDir, 'index.html'), '<!DOCTYPE html>\n<div id="game"></div>\n<script type="module" src="./main.ts"></script>\n', 'utf8');
  writeFileSync(resolve(gameDir, 'main.ts'), [
    "import Phaser from 'phaser';",
    "import { withDiorama } from '@diorama/phaser';",
    "import { LEVEL } from './level';",
    '',
    "export const config = withDiorama({ type: Phaser.CANVAS, parent: 'game', backgroundColor: '#102030', scene: [] });",
    'export const seed = Math.random() + Date.now() + LEVEL.length;',
    '',
  ].join('\n'), 'utf8');
  writeFileSync(resolve(gameDir, 'level.ts'), 'export const LEVEL = [1, 2, 3];\n', 'utf8');
  writeFileSync(resolve(gameDir, 'waves.json'), '{ "waves": 3 }\n', 'utf8');
  assert.equal(layoutOf().code, 0, `a game of code and data follows the layout: ${layoutOf().stdout}`);
  breaks('game/hero.png', 'x', ['game/hero.png: game/ holds code and data only (rule 8)', 'images come from assets/, through the packages'], 'an image in game/');
  breaks('game/engine.ts', "import { createRng } from '@diorama/core';\n\nexport const rng = createRng(1);\n", ['game/engine.ts imports "@diorama/core": a game never imports the engine (rule 8)'], 'a game importing the engine');
  breaks('game/drawing.ts', "export { crate } from '../src/props/crate';\n", ['game/drawing.ts imports "../src/props/crate" (src/props/crate): game/ imports only its own files and packages (rule 8)', 'src/ and sheets/ draw the assets'], 'a game importing src/');
  breaks('src/uses-game.ts', "import { LEVEL } from '../game/level';\n\nexport const levels = LEVEL;\n", ['src/uses-game.ts imports "../game/level" from game/ (rule 8: src/ never imports the game)'], 'src/ importing the game');
  // check type checks game/ (with the packages' types) and does not lint it.
  const gameChecked = JSON.parse(run(`npm run --silent check -- ${layoutProject} --json`).stdout);
  assert.ok(gameChecked.projectErrors.length === 0 && gameChecked.lint.ok && gameChecked.layout.ok, `check passes a game that reads the clock, rolls dice and names its colours: ${JSON.stringify(gameChecked.projectErrors)} ${JSON.stringify(gameChecked.lint.issues)}`);
  writeFileSync(resolve(gameDir, 'broken.ts'), "export const lives: number = 'three';\n", 'utf8');
  const gameBroken = JSON.parse(run(`npm run --silent check -- ${layoutProject} --json`).stdout);
  assert.ok(gameBroken.ok === false && gameBroken.projectErrors.some((e: string) => e.includes('game/broken.ts(1,14): error TS2322')), `check type checks game/: ${JSON.stringify(gameBroken.projectErrors)}`);
  rmSync(gameDir, { recursive: true, force: true });
  // An asset without its sheet is an orphan: a warning, an error with --strict.
  mkdirSync(resolve(layoutDir, 'assets'), { recursive: true });
  writeFileSync(resolve(layoutDir, 'assets', 'ghost.png'), transparentPng(32, 32));
  assert.equal(layoutOf().code, 0, 'an orphan asset is only a warning');
  assert.ok(layoutOf('--strict').stdout.includes('assets/ghost.png has no sheet'), 'and --strict names it');
  rmSync(resolve(layoutDir, 'assets', 'ghost.png'));
  // check runs the same rules after the type check, and --json carries the report.
  writeFileSync(resolve(layoutDir, 'scratch.md'), 'x\n', 'utf8');
  const checkBroken = run(`npm run --silent check -- ${layoutProject}`);
  assert.ok(checkBroken.code !== 0 && checkBroken.stdout.includes('no type errors') && checkBroken.stdout.includes('scratch.md is not allowed at the project root'), `check fails on a layout error: ${checkBroken.stdout}`);
  const layoutJson = JSON.parse(layoutOf('--json').stdout);
  assert.ok(layoutJson.ok === false && layoutJson.errors.some((e: { rule: string; path: string }) => e.rule === 'root' && e.path === 'scratch.md'), 'layout --json lists the errors by rule and path');
  rmSync(resolve(layoutDir, 'scratch.md'));
  assert.equal(layoutOf().code, 0, 'and passes again once the file is gone');
  // The sample follows every rule.
  const sample = JSON.parse(run('npm run --silent layout -- examples/soulkeeper --json').stdout);
  assert.ok(sample.ok && sample.errors.length === 0, `examples/soulkeeper follows the layout: ${JSON.stringify(sample.errors.slice(0, 3))}`);

  // 10b. game serves a project's game/ and prints where: it says so of a project without one, and where the exports can be
  // tried in Phaser instead; when this repository's dev server already answers on the port (it says who it is at
  // /__api/server) it only prints the URL, and any other program there, a page server or another checkout's dev server,
  // is an error. The scratch project gets a game for it.
  const noGame = run(`npm run --silent game -- ${layoutProject}`);
  assert.ok(noGame.code !== 0 && noGame.stderr.includes(`${layoutProject} has no game: projects/${layoutProject}/game/index.html does not exist`) && noGame.stderr.includes(`/packages/phaser/demo/?project=${layoutProject}`), `game says a project has no game, and points at the test bench: ${noGame.stderr}`);
  mkdirSync(gameDir, { recursive: true });
  writeFileSync(resolve(gameDir, 'index.html'), '<!DOCTYPE html>\n<div id="game"></div>\n', 'utf8');
  /** Runs `game <the scratch project>` against a server on a free port that answers with `answer`; never throws. */
  const gameAgainst = async (answer: (url: string) => { type: string; body: string }) => {
    const server = createServer((req, res) => {
      const { type, body } = answer(req.url ?? '');
      res.setHeader('Content-Type', type);
      res.end(body);
    });
    await new Promise<void>((done) => server.listen(0, done));
    const port = (server.address() as { port: number }).port;
    try {
      const out = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'apps/cli/cli.ts', 'game', layoutProject, '--port', String(port)], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
      return { port, code: 0, stdout: out.stdout, stderr: out.stderr };
    } catch (err: any) {
      return { port, code: err.code ?? 1, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
    } finally {
      server.close();
    }
  };
  const identity = (root: string) => (url: string) => (url.startsWith('/__api/server') ? { type: 'application/json', body: JSON.stringify({ app: 'diorama', root }) } : { type: 'text/html', body: '<!DOCTYPE html>' });
  const ours = await gameAgainst(identity(resolve('.')));
  assert.ok(ours.code === 0 && ours.stdout.includes('already serves the game') && ours.stdout.trim().endsWith(`http://127.0.0.1:${ours.port}/projects/${layoutProject}/game/`), `game prints the page's URL when this repository's dev server serves it: ${ours.stdout}${ours.stderr}`);
  const page = await gameAgainst(() => ({ type: 'text/html', body: '<!DOCTYPE html>' }));
  assert.ok(page.code !== 0 && page.stderr.includes(`port ${page.port} is taken by another program: it answers, but it is not this repository's dev server`), `a server that only answers with a page is not the dev server: ${page.stdout}${page.stderr}`);
  const elsewhere = await gameAgainst(identity('/somewhere/else/diorama'));
  assert.ok(elsewhere.code !== 0 && elsewhere.stderr.includes('the dev server of another checkout of Diorama (/somewhere/else/diorama)'), `another checkout's dev server is not this one's: ${elsewhere.stdout}${elsewhere.stderr}`);
  rmSync(gameDir, { recursive: true, force: true });

  console.log('✔ layout and check name each broken rule (rule 8 included) and what to move where, and game serves a project\'s game or says why not.\n');
} finally {
  rmSync(layoutDir, { recursive: true, force: true });
}
