/**
 * Filesystem side of the viewer's delete / undo feature, all of it through the workspace (workspace.ts).
 *
 * A project is found by name in projects/ only: the samples in examples/ ship with Diorama and the viewer never touches them.
 * A request names a project, an asset and a trash entry by id (`projectId`, `assetId`, `trashId`); no path of a request is
 * ever joined onto the disk. Deleting moves files to <repo>/.diorama-trash/assets/<project>/<id>/ together with a manifest (the
 * trash lives outside the project: a project root holds only src/, sheets/, assets/, review/); restore moves them back. A
 * whole project goes to <repo>/.diorama-trash/projects/<id>/<project>, and `npm run example -- --force` (apps/cli/trash.ts)
 * uses the same folder for the copy it replaces.
 */

import { posix } from 'node:path';
import { trashManifestSchema } from '@diorama/schema';
import { LAYOUT } from '../../cli/project';
import { SchemaError, TRASH_DIR, WorkspaceError, assetId, newTrashId, projectName, safeSubpath, trashId as parseTrashId, type Workspace } from './workspace';

export { WorkspaceError as PathError, projectName as safeProjectName, parseTrashId as safeTrashId, safeSubpath };

export type Area = 'assets' | 'sheets';
export type FileKind = 'image' | 'atlas' | 'sheet';

export interface PlannedFile {
  kind: FileKind;
  area: Area;
  /** Path relative to <project>/<area>, forward slashes. */
  rel: string;
  /** Path relative to the repository root, forward slashes. */
  path: string;
  /** Sheet files only go when the caller asks for it. */
  optional: boolean;
}

export interface DeletePlan {
  project: string;
  subpath: string;
  files: PlannedFile[];
}

export interface DeleteResult {
  trashId: string;
  project: string;
  subpath: string;
  moved: PlannedFile[];
}

export interface ProjectTrashResult {
  trashId: string;
  project: string;
}

const SHEET_EXT = '.ts';

const areaDir = (project: string, area: Area) => `projects/${project}/${LAYOUT[area]}`;
const repoRel = (project: string, area: Area, rel: string) => `${areaDir(project, area)}/${rel}`;
const assetTrash = (project: string) => `${TRASH_DIR}/assets/${project}`;
const projectTrash = `${TRASH_DIR}/projects`;

/** Removes `from` and then each parent that is left empty, up to (not including) `stopAt`. */
async function pruneEmptyDirs(ws: Workspace, from: string, stopAt: string): Promise<void> {
  let dir = from;
  while (dir !== stopAt && dir !== '.' && dir !== '') {
    const entries = await ws.readdir(dir).catch(() => null);
    if (!entries || entries.length > 0) return;
    await ws.rmdir(dir).catch(() => {});
    dir = posix.dirname(dir);
  }
}

/** A trash id not used yet in a folder. */
async function freshTrashId(ws: Workspace, folder: string): Promise<string> {
  let id = newTrashId();
  for (let n = 1; await ws.exists(`${folder}/${id}`); n++) id = `${newTrashId()}-${n}`;
  return id;
}

/** The files a delete of this exported image would move. Only files that exist are listed. */
export async function planDelete(ws: Workspace, projectInput: unknown, subpathInput: unknown): Promise<DeletePlan> {
  const asset = assetId(subpathInput);
  const project = await ws.projectId(projectInput);

  const candidates: Array<Omit<PlannedFile, 'path'>> = [
    { kind: 'image', area: 'assets', rel: asset.path, optional: false },
    { kind: 'atlas', area: 'assets', rel: `${asset.base}.json`, optional: false },
    // The maps of a volume sheet (atlas contract 3) go with its picture, and come back with it.
    { kind: 'image', area: 'assets', rel: `${asset.base}.normal.png`, optional: false },
    { kind: 'image', area: 'assets', rel: `${asset.base}.emissive.png`, optional: false },
    { kind: 'sheet', area: 'sheets', rel: `${asset.base}${SHEET_EXT}`, optional: true },
  ];

  const files: PlannedFile[] = [];
  for (const c of candidates) {
    const path = repoRel(project, c.area, c.rel);
    if (await ws.exists(path)) files.push({ ...c, path });
  }
  if (!files.some((f) => f.kind === 'image')) throw new WorkspaceError('workspace.not-found', `No exported file at ${project}/${asset.path}.`);
  return { project, subpath: asset.path, files };
}

