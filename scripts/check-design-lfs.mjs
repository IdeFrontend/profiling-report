/**
 * Ensure docs/ui/source files matching .gitattributes LFS patterns are Git LFS
 * pointers in the object store (not regular blobs). Working-tree bytes can be
 * smudged, so this reads git objects via cat-file.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1';

export function lfsGlobsFromAttributes(text) {
  const globs = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const pattern = parts[0];
    const attrs = parts.slice(1);
    if (!pattern.startsWith('docs/ui/source/')) continue;
    if (attrs.includes('-filter')) continue;
    if (!attrs.includes('filter=lfs')) continue;
    globs.push(pattern);
  }
  return globs;
}

/** Match repo globs of the form docs/ui/source/** then /*.ext. */
export function pathMatchesLfsGlob(filePath, glob) {
  const m = /^(.+)\/\*\*\/\*(\.[A-Za-z0-9]+)$/.exec(glob);
  if (!m) return false;
  const prefix = `${m[1]}/`;
  const ext = m[2].toLowerCase();
  return filePath.startsWith(prefix) && filePath.toLowerCase().endsWith(ext);
}

export function isLfsPointerBytes(buf) {
  const n = Math.min(buf.length, LFS_POINTER_PREFIX.length);
  return buf.subarray(0, n).toString('utf8') === LFS_POINTER_PREFIX;
}

export function parseLsFilesStage(buf) {
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf);
  const out = [];
  for (const rec of text.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    if (tab < 0) continue;
    const meta = rec.slice(0, tab).split(/\s+/);
    const path = rec.slice(tab + 1);
    const sha = meta[1];
    if (sha && path) out.push({ sha, path });
  }
  return out;
}

export function parseCatFileBatch(buf) {
  const blobs = [];
  let offset = 0;
  while (offset < buf.length) {
    const nl = buf.indexOf(0x0a, offset);
    if (nl < 0) break;
    const header = buf.subarray(offset, nl).toString('utf8');
    const parts = header.split(' ');
    if (parts[1] === 'missing') {
      blobs.push({ sha: parts[0], content: Buffer.alloc(0) });
      offset = nl + 1;
      continue;
    }
    const size = Number(parts[2]);
    const start = nl + 1;
    const end = start + size;
    blobs.push({ sha: parts[0], content: buf.subarray(start, end) });
    offset = end + 1; // trailing LF after payload
  }
  return blobs;
}

export function nonLfsDesignPaths(entries, globs, blobsBySha) {
  const errors = [];
  for (const { sha, path } of entries) {
    if (!globs.some((g) => pathMatchesLfsGlob(path, g))) continue;
    const content = blobsBySha.get(sha);
    if (!content || !isLfsPointerBytes(content)) {
      errors.push(`${path} is stored as a Git blob, not a Git LFS pointer`);
    }
  }
  return errors;
}

function git(root, args, input) {
  return execFileSync('git', args, {
    cwd: root,
    input,
    encoding: null,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

export function checkDesignSourceLfs(root) {
  try {
    execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return [];
  }

  const globs = lfsGlobsFromAttributes(readFileSync(join(root, '.gitattributes'), 'utf8'));
  if (!globs.length) return ['docs/ui/source has no Git LFS patterns in .gitattributes'];

  const entries = parseLsFilesStage(
    git(root, ['ls-files', '-s', '-z', '--', 'docs/ui/source']),
  ).filter((e) => globs.some((g) => pathMatchesLfsGlob(e.path, g)));
  if (!entries.length) return [];

  const shas = [...new Set(entries.map((e) => e.sha))];
  const blobs = parseCatFileBatch(git(root, ['cat-file', '--batch'], `${shas.join('\n')}\n`));
  const blobsBySha = new Map(blobs.map((b) => [b.sha, b.content]));
  return nonLfsDesignPaths(entries, globs, blobsBySha);
}
