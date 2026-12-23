#!/usr/bin/env node
// Import the 1230 Octo design archive into docs/ui/source/1230.
// Usage: node scripts/design-import-1230.mjs [zip] [output-root] [temp-work-dir]
// Layout: <screen>/{index.html,arkUIDSL.json,screenshot.png} + _shared/{assets,fonts,tailwind-play.js}.
import {
  existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, statSync,
  renameSync, cpSync, realpathSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, resolve, extname, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rewriteAssetRefs } from './design-asset-refs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_SHARED = join(ROOT, 'docs/ui/source/1230/_shared');
const DEFAULT_ZIP = '/home/ll1r1k1337/Downloads/octo-1230-v207-all.zip';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function normalizeEntryPath(entry) {
  let p = String(entry).replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').includes('..')) {
    throw new Error(`unsafe archive entry: ${entry}`);
  }
  return p;
}

export function unescapeHtml(text) {
  return String(text)
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function detectAssetExtension(data) {
  const b = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (b.length >= 8 && b.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  const text = b.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^<svg[\s>]/i.test(text)) return 'svg';
  if (/^<\?xml[\s\S]*?<svg[\s>]/i.test(text)) return 'svg';
  if (/^<!--[\s\S]*?<svg[\s>]/i.test(text)) return 'svg';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length >= 6 && /^GIF8[79]a/.test(b.subarray(0, 6).toString('latin1'))) return 'gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF'
    && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

export function imageDimensions(data) {
  const b = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const ext = detectAssetExtension(b);
  if (ext === 'png') {
    if (b.length < 24) return null;
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  }
  if (ext === 'svg') {
    const s = b.toString('utf8');
    const tag = s.match(/<svg\b[^>]*>/i);
    if (!tag) return null;
    const attr = (name) => {
      const m = tag[0].match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i'));
      return m ? m[1] : null;
    };
    const w = attr('width');
    const h = attr('height');
    if (w && h) {
      const nw = parseFloat(w);
      const nh = parseFloat(h);
      if (Number.isFinite(nw) && Number.isFinite(nh)) return [nw, nh];
    }
    const vb = attr('viewBox');
    if (vb) {
      const parts = vb.trim().split(/[\s,]+/).map(Number);
      if (parts.length >= 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3])) {
        return [parts[2], parts[3]];
      }
    }
  }
  return null;
}

export function sharedAssetName(data, ext) {
  const b = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const hash = createHash('sha1').update(b).digest('hex').slice(0, 12);
  return `${hash}.${ext}`;
}