export async function deleteAsset(ws: Workspace, projectInput: unknown, subpathInput: unknown, opts: { deleteSheet?: boolean } = {}): Promise<DeleteResult> {
  const plan = await planDelete(ws, projectInput, subpathInput);
  const { project } = plan;
  const toMove = plan.files.filter((f) => !f.optional || opts.deleteSheet);

  const trashDir = assetTrash(project);
  const id = await freshTrashId(ws, trashDir);
  const entryDir = `${trashDir}/${id}`;

  const moved: PlannedFile[] = [];
  try {
    for (const file of toMove) {
      const to = `${entryDir}/${file.area}/${file.rel}`;
      await ws.mkdir(posix.dirname(to));
      await ws.rename(repoRel(project, file.area, file.rel), to);
      moved.push(file);
    }
  } catch (err) {
    // Put back whatever was already moved so a failed delete never leaves half an asset behind.
    for (const file of moved.reverse()) {
      await ws.rename(`${entryDir}/${file.area}/${file.rel}`, repoRel(project, file.area, file.rel)).catch(() => {});
    }
    await ws.rm(entryDir);
    throw err;
  }

  await ws.writeFile(
    `${entryDir}/manifest.json`,
    JSON.stringify({ id, project, root: 'projects', subpath: plan.subpath, deletedAt: new Date().toISOString(), files: moved.map(({ kind, area, rel }) => ({ kind, area, rel })) }, null, 2),
  );

  for (const file of moved) await pruneEmptyDirs(ws, posix.dirname(repoRel(project, file.area, file.rel)), areaDir(project, file.area));
  return { trashId: id, project, subpath: plan.subpath, moved };
}

/** Moves a trashed asset back. Refuses (and moves nothing) if any destination file exists again. */
export async function restoreAsset(ws: Workspace, projectInput: unknown, trashIdInput: unknown): Promise<{ restored: string[] }> {
  const id = parseTrashId(trashIdInput);
  const project = await ws.projectId(projectInput);
  const trashDir = assetTrash(project);
  const entryDir = `${trashDir}/${id}`;
  const manifestPath = `${entryDir}/manifest.json`;
  if (!(await ws.exists(manifestPath))) throw new WorkspaceError('workspace.not-found', `Nothing in the trash with id ${id}.`);

  const read = await ws.readJson(manifestPath, trashManifestSchema);
  if (!read.ok) throw new SchemaError(read.issues[0], 'trash manifest');
  const manifest = read.value;
  if (manifest.project !== project) throw new WorkspaceError('workspace.conflict', 'Trash manifest does not match this project.');
  if (manifest.root !== undefined && manifest.root !== 'projects') {
    throw new WorkspaceError('workspace.conflict', `The asset was deleted from ${manifest.root}/${project}, which is not where "${project}" lives now (projects/${project}).`);
  }

  // The manifest is data on disk like any other: re-validate every entry before moving.
  const pairs: Array<{ from: string; to: string }> = [];
  for (const f of manifest.files) {
    const rel = safeSubpath(f.rel);
    const to = repoRel(project, f.area, rel);
    const from = `${entryDir}/${f.area}/${rel}`;
    ws.resolve(to, 'write');
    ws.resolve(from, 'write');
    pairs.push({ from, to });
  }
  const conflicts: string[] = [];
  for (const p of pairs) if (await ws.exists(p.to)) conflicts.push(p.to);
  if (conflicts.length) throw new WorkspaceError('workspace.conflict', `Cannot restore, already exists: ${conflicts.join(', ')}`);

  for (const p of pairs) {
    await ws.mkdir(posix.dirname(p.to));
    await ws.rename(p.from, p.to);
  }
  await ws.rm(entryDir);
  // An emptied trash leaves no folders behind (.diorama-trash/assets/<project>/ and up).
  await pruneEmptyDirs(ws, trashDir, '.');
  return { restored: pairs.map((p) => p.to) };
}

/** Moves a whole project folder of projects/ to <repo>/.diorama-trash/projects/<id>/<project>, where restoreProject finds it. */
export async function deleteProject(ws: Workspace, projectInput: unknown): Promise<ProjectTrashResult> {
  const project = await ws.projectId(projectInput);
  const id = await freshTrashId(ws, projectTrash);
  await ws.mkdir(`${projectTrash}/${id}`);
  await ws.rename(`projects/${project}`, `${projectTrash}/${id}/${project}`);
  return { trashId: id, project };
}

/** Moves a trashed project back into projects/. Refuses if a project with that name is there again. */
export async function restoreProject(ws: Workspace, projectInput: unknown, trashIdInput: unknown): Promise<{ restored: string }> {
  const project = projectName(projectInput);
  const id = parseTrashId(trashIdInput);
  const from = `${projectTrash}/${id}/${project}`;
  const to = `projects/${project}`;
  if (!(await ws.exists(from))) throw new WorkspaceError('workspace.not-found', `Nothing in the trash for project "${project}" (${id}).`);
  if (await ws.exists(to)) throw new WorkspaceError('workspace.conflict', `Cannot restore, project "${project}" already exists.`);
  if (!(await ws.exists('projects'))) throw new WorkspaceError('workspace.not-found', 'There is no projects/ folder to restore into: create a project first.');
  await ws.rename(from, to);
  await ws.rm(`${projectTrash}/${id}`);
  await pruneEmptyDirs(ws, projectTrash, '.');
  return { restored: project };
}
