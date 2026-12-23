#!/usr/bin/env node
// Import the 1230 Octo design archive into docs/ui/source/1230.
// Usage: node scripts/design-import-1230.mjs [zip] [output-root] [temp-work-dir]
// Layout: <screen>/{index.html,arkUIDSL.json,screenshot.png} + _shared/{assets,fonts,tailwind-play.js}.
import {
  existsSync, lstatSync, readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, statSync,
  renameSync, cpSync, realpathSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve, extname, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rewriteAssetRefs } from './design-asset-refs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_SHARED = join(ROOT, 'docs/ui/source/1230/_shared');
const DEFAULT_ZIP = join(homedir(), 'Downloads/octo-1230-v207-all.zip');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const ZIP_LIMITS = {
  maxEntries: 10000,
  maxEntryBytes: 128 * 1024 * 1024,
  maxTotalBytes: 512 * 1024 * 1024,
  maxCompressionRatio: 100,
};

export function normalizeEntryPath(entry) {
  let p = String(entry).replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').includes('..')) {
    throw new Error(`unsafe archive entry: ${entry}`);
  }
  return p;
}

const NAMED_HTML_ENTITIES = {
  quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', nbsp: '\u00a0',
};

function decodeEntityToken(body) {
  if (body[0] === '#') {
    const code = body[1].toLowerCase() === 'x'
      ? parseInt(body.slice(2), 16)
      : parseInt(body.slice(1), 10);
    return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : null;
  }
  const named = NAMED_HTML_ENTITIES[body.toLowerCase()];
  return named ?? null;
}

export function decodeHtmlEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (whole, body) => (
    decodeEntityToken(body) ?? whole
  ));
}

export function unescapeHtml(text) {
  return decodeHtmlEntities(String(text));
}

// Decode HTML entities and CSS/JS escapes while mapping each decoded code unit
// back to its raw span, so raw output can be rewritten without re-encoding.
function decodeTextWithMap(raw) {
  const s = String(raw);
  let out = '';
  const map = [];
  const push = (str, start, end) => {
    if (!str) return;
    out += str;
    for (let k = 0; k < str.length; k++) map.push({ start, end });
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '&') {
      const m = /^&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/i.exec(s.slice(i, i + 40));
      if (m) {
        const token = decodeEntityToken(m[1]);
        if (token != null) {
          push(token, i, i + m[0].length);
          i += m[0].length;
          continue;
        }
      }
    } else if (ch === '\\') {
      let m = /^\\u\{([0-9a-f]{1,6})\}/i.exec(s.slice(i, i + 12));
      if (!m) m = /^\\u([0-9a-f]{4})/i.exec(s.slice(i, i + 8));
      if (!m) m = /^\\x([0-9a-f]{2})/i.exec(s.slice(i, i + 6));
      if (m) {
        const code = parseInt(m[1], 16);
        if (Number.isFinite(code) && code <= 0x10ffff) {
          push(String.fromCodePoint(code), i, i + m[0].length);
          i += m[0].length;
          continue;
        }
      }
      if (s[i + 1] === '/') {
        push('/', i, i + 2);
        i += 2;
        continue;
      }
      m = /^\\([0-9a-f]{1,6})(\r\n|[ \t\r\n\f])?/i.exec(s.slice(i, i + 16));
      if (m) {
        const code = parseInt(m[1], 16);
        const decoded = Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : '';
        push(decoded, i, i + m[0].length);
        i += m[0].length;
        continue;
      }
      if (i + 1 < s.length && s[i + 1] !== '\n' && s[i + 1] !== '\r') {
        push(s[i + 1], i, i + 2);
        i += 2;
        continue;
      }
    }
    push(ch, i, i + 1);
    i++;
  }
  return { text: out, map };
}

function decodeTextAndMap(raw, passes = 2) {
  let text = String(raw);
  let map = [];
  for (let i = 0; i < text.length; i++) map.push({ start: i, end: i + 1 });
  for (let pass = 0; pass < passes; pass++) {
    const next = decodeTextWithMap(text);
    if (next.text === text) break;
    const prev = map;
    map = next.map.map(({ start, end }) => ({
      start: prev[start]?.start ?? start,
      end: prev[Math.max(0, end - 1)]?.end ?? end,
    }));
    text = next.text;
  }
  return { text, map };
}