// Encode the first scheme letter as an XML character reference so raw SVG text
// has no http(s):// URL while XML parsers still resolve the same namespace URI.
export function neutralizeSvgExternalUrls(svg) {
  return String(svg).replace(/https?:\/\//gi, (scheme) => `&#${scheme.charCodeAt(0)};${scheme.slice(1)}`);
}

export function minifyHtmlBetweenTags(html) {
  // Only remove indentation/newline whitespace between tags; preserve inline text spaces.
  return String(html).replace(/>[ \t\r\n]*\n[ \t\r\n]*</g, '><');
}

export function chooseAsset({ requestedExt, png = null, svg = null } = {}) {
  const normalize = (candidate, fallbackExt) => {
    if (!candidate) return null;
    const data = Buffer.isBuffer(candidate.data) ? candidate.data : Buffer.from(candidate.data);
    const ext = detectAssetExtension(data) || fallbackExt;
    const dims = candidate.width != null && candidate.height != null
      ? [candidate.width, candidate.height]
      : imageDimensions(data);
    return {
      ...candidate,
      data,
      ext,
      width: dims ? dims[0] : null,
      height: dims ? dims[1] : null,
      priority: candidate.priority ?? 0,
    };
  };
  const candidates = [normalize(svg, 'svg'), normalize(png, 'png')].filter(Boolean);
  const pick = (ext) => candidates
    .filter((c) => c.ext === ext)
    .sort((a, b) => a.priority - b.priority)[0] || null;
  const effectiveSvg = pick('svg');
  const effectivePng = pick('png');
  const req = requestedExt || (effectivePng ? '.png' : '.svg');
  if (req === '.svg') {
    if (effectiveSvg) return { kind: 'svg', candidate: effectiveSvg, pngDropped: false, pngKept: false };
    if (effectivePng) return { kind: 'png', candidate: effectivePng, pngDropped: false, pngKept: false };
    return null;
  }
  if (effectiveSvg) return { kind: 'svg', candidate: effectiveSvg, pngDropped: true, pngKept: false };
  if (effectivePng) return { kind: 'png', candidate: effectivePng, pngDropped: false, pngKept: true };
  return null;
}

function isAssetRef(value) {
  return typeof value === 'string' && /^assets\/[^/]+$/.test(value);
}

function collectHtmlRefs(html) {
  const text = unescapeHtml(html);
  const refs = new Set();
  for (const m of text.matchAll(/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const v = m[1] ?? m[2];
    if (isAssetRef(v)) refs.add(v);
  }
  for (const m of text.matchAll(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const cls = m[1] ?? m[2];
    for (const u of cls.matchAll(/background-image\s*:\s*url\(([^)]*)\)/gi)) {
      const raw = u[1].trim();
      const v = raw.replace(/^(['"])(.*)\1$/, '$2');
      if (isAssetRef(v)) refs.add(v);
    }
  }
  return refs;
}

function walkJson(value, onSrc) {
  if (Array.isArray(value)) {
    for (const item of value) walkJson(item, onSrc);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'src' && typeof item === 'string') onSrc(item);
      else walkJson(item, onSrc);
    }
  }
}

function collectJsonRefs(json) {
  const refs = new Set();
  walkJson(json, (src) => { if (isAssetRef(src)) refs.add(src); });
  return refs;
}

function rewriteJsonSrc(value, refMap) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = rewriteJsonSrc(value[i], refMap);
    return value;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'src' && typeof item === 'string' && refMap.has(item)) {
        value[key] = refMap.get(item);
      } else {
        value[key] = rewriteJsonSrc(item, refMap);
      }
    }
  }
  return value;
}

const EXTERNAL_URL_RE = /https?:\/\/[^\s"'()<>]+/gi;

export function findJsonExternalUrls(value, basePath = '') {
  const found = [];
  const walk = (node, path) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, `${path}[${index}]`));
    } else if (node && typeof node === 'object') {
      for (const [key, item] of Object.entries(node)) {
        const childPath = path ? `${path}.${key}` : key;
        if (typeof item === 'string') {
          for (const match of item.matchAll(EXTERNAL_URL_RE)) {
            found.push({ path: childPath, url: match[0] });
          }
        } else {
          walk(item, childPath);
        }
      }
    }
  };
  walk(value, basePath);
  return found;
}

// Rewrite or drop every external http(s) URL in JSON string values.
// resolveLocal(basename, url) returns a local target or null.
export function cleanJsonExternalUrls(value, resolveLocal) {
  const changes = [];
  const cleanString = (text, path) => {
    const urls = [...new Set([...text.matchAll(EXTERNAL_URL_RE)].map((m) => m[0]))];
    if (!urls.length) return { keep: true, value: text };
    const replacements = [];
    const unresolved = [];
    for (const url of urls) {
      const pathname = url.split(/[?#]/)[0].replace(/[.,;:]+$/, '');
      const name = pathname.split('/').pop() || '';
      const target = resolveLocal(name, url);
      if (target) replacements.push([url, target]);
      else unresolved.push(url);
    }
    if (unresolved.length) {
      for (const url of urls) {
        changes.push({ path, url: url.split(/[?#]/)[0].replace(/[.,;:]+$/, ''), action: 'dropped' });
      }
      return { keep: false };
    }
    let out = text;
    for (const [url, target] of replacements) out = out.split(url).join(target);
    for (const [url, target] of replacements) {
      const cleanUrl = url.split(/[?#]/)[0].replace(/[.,;:]+$/, '');
      changes.push({ path, url: cleanUrl, action: 'rewritten', target });
    }
    return { keep: true, value: out };
  };
  const walk = (node, path) => {
    if (Array.isArray(node)) {
      const out = [];
      node.forEach((item, index) => {
        const childPath = `${path}[${index}]`;
        if (typeof item === 'string') {
          const result = cleanString(item, childPath);
          if (result.keep) out.push(result.value);
        } else {
          out.push(walk(item, childPath));
        }
      });
      return out;
    }
    if (node && typeof node === 'object') {
      const out = {};
      for (const [key, item] of Object.entries(node)) {
        const childPath = path ? `${path}.${key}` : key;
        if (typeof item === 'string') {
          const result = cleanString(item, childPath);
          if (result.keep) out[key] = result.value;
        } else {
          out[key] = walk(item, childPath);
        }
      }
      return out;
    }
    return node;
  };
  const cleaned = walk(value, '');
  return { value: cleaned, changes };
}

function sortedDir(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name)
    .sort();
}

function sortedSubdirs(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

function extractArchive(zipPath, tempDir) {
  const dest = join(tempDir, 'archive');
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const py = [
    'import os, sys, zipfile',
    'src, dst = sys.argv[1], sys.argv[2]',
    'def norm(name):',
    "    p = name.replace('\\\\', '/')",
    "    while p.startswith('./'): p = p[2:]",
    "    if p.startswith('/') or (len(p) > 1 and p[1] == ':') or '..' in p.split('/'):",
    "        raise SystemExit('unsafe archive entry: ' + name)",
    '    return p',
    'with zipfile.ZipFile(src) as z:',
    '    for info in sorted(z.infolist(), key=lambda i: i.filename):',
    '        p = norm(info.filename)',
    "        if not p or p.endswith('/'): continue",
    "        out = os.path.join(dst, *p.split('/'))",
    '        os.makedirs(os.path.dirname(out), exist_ok=True)',
    "        with z.open(info) as r, open(out, 'wb') as w:",
    '            while True:',
    '                b = r.read(1 << 20)',
    '                if not b: break',
    '                w.write(b)',
  ].join('\n');
  execFileSync('python3', ['-c', py, zipPath, dest], { stdio: ['ignore', 'ignore', 'inherit'] });
  return dest;
}

function loadSharedSources(archiveDir) {
  const fonts = new Map();
  const fontDirs = [join(archiveDir, '_shared/fonts'), join(REPO_SHARED, 'fonts')];
  for (const dir of fontDirs) {
    for (const name of sortedDir(dir)) {
      if (!fonts.has(name)) fonts.set(name, readFileSync(join(dir, name)));
    }
  }
  const tailwindCandidates = [
    join(archiveDir, '_shared/tailwind-play.js'),
    join(REPO_SHARED, 'tailwind-play.js'),
  ];
  const tailwindPath = tailwindCandidates.find((p) => existsSync(p));
  if (!tailwindPath) throw new Error('missing tailwind-play.js in archive _shared and repository 1230 _shared');
  return { fonts, tailwind: readFileSync(tailwindPath) };
}

export function applyHtmlFixes(html, {
  fonts, missingFonts, sharedFonts, resolveRemote = () => null, changes = [],
}) {
  let out = html;
  // Remote tailwind script -> local shared copy.
  out = out.replace(
    /(<script\b[^>]*\bsrc\s*=\s*)(["'])(https?:\/\/[^"']*tailwind[^"']*)\2/gi,
    '$1"../_shared/tailwind-play.js"',
  );
  // Remote font-face URLs -> local files that exist; drop blocks for missing fonts.
  out = out.replace(/@font-face\s*\{[\s\S]*?\}\s*/gi, (block) => {
    const urlMatch = block.match(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"]+))\s*\)/i);
    if (!urlMatch) return block;
    const url = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3]).trim();
    if (!/^https?:\/\//i.test(url)) return block;
    const name = basename(url.split(/[?#]/)[0]);
    const data = fonts.get(name);
    if (!data) {
      missingFonts.add(name);
      return '';
    }
    sharedFonts.set(name, data);
    return block.replace(url, `../_shared/fonts/${name}`);
  });
  // Remove the extra canvas margin class only (not mt-[24px] or similar).
  out = out.replace(/(^|[\s"'])m-\[24px\](?=[\s"'])/g, '$1');
  const record = (url, target) => {
    if (target) changes.push({ url, action: 'rewritten', target });
    else changes.push({ url, action: 'dropped' });
    return target;
  };
  // Remote <img> tags: rewrite to a local shared asset or drop the tag.
  out = out.replace(/<img\b[^>]*?\bsrc\s*=\s*(["'])(https?:\/\/[^"']*)\1[^>]*>/gi, (tag, quote, url) => {
    const target = record(url, resolveRemote(basename(url.split(/[?#]/)[0]), url));
    return target ? tag.split(url).join(target) : '';
  });
  // Remaining remote CSS url() references: rewrite or neutralize.
  out = out.replace(/url\(\s*(["']?)(https?:\/\/[^)"'\s]+)\1\s*\)/gi, (full, quote, url) => {
    const target = record(url, resolveRemote(basename(url.split(/[?#]/)[0]), url));
    return target ? `url(${quote}${target}${quote})` : 'none';
  });
  // Strip any other external URL left in attributes, comments, or inline text.
  out = out.replace(EXTERNAL_URL_RE, (url) => {
    const target = record(url, resolveRemote(basename(url.split(/[?#]/)[0]), url));
    return target || '';
  });
  return out;
}

function canonicalPath(p) {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

export function assertSafeRoots({ outRoot, tempRoot, root = ROOT, home = homedir() }) {
  const rRoot = canonicalPath(root);
  const rHome = canonicalPath(home);
  const rOut = canonicalPath(outRoot);
  const rTemp = canonicalPath(tempRoot);
  const contains = (parent, child) => child === parent || child.startsWith(parent === '/' ? '/' : `${parent}${sep}`);
  const unsafe = (p) => p === '/' || p === rRoot || p === rHome || contains(p, rRoot);
  if (unsafe(rOut)) throw new Error(`refusing unsafe output root: ${outRoot}`);
  if (unsafe(rTemp)) throw new Error(`refusing unsafe temp root: ${tempRoot}`);
  if (contains(rTemp, rOut) || contains(rOut, rTemp)) {
    throw new Error(`output root and temp root overlap: ${outRoot} / ${tempRoot}`);
  }
  return { outRoot: rOut, tempRoot: rTemp };
}

function main() {
  const zipPath = resolve(process.argv[2] || DEFAULT_ZIP);
  const { outRoot, tempRoot } = assertSafeRoots({
    outRoot: process.argv[3] || join(ROOT, 'docs/ui/source/1230'),
    tempRoot: process.argv[4] || '/tmp/opencode/design-import-1230-work',
  });
  if (!existsSync(zipPath)) throw new Error(`zip not found: ${zipPath}`);
  const stagingRoot = join(tempRoot, 'output');

  rmSync(tempRoot, { recursive: true, force: true });
  mkdirSync(stagingRoot, { recursive: true });
  let archiveDir;
  try {
    archiveDir = extractArchive(zipPath, tempRoot);
    const sharedSources = loadSharedSources(archiveDir);
    const screens = sortedSubdirs(archiveDir).filter((name) => !name.startsWith('_'));

    // Build into staging so a failed import never clears or partially overwrites the output root.
    mkdirSync(join(stagingRoot, '_shared/assets'), { recursive: true });
    mkdirSync(join(stagingRoot, '_shared/fonts'), { recursive: true });
    writeFileSync(join(stagingRoot, '_shared/tailwind-play.js'), sharedSources.tailwind);

    const missingFonts = new Set();
    const sharedFonts = new Map();
    const sharedAssets = new Map(); // name -> Buffer
    const prefixOwner = new Map(); // 12-hex prefix -> full sha1
    const stats = {
      screens: 0, pngDropped: 0, pngKept: 0, svg: 0, unreferenced: 0,
      remoteDropped: 0, remoteRewritten: 0, remainingExternalUrls: 0,
    };
    const registerSharedAsset = (data, ext) => {
      const output = ext === 'svg'
        ? Buffer.from(neutralizeSvgExternalUrls(data.toString('utf8')), 'utf8')
        : data;
      const name = sharedAssetName(output, ext);
      const fullHash = createHash('sha1').update(output).digest('hex');
      const prefix = name.split('.')[0];
      if (prefixOwner.has(prefix) && prefixOwner.get(prefix) !== fullHash) {
        throw new Error(`12-hex asset hash collision: ${name}`);
      }
      prefixOwner.set(prefix, fullHash);
      const existing = sharedAssets.get(name);
      if (existing && !existing.equals(output)) {
        throw new Error(`asset name collision with different content: ${name}`);
      }
      sharedAssets.set(name, output);
      return name;
    };

    for (const screen of screens) {
      const screenSrc = join(archiveDir, screen);
      const exportDir = join(screenSrc, 'octo-mcp-html-export');
      const htmlPath = join(exportDir, 'index.html');
      const jsonPath = join(exportDir, 'arkUIDSL.json');
      if (!existsSync(htmlPath) || !existsSync(jsonPath)) {
        throw new Error(`missing octo-mcp-html-export files for screen ${screen}`);
      }
      const htmlRaw = readFileSync(htmlPath, 'utf8');
      const jsonRaw = readFileSync(jsonPath, 'utf8');
      const json = JSON.parse(jsonRaw);
      const refs = new Set([...collectHtmlRefs(htmlRaw), ...collectJsonRefs(json)]);

      // Candidate assets per basename: screen assets win over wrong-default assets.
      const screenAssetsDir = join(screenSrc, 'assets');
      const wrongAssetsDir = join(screenSrc, 'wrong-default-html-export/assets');
      const index = new Map();
      for (const dir of [screenAssetsDir, wrongAssetsDir]) {
        if (!existsSync(dir)) continue;
        const priority = dir === screenAssetsDir ? 0 : 1;
        for (const name of sortedDir(dir)) {
          const ext = extname(name).toLowerCase();
          if (ext !== '.png' && ext !== '.svg') continue;
          const base = basename(name, ext);
          if (!index.has(base)) index.set(base, {});
          const slot = index.get(base);
          if (!slot[ext]) slot[ext] = { path: join(dir, name), priority };
        }
      }

      const readCandidate = (entry) => {
        if (!entry) return null;
        const data = readFileSync(entry.path);
        const dims = imageDimensions(data);
        return {
          data,
          filename: basename(entry.path),
          priority: entry.priority,
          width: dims ? dims[0] : null,
          height: dims ? dims[1] : null,
        };
      };

      const refMap = new Map();
      const referencedBases = new Set();
      for (const ref of [...refs].sort()) {
        const filename = ref.slice('assets/'.length);
        const reqExt = extname(filename).toLowerCase();
        const base = basename(filename, reqExt);
        referencedBases.add(base);
        const slots = index.get(base) || {};
        const png = readCandidate(slots['.png']);
        const svg = readCandidate(slots['.svg']);
        const chosen = chooseAsset({ requestedExt: reqExt, png, svg });
        if (!chosen) throw new Error(`missing referenced asset ${screen}/${ref}`);
        const name = registerSharedAsset(chosen.candidate.data, chosen.kind);
        refMap.set(ref, `../_shared/assets/${name}`);

        stats.svg += chosen.kind === 'svg' ? 1 : 0;
        if (reqExt === '.png') {
          if (chosen.pngDropped) stats.pngDropped++;
          if (chosen.pngKept) stats.pngKept++;
        }
      }

      // Drop unreferenced assets from both the screen assets and wrong-default assets.
      for (const dir of [screenAssetsDir, wrongAssetsDir]) {
        for (const name of sortedDir(dir)) {
          const ext = extname(name).toLowerCase();
          if (ext !== '.png' && ext !== '.svg') continue;
          if (!referencedBases.has(basename(name, ext))) stats.unreferenced++;
        }
      }

      const resolveRemote = (name) => {
        if (!name || name !== basename(name) || name === '.' || name === '..') return null;
        for (const dir of [screenAssetsDir, wrongAssetsDir]) {
          const candidate = join(dir, name);
          if (!existsSync(candidate) || !statSync(candidate).isFile()) continue;
          const data = readFileSync(candidate);
          const ext = detectAssetExtension(data) || extname(name).slice(1).toLowerCase();
          const sharedName = registerSharedAsset(data, ext);
          return `../_shared/assets/${sharedName}`;
        }
        return null;
      };
      const htmlRemoteChanges = [];
      let html = applyHtmlFixes(htmlRaw, {
        fonts: sharedSources.fonts,
        missingFonts,
        sharedFonts,
        resolveRemote,
        changes: htmlRemoteChanges,
      });
      for (const change of htmlRemoteChanges) {
        if (change.action === 'rewritten') {
          console.log(`Remote URL rewritten: ${screen}:index.html ${change.url} -> ${change.target}`);
        } else {
          console.log(`Remote URL dropped: ${screen}:index.html ${change.url}`);
        }
      }
      stats.remoteDropped += htmlRemoteChanges.filter((c) => c.action === 'dropped').length;
      stats.remoteRewritten += htmlRemoteChanges.filter((c) => c.action === 'rewritten').length;
      for (const [ref, target] of [...refMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        html = rewriteAssetRefs(html, ref.slice('assets/'.length), target);
      }
      html = minifyHtmlBetweenTags(html);
      const remoteCleanup = cleanJsonExternalUrls(json, resolveRemote);
      for (const change of remoteCleanup.changes) {
        if (change.action === 'rewritten') {
          console.log(`Remote URL rewritten: ${screen}:${change.path} ${change.url} -> ${change.target}`);
        } else {
          console.log(`Remote URL dropped: ${screen}:${change.path} ${change.url}`);
        }
      }
      stats.remoteDropped += remoteCleanup.changes.filter((c) => c.action === 'dropped').length;
      stats.remoteRewritten += remoteCleanup.changes.filter((c) => c.action === 'rewritten').length;
      const cleanedJson = rewriteJsonSrc(remoteCleanup.value, refMap);
      stats.remainingExternalUrls += findJsonExternalUrls(cleanedJson).length;
      const jsonOut = JSON.stringify(cleanedJson);

      const screenOut = join(stagingRoot, screen);
      mkdirSync(screenOut, { recursive: true });
      writeFileSync(join(screenOut, 'index.html'), html);
      writeFileSync(join(screenOut, 'arkUIDSL.json'), jsonOut);
      const screenshotPath = join(screenSrc, 'screenshot.png');
      if (!existsSync(screenshotPath)) throw new Error(`missing screenshot.png for screen ${screen}`);
      writeFileSync(join(screenOut, 'screenshot.png'), readFileSync(screenshotPath));
      stats.screens++;
    }

    for (const name of [...sharedAssets.keys()].sort()) {
      writeFileSync(join(stagingRoot, '_shared/assets', name), sharedAssets.get(name));
    }
    for (const name of [...sharedFonts.keys()].sort()) {
      writeFileSync(join(stagingRoot, '_shared/fonts', name), sharedFonts.get(name));
    }

    const missing = [...missingFonts].sort();
    if (stats.remainingExternalUrls > 0) {
      throw new Error(`${stats.remainingExternalUrls} external URLs remain in arkUIDSL.json output`);
    }
    rmSync(outRoot, { recursive: true, force: true });
    mkdirSync(dirname(outRoot), { recursive: true });
    try {
      renameSync(stagingRoot, outRoot);
    } catch (err) {
      if (err.code !== 'EXDEV') throw err;
      cpSync(stagingRoot, outRoot, { recursive: true });
    }
    console.log(
      `Summary: screens=${stats.screens}, png dropped in favor of svg=${stats.pngDropped}, `
      + `png kept=${stats.pngKept}, svg=${stats.svg}, unique shared assets=${sharedAssets.size}, `
      + `unreferenced assets dropped=${stats.unreferenced}, `
      + `dropped remote images=${stats.remoteDropped}, rewritten remote images=${stats.remoteRewritten}, `
      + `remaining external URLs=${stats.remainingExternalUrls}, `
      + `missing fonts=${missing.length ? missing.join(',') : 'none'}`,
    );
    if (missing.length) {
      for (const name of missing) console.log(`Gap: missing font ${name}; removed its @font-face block`);
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