function decodeForScan(value) {
  return decodeTextAndMap(value, 2).text;
}

function maskIgnoredUrls(text) {
  const blank = (m) => ' '.repeat(m.length);
  return text
    .replace(/\bxmlns(?::[\w-]+)?\s*=\s*(?:"[^"]*"|'[^']*')/gi, blank)
    .replace(/<!DOCTYPE[^>]*>/gi, blank)
    .replace(/\bdata:[^"'\s)]*/gi, (m) => `data:${' '.repeat(Math.max(0, m.length - 5))}`);
}

const HTTP_URL_RE = /\bhttps?:\/\/[^\s"'<>)\\}]+/gi;
const PROTOCOL_RELATIVE_RE = new RegExp(
  '(?<![:\\w./-])//(?![/*])(?:'
  + '\\[[0-9a-f:.]+\\]|localhost'
  + '|[a-z0-9-]+(?:\\.[a-z0-9-]+)+'
  + '|[a-z0-9-]+(?=:\\d+)'
  + ')(?::\\d+)?(?:/[^\\s"\'<>)\\\\}]*)?',
  'gi',
);

function collectUrlMatches(text) {
  const matches = [];
  const seen = new Set();
  for (const re of [HTTP_URL_RE, PROTOCOL_RELATIVE_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const key = `${m.index}:${m[0].length}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({ index: m.index, url: m[0] });
    }
  }
  return matches.sort((a, b) => a.index - b.index);
}

export function findExternalUrls(text) {
  const decoded = decodeForScan(text);
  const matches = collectUrlMatches(maskIgnoredUrls(decoded));
  return [...new Set(matches.map((m) => m.url))];
}

export function transformExternalUrls(text, replacer) {
  const raw = String(text);
  const { text: decoded, map } = decodeTextAndMap(raw, 2);
  const matches = collectUrlMatches(maskIgnoredUrls(decoded));
  if (!matches.length) return raw;
  let out = raw;
  for (let i = matches.length - 1; i >= 0; i--) {
    const { index, url } = matches[i];
    const first = map[index];
    const last = map[index + url.length - 1];
    if (!first || !last) continue;
    const replacement = replacer(url, out.slice(first.start, last.end));
    out = out.slice(0, first.start) + (replacement ?? '') + out.slice(last.end);
  }
  return out;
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

const KNOWN_XML_NAMESPACES = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xlink',
  'https://www.w3.org/1999/xlink',
  'http://www.w3.org/XML/1998/namespace',
  'http://www.w3.org/1999/XSL/Transform',
  'http://www.w3.org/1999/xhtml',
]);

function encodeScheme(url) {
  return url.replace(/^https?/i, (scheme) => `&#${scheme.charCodeAt(0)};${scheme.slice(1)}`);
}

// Preserve only known XML namespace URIs (scheme-encoded so raw SVG text has no
// http(s):// while XML parsers resolve the same URI). Strip every other external
// reference in attributes, style text, and CSS url()/@import rules.
export function neutralizeSvgExternalUrls(svg) {
  let out = String(svg);
  out = out.replace(
    /(\s*)(\bxmlns(?::[\w-]+)?\s*=\s*)(["'])([\s\S]*?)\3/gi,
    (full, ws, prefix, quote, rawValue) => {
      const decoded = decodeForScan(rawValue).trim();
      if (!KNOWN_XML_NAMESPACES.has(decoded)) return '';
      return `${ws}${prefix}${quote}${encodeScheme(decoded)}${quote}`;
    },
  );
  out = out.replace(
    /@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')[^;]*;?/gi,
    (rule) => (findExternalUrls(rule).length ? '' : rule),
  );
  out = out.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi, (full, dq, sq, raw) => {
    const decoded = decodeForScan(dq ?? sq ?? raw ?? '').trim()
      .replace(/^(['"])([\s\S]*)\1$/, '$2');
    return findExternalUrls(decoded).length ? 'none' : full;
  });
  out = out.replace(/<[A-Za-z][^>]*>/g, (tag) => tag.replace(
    /(\s+)([A-Za-z_:][\w:.-]*)\s*=\s*(["'])([\s\S]*?)\3/g,
    (full, ws, name, quote, rawValue) => {
      if (/^xmlns(?::|$)/i.test(name)) return full;
      return findExternalUrls(decodeForScan(rawValue)).length ? '' : full;
    },
  ));
  out = transformExternalUrls(out, () => '');
  return out;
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
  for (const m of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*?))\s*\)/gi)) {
    const v = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (isAssetRef(v)) refs.add(v);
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

export function findJsonExternalUrls(value, basePath = '') {
  const found = [];
  const walk = (node, path) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, `${path}[${index}]`));
    } else if (node && typeof node === 'object') {
      for (const [key, item] of Object.entries(node)) {
        const childPath = path ? `${path}.${key}` : key;
        if (typeof item === 'string') {
          for (const url of findExternalUrls(item)) {
            found.push({ path: childPath, url });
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

// Rewrite or drop every external URL in JSON string values.
// resolveLocal(basename, url) returns a local target or null.
export function cleanJsonExternalUrls(value, resolveLocal) {
  const changes = [];
  const cleanString = (text, path) => {
    const urls = findExternalUrls(text);
    if (!urls.length) return { keep: true, value: text };
    const targets = new Map();
    const unresolved = [];
    for (const url of urls) {
      const cleanUrl = url.split(/[?#]/)[0].replace(/[.,;:]+$/, '');
      const name = cleanUrl.split('/').pop() || '';
      const target = resolveLocal(name, url);
      if (target) targets.set(url, target);
      else unresolved.push(url);
    }
    if (unresolved.length) {
      for (const url of unresolved) {
        changes.push({ path, url: url.split(/[?#]/)[0].replace(/[.,;:]+$/, ''), action: 'dropped' });
      }
      return { keep: false };
    }
    const out = transformExternalUrls(text, (url) => {
      const cleanUrl = url.split(/[?#]/)[0].replace(/[.,;:]+$/, '');
      const target = targets.get(url);
      changes.push({ path, url: cleanUrl, action: 'rewritten', target });
      return target;
    });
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

export function isScreenDirName(name) {
  return !String(name).startsWith('_') && !String(name).startsWith('.');
}

function listArchiveEntries(zipPath) {
  const py = [
    'import json, sys, zipfile',
    'with zipfile.ZipFile(sys.argv[1]) as z:',
    '    print(json.dumps([{"name": i.filename, "file_size": i.file_size, "compress_size": i.compress_size} for i in z.infolist()]))',
  ].join('\n');
  const raw = execFileSync('python3', ['-c', py, zipPath], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(raw);
}

function validateArchiveEntries(zipPath) {
  const entries = listArchiveEntries(zipPath);
  let fileCount = 0;
  let totalBytes = 0;
  for (const info of entries) {
    const safe = normalizeEntryPath(info.name);
    if (!safe || safe.endsWith('/')) continue;
    fileCount++;
    if (fileCount > ZIP_LIMITS.maxEntries) {
      throw new Error(`archive has more than ${ZIP_LIMITS.maxEntries} entries`);
    }
    const size = Number(info.file_size) || 0;
    const compressed = Number(info.compress_size) || 0;
    if (size > ZIP_LIMITS.maxEntryBytes) {
      throw new Error(`archive entry exceeds size limit: ${info.name}`);
    }
    totalBytes += size;
    if (totalBytes > ZIP_LIMITS.maxTotalBytes) {
      throw new Error('archive exceeds total uncompressed size limit');
    }
    if (size > 0 && size / Math.max(compressed, 1) > ZIP_LIMITS.maxCompressionRatio) {
      throw new Error(`archive entry exceeds compression ratio limit: ${info.name}`);
    }
  }
}

function extractArchive(zipPath, tempDir) {
  const dest = join(tempDir, 'archive');
  validateArchiveEntries(zipPath);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const py = [
    'import os, sys, zipfile',
    'src, dst = sys.argv[1], sys.argv[2]',
    'max_entries, max_entry, max_total, max_ratio = int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5]), float(sys.argv[6])',
    'def norm(name):',
    "    p = name.replace('\\\\', '/')",
    "    while p.startswith('./'): p = p[2:]",
    "    if p.startswith('/') or (len(p) > 1 and p[1] == ':') or '..' in p.split('/'):",
    "        raise SystemExit('unsafe archive entry: ' + name)",
    '    return p',
    'count = 0',
    'total = 0',
    'with zipfile.ZipFile(src) as z:',
    '    for info in sorted(z.infolist(), key=lambda i: i.filename):',
    '        p = norm(info.filename)',
    "        if not p or p.endswith('/'): continue",
    '        count += 1',
    "        if count > max_entries: raise SystemExit('archive entry count limit exceeded')",
    "        if info.file_size > max_entry: raise SystemExit('archive entry size limit exceeded: ' + info.filename)",
    "        if info.file_size > 0 and info.file_size / max(info.compress_size, 1) > max_ratio:",
    "            raise SystemExit('archive compression ratio limit exceeded: ' + info.filename)",
    "        out = os.path.join(dst, *p.split('/'))",
    '        os.makedirs(os.path.dirname(out), exist_ok=True)',
    '        written = 0',
    "        with z.open(info) as r, open(out, 'wb') as w:",
    '            while True:',
    '                b = r.read(1 << 20)',
    '                if not b: break',
    '                written += len(b)',
    '                total += len(b)',
    "                if written > max_entry: raise SystemExit('archive entry size limit exceeded: ' + info.filename)",
    "                if total > max_total: raise SystemExit('archive total size limit exceeded')",
    '                w.write(b)',
  ].join('\n');
  execFileSync('python3', ['-c', py, zipPath, dest,
    String(ZIP_LIMITS.maxEntries), String(ZIP_LIMITS.maxEntryBytes),
    String(ZIP_LIMITS.maxTotalBytes), String(ZIP_LIMITS.maxCompressionRatio),
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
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

function findTagAttr(tag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  if (!m) return null;
  return { raw: m[1] ?? m[2] ?? m[3] ?? '', match: m[0] };
}

function cleanCssUrlValue(rawInside) {
  const decoded = decodeForScan(rawInside).trim();
  const stripped = decoded.replace(/^(['"])([\s\S]*)\1$/, '$2');
  const quote = /^['"]/.test(decoded) ? decoded[0] : '';
  return { decoded: stripped, quote };
}

export function applyHtmlFixes(html, {
  fonts, missingFonts, sharedFonts, resolveRemote = () => null, changes = [],
}) {
  let out = String(html);
  // Remote tailwind script -> local shared copy (including protocol-relative/encoded URLs).
  out = out.replace(/<script\b[^>]*>/gi, (tag) => {
    const attr = findTagAttr(tag, 'src');
    if (!attr) return tag;
    const decoded = decodeForScan(attr.raw).trim();
    if (!findExternalUrls(decoded).length || !/tailwind/i.test(decoded)) return tag;
    const fixedAttr = attr.match.replace(attr.raw, '../_shared/tailwind-play.js');
    return tag.replace(attr.match, fixedAttr);
  });
  // Remote font-face URLs -> local files that exist; drop blocks for missing fonts.
  out = out.replace(/@font-face\s*\{[\s\S]*?\}\s*/gi, (block) => {
    const urlMatch = block.match(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"]+))\s*\)/i);
    if (!urlMatch) return block;
    const rawUrl = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3]).trim();
    const decodedUrl = decodeForScan(rawUrl).trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
    if (!findExternalUrls(decodedUrl).length) return block;
    const name = basename(decodedUrl.split(/[?#]/)[0]);
    const data = fonts.get(name);
    if (!data) {
      missingFonts.add(name);
      return '';
    }
    sharedFonts.set(name, data);
    return block.replace(rawUrl, `../_shared/fonts/${name}`);
  });
  // Remove the extra canvas margin class only (not mt-[24px] or similar).
  out = out.replace(/(^|[\s"'])m-\[24px\](?=[\s"'])/g, '$1');
  const record = (url, target) => {
    if (target) changes.push({ url, action: 'rewritten', target });
    else changes.push({ url, action: 'dropped' });
    return target;
  };
  // Drop external CSS @import rules before generic url() handling.
  out = out.replace(
    /@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')[^;]*;?/gi,
    (rule) => (findExternalUrls(rule).length ? '' : rule),
  );
  // Remote <img> tags: rewrite to a local shared asset or drop the tag.
  out = out.replace(/<img\b[^>]*>/gi, (tag) => {
    const attr = findTagAttr(tag, 'src');
    if (!attr) return tag;
    const decoded = decodeForScan(attr.raw).trim();
    const urls = findExternalUrls(decoded);
    if (!urls.length) return tag;
    const url = urls[0];
    const target = record(url, resolveRemote(basename(url.split(/[?#]/)[0]), url));
    return target ? tag.replace(attr.raw, target) : '';
  });
  // Remaining remote CSS url() references: rewrite or neutralize.
  out = out.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi, (full, dq, sq, raw) => {
    const { decoded, quote } = cleanCssUrlValue(dq ?? sq ?? raw ?? '');
    const urls = findExternalUrls(decoded);
    if (!urls.length) return full;
    const url = urls[0];
    const target = record(url, resolveRemote(basename(url.split(/[?#]/)[0]), url));
    return target ? `url(${quote}${target}${quote})` : 'none';
  });
  // Strip any other external URL left in attributes, comments, or inline text.
  out = transformExternalUrls(out, (url) => {
    const target = record(url, resolveRemote(basename(url.split(/[?#]/)[0]), url));
    return target || '';
  });
  return out;
}

function canonicalPath(p, label = 'root') {
  const abs = resolve(p);
  const parts = abs.split(sep).filter(Boolean);
  let current = sep;
  for (const part of parts) {
    const next = current === sep ? `${sep}${part}` : join(current, part);
    let st = null;
    try {
      st = lstatSync(next);
    } catch {
      st = null;
    }
    if (!st) {
      current = next;
      continue;
    }
    if (st.isSymbolicLink()) {
      throw new Error(`refusing symlink in ${label}: ${p}`);
    }
    if (st.isDirectory()) {
      current = realpathSync(next);
    } else {
      current = next;
    }
  }
  return current;
}

const UNSAFE_SYSTEM_ROOTS = new Set([
  '/usr', '/etc', '/bin', '/sbin', '/lib', '/lib64', '/var', '/opt', '/boot',
  '/dev', '/proc', '/sys', '/run', '/home', '/root', '/media', '/mnt', '/srv',
]);

export function assertSafeRoots({ outRoot, tempRoot, root = ROOT, home = homedir() }) {
  const rRoot = canonicalPath(root, 'repo root');
  const rHome = canonicalPath(home, 'home');
  const rCwd = canonicalPath(process.cwd(), 'cwd');
  let rOut;
  let rTemp;
  try {
    rOut = canonicalPath(outRoot, 'output root');
  } catch (err) {
    throw new Error(`refusing unsafe output root: ${outRoot} (${err.message})`);
  }
  try {
    rTemp = canonicalPath(tempRoot, 'temp root');
  } catch (err) {
    throw new Error(`refusing unsafe temp root: ${tempRoot} (${err.message})`);
  }
  const protectedPaths = [rRoot, rHome, rCwd, canonicalPath(tmpdir(), 'system temp')];
  for (const extra of ['/tmp', '/var/tmp']) {
    try {
      protectedPaths.push(canonicalPath(extra, 'system temp'));
    } catch {
      // Ignore a missing system temp path.
    }
  }
  const contains = (parent, child) => child === parent || child.startsWith(parent === '/' ? '/' : `${parent}${sep}`);
  const unsafe = (p) => p === '/'
    || UNSAFE_SYSTEM_ROOTS.has(p)
    || protectedPaths.some((protectedPath) => contains(p, protectedPath));
  if (unsafe(rOut)) throw new Error(`refusing unsafe output root: ${outRoot}`);
  if (unsafe(rTemp)) throw new Error(`refusing unsafe temp root: ${tempRoot}`);
  if (contains(rTemp, rOut) || contains(rOut, rTemp)) {
    throw new Error(`output root and temp root overlap: ${outRoot} / ${tempRoot}`);
  }
  return { outRoot: rOut, tempRoot: rTemp };
}

function main() {
  const zipPath = resolve(process.argv[2] || DEFAULT_ZIP);
  const requestedRoots = {
    outRoot: process.argv[3] || join(ROOT, 'docs/ui/source/1230'),
    tempRoot: process.argv[4] || '/tmp/opencode/design-import-1230-work',
  };
  const { outRoot, tempRoot } = assertSafeRoots(requestedRoots);
  if (!existsSync(zipPath)) throw new Error(`zip not found: ${zipPath}`);
  const stagingRoot = join(tempRoot, 'output');

  assertSafeRoots(requestedRoots);
  rmSync(tempRoot, { recursive: true, force: true });
  mkdirSync(stagingRoot, { recursive: true });
  let archiveDir;
  try {
    archiveDir = extractArchive(zipPath, tempRoot);
    const sharedSources = loadSharedSources(archiveDir);
    const screens = sortedSubdirs(archiveDir).filter((name) => isScreenDirName(name));

    // Build into staging so a failed import never clears or partially overwrites the output root.
    mkdirSync(join(stagingRoot, '_shared/assets'), { recursive: true });
    mkdirSync(join(stagingRoot, '_shared/fonts'), { recursive: true });
    writeFileSync(join(stagingRoot, '_shared/tailwind-play.js'), sharedSources.tailwind);

    const missingFonts = new Set();
    const sharedFonts = new Map();
    const sharedAssets = new Map(); // name -> Buffer
    const usedAssets = new Set(); // only assets still referenced by final output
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
      const jsonOut = JSON.stringify(cleanedJson);
      for (const textOut of [html, jsonOut]) {
        stats.remainingExternalUrls += findExternalUrls(textOut).length;
        for (const m of textOut.matchAll(/_shared\/assets\/([0-9a-f]{12}\.[a-z0-9]+)/gi)) {
          usedAssets.add(m[1]);
        }
      }

      const screenOut = join(stagingRoot, screen);
      mkdirSync(screenOut, { recursive: true });
      writeFileSync(join(screenOut, 'index.html'), html);
      writeFileSync(join(screenOut, 'arkUIDSL.json'), jsonOut);
      const screenshotPath = join(screenSrc, 'screenshot.png');
      if (!existsSync(screenshotPath)) throw new Error(`missing screenshot.png for screen ${screen}`);
      writeFileSync(join(screenOut, 'screenshot.png'), readFileSync(screenshotPath));
      stats.screens++;
    }

    let writtenAssets = 0;
    for (const name of [...sharedAssets.keys()].sort()) {
      if (!usedAssets.has(name)) continue;
      const data = sharedAssets.get(name);
      if (/\.(?:svg|html?|css|json|txt|xml)$/i.test(name)) {
        const found = findExternalUrls(data.toString('utf8'));
        if (found.length) {
          throw new Error(`external URL remains in shared asset ${name}: ${found[0]}`);
        }
      }
      writeFileSync(join(stagingRoot, '_shared/assets', name), data);
      writtenAssets++;
    }
    for (const name of [...sharedFonts.keys()].sort()) {
      writeFileSync(join(stagingRoot, '_shared/fonts', name), sharedFonts.get(name));
    }

    const missing = [...missingFonts].sort();
    if (stats.remainingExternalUrls > 0) {
      throw new Error(`${stats.remainingExternalUrls} external URLs remain in generated HTML/JSON output`);
    }
    const rechecked = assertSafeRoots(requestedRoots);
    if (rechecked.outRoot !== outRoot || rechecked.tempRoot !== tempRoot) {
      throw new Error('output or temp root changed during import');
    }
    rmSync(outRoot, { recursive: true, force: true });
    mkdirSync(dirname(outRoot), { recursive: true });
    const afterMkdir = assertSafeRoots(requestedRoots);
    if (afterMkdir.outRoot !== outRoot || afterMkdir.tempRoot !== tempRoot) {
      throw new Error('output root containment changed before rename');
    }
    try {
      renameSync(stagingRoot, outRoot);
    } catch (err) {
      if (err.code !== 'EXDEV') throw err;
      cpSync(stagingRoot, outRoot, { recursive: true });
    }
    console.log(
      `Summary: screens=${stats.screens}, png dropped in favor of svg=${stats.pngDropped}, `
      + `png kept=${stats.pngKept}, svg=${stats.svg}, unique shared assets=${writtenAssets}, `
      + `unreferenced assets dropped=${stats.unreferenced}, `
      + `dropped remote images=${stats.remoteDropped}, rewritten remote images=${stats.remoteRewritten}, `
      + `remaining external URLs=${stats.remainingExternalUrls}, `
      + `missing fonts=${missing.length ? missing.join(',') : 'none'}`,
    );
    if (missing.length) {
      for (const name of missing) console.log(`Gap: missing font ${name}; removed its @font-face block`);
    }
  } finally {
    assertSafeRoots(requestedRoots);
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
