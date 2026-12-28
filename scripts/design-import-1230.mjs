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
import { decodeHTML } from 'entities';
import {
  getCssValueRanges, isJsonResourceKey, normalizeCssFunctionNames, rewriteAssetRefs,
  rewriteCssImageSetRefs, rewriteSrcsetValue, rewriteWhitespaceList,
} from './design-asset-refs.mjs';
import {
  KNOWN_XML_NAMESPACES, aliasArchiveSvg, isAllowedSvgAttr, isAllowedSvgTag,
  prepareArchiveNodeSvg, tracePngToSvg, vectorizeEmbeddedRasterImages,
} from './design-svg-1230.mjs';

export { getCssValueRanges, isCssValueKey, isJsonResourceKey } from './design-asset-refs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_SHARED = join(ROOT, 'docs/ui/source/1230/_shared');
export const DEFAULT_ZIP = join(homedir(), 'Downloads/octo-1230-v215-all.zip');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const ZIP_LIMITS = {
  maxArchiveBytes: 512 * 1024 * 1024,
  maxEntries: 10000,
  maxEntryBytes: 128 * 1024 * 1024,
  maxTotalBytes: 512 * 1024 * 1024,
  maxCompressionRatio: 100,
  maxFilenameBytes: 4 * 1024 * 1024,
  maxCentralDirectoryBytes: 64 * 1024 * 1024,
};

export function normalizeEntryPath(entry) {
  let p = String(entry).replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').includes('..')) {
    throw new Error(`unsafe archive entry: ${entry}`);
  }
  return p;
}

// Match one HTML5 character reference at index i, returning its decoded text and
// raw length. Numeric references may omit the semicolon; legacy named entities use
// the shortest valid prefix (consistent with the HTML5 named-character table).
function matchEntityAt(s, i) {
  if (s[i] !== '&') return null;
  const rest = s.slice(i);
  const numeric = /^&#(?:[xX][0-9a-fA-F]+|\d+);?/.exec(rest);
  if (numeric) {
    const decoded = decodeHTML(numeric[0]);
    if (decoded !== numeric[0]) return { decoded, length: numeric[0].length };
  }
  const named = /^&([A-Za-z][A-Za-z0-9]*)(;?)/.exec(rest);
  if (!named) return null;
  if (named[2] === ';') {
    const decoded = decodeHTML(named[0]);
    return decoded !== named[0] ? { decoded, length: named[0].length } : null;
  }
  for (let len = 1; len <= named[1].length; len++) {
    const candidate = `&${named[1].slice(0, len)}`;
    const decoded = decodeHTML(candidate);
    if (decoded !== candidate) return { decoded, length: candidate.length };
  }
  return null;
}

export function decodeHtmlEntities(text) {
  const s = String(text);
  let out = '';
  for (let i = 0; i < s.length;) {
    if (s[i] === '&') {
      const entity = matchEntityAt(s, i);
      if (entity) {
        out += entity.decoded;
        i += entity.length;
        continue;
      }
    }
    out += s[i++];
  }
  return out;
}

export function unescapeHtml(text) {
  return decodeHtmlEntities(String(text));
}

// Return the index after an HTML5 comment that starts at `start` (`<!--`).
// HTML5 also closes comments with `<!-->`, `<!--->`, and `--!>`.
export function findHtmlCommentEnd(text, start) {
  const s = String(text);
  const after = start + 4;
  if (s.startsWith('>', after)) return after + 1;
  if (s.startsWith('->', after)) return after + 2;
  for (let i = after; i < s.length; i++) {
    if (s.startsWith('-->', i)) return i + 3;
    if (s.startsWith('--!>', i)) return i + 4;
  }
  return -1;
}

export function escapeHtmlAttribute(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeHtmlText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function htmlLocalName(name) {
  const value = String(name).toLowerCase();
  const idx = value.lastIndexOf(':');
  return idx >= 0 ? value.slice(idx + 1) : value;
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
      const entity = matchEntityAt(s, i);
      if (entity) {
        push(entity.decoded, i, i + entity.length);
        i += entity.length;
        continue;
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

function decodeTextAndMap(raw, passes = 2, initialMap = null) {
  let text = String(raw);
  let map = initialMap ?? [];
  if (!initialMap) {
    for (let i = 0; i < text.length; i++) map.push({ start: i, end: i + 1 });
  }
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

export function decodeForScan(value) {
  return decodeTextAndMap(value, 2).text;
}

function stripCssLineContinuations(css) {
  return String(css).replace(/\\(?:\r\n|[\n\r\f])/g, '');
}

function stripCssLineContinuationsWithMap(text, map) {
  let out = '';
  const outMap = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      let skip = 0;
      if (text[i + 1] === '\r' && text[i + 2] === '\n') skip = 3;
      else if (text[i + 1] === '\n' || text[i + 1] === '\r' || text[i + 1] === '\f') skip = 2;
      if (skip) {
        i += skip - 1;
        continue;
      }
    }
    out += text[i];
    outMap.push(map[i]);
  }
  return { text: out, map: outMap };
}

// Strip CSS comments outside quoted strings, replacing each comment with a space.
export function stripCssComments(css) {
  const s = stripCssLineContinuations(css);
  let out = '';
  let quote = null;
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < s.length) {
        out += s[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2);
      if (end < 0) break;
      out += ' ';
      i = end + 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

// Mask CSS comments outside quoted strings without changing input length.
function maskCssComments(css) {
  const s = String(css);
  let out = '';
  let quote = null;
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < s.length) {
        out += s[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2);
      const stop = end < 0 ? s.length : end + 2;
      out += s.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

// Strip CSS comments only inside raw <style> blocks of markup.
function maskCssCommentsInMarkup(text) {
  const s = String(text);
  let out = '';
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      out += s.slice(i);
      break;
    }
    out += s.slice(i, lt);
    if (s.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(s, lt);
      if (end < 0) {
        out += s.slice(lt);
        break;
      }
      out += s.slice(lt, end);
      i = end;
      continue;
    }
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt + 9);
      if (end < 0) {
        out += s.slice(lt);
        break;
      }
      out += s.slice(lt, end + 3);
      i = end + 3;
      continue;
    }
    const nameMatch = /^<([^\s/>="']+)/.exec(s.slice(lt));
    const end = /^<[!?]/.test(s.slice(lt)) ? findXmlDeclarationEnd(s, lt) : findXmlTagEnd(s, lt);
    if (end < 0) {
      out += s.slice(lt);
      break;
    }
    if (!nameMatch) {
      out += s.slice(lt, end + 1);
      i = end + 1;
      continue;
    }
    const rawTag = s.slice(lt, end + 1);
    out += rawTag;
    i = end + 1;
    const localTag = nameMatch[1].toLowerCase();
    const isClosing = s[lt + 1] === '/';
    const isRawText = localTag === 'style' || localTag === 'script';
    const isRcdata = localTag === 'title' || localTag === 'textarea';
    if (!isClosing && !/\/\s*>$/.test(rawTag) && (isRawText || isRcdata)) {
      const closeRe = new RegExp(`</${localTag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = s.slice(i);
      const close = closeRe.exec(rest);
      const contentEnd = close ? close.index : rest.length;
      const content = rest.slice(0, contentEnd);
      out += localTag === 'style' ? maskCssComments(content) : content;
      if (close) {
        out += close[0];
        i += close.index + close[0].length;
      } else {
        i = s.length;
      }
    }
  }
  return out;
}

function maskCssCommentsForScan(text, enabled) {
  if (!enabled) return text;
  if (/<\/?[A-Za-z!?][^>]*>/.test(text)) return maskCssCommentsInMarkup(text);
  return maskCssComments(text);
}

export function normalizeCssForScan(css) {
  return stripCssComments(decodeForScan(String(css)));
}

function trimC0Space(value) {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) start++;
  while (end > start && value.charCodeAt(end - 1) <= 0x20) end--;
  return value.slice(start, end);
}

function removeAsciiTabsNewlines(value) {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13) {
      if (value[i + 1] === '/' && value[i + 2] === '/') out += ' ';
      continue;
    }
    out += value[i];
  }
  return out;
}

function removeAsciiTabsNewlinesWithMap(text, map) {
  let out = '';
  const outMap = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13) {
      if (text[i + 1] === '/' && text[i + 2] === '/') {
        out += ' ';
        outMap.push(map[i]);
      }
      continue;
    }
    out += text[i];
    outMap.push(map[i]);
  }
  return { text: out, map: outMap };
}

const CSS_IMAGE_FN_RE = /(?:-webkit-|-moz-)?(?:image-set|image)\s*\(/gi;

function findCssFunctionEnd(css, open) {
  let depth = 1;
  let quote = null;
  for (let i = open + 1; i < css.length; i++) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function extractCssQuotedStrings(body) {
  const values = [];
  const re = /"((?:\\"|[^"])*)"|'((?:\\'|[^'])*)'/g;
  let m;
  while ((m = re.exec(body))) values.push(m[1] ?? m[2] ?? '');
  return values;
}

function rewriteCssImageFunctions(css, decide) {
  const s = String(css);
  let out = '';
  let last = 0;
  const re = new RegExp(CSS_IMAGE_FN_RE.source, 'gi');
  let m;
  while ((m = re.exec(s))) {
    const start = m.index;
    if (start > 0 && /[\w-]/.test(s[start - 1])) continue;
    const open = start + m[0].length - 1;
    const end = findCssFunctionEnd(s, open);
    if (end < 0) break;
    const body = s.slice(open + 1, end);
    out += s.slice(last, start);
    out += decide(body, extractCssQuotedStrings(body)) ? 'none' : s.slice(start, end + 1);
    last = end + 1;
    re.lastIndex = end + 1;
  }
  out += s.slice(last);
  return out;
}

function maskCssStringsForScan(css) {
  const s = String(css);
  let out = '';
  let quote = null;
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\' && i + 1 < s.length) {
        out += s[i + 1] === '\n' ? ' \n' : '  ';
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
        out += ' ';
      } else {
        out += ch === '\n' ? '\n' : ' ';
      }
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ' ';
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function extractCssUrls(css) {
  const text = normalizeCssForScan(css);
  const scan = maskCssStringsForScan(text);
  const refs = [];
  const urlRe = /url\s*\(/gi;
  let m;
  while ((m = urlRe.exec(scan))) {
    const start = m.index;
    if (start > 0 && /[\w-]/.test(scan[start - 1])) continue;
    const open = start + m[0].length - 1;
    const end = findCssFunctionEnd(text, open);
    if (end < 0) continue;
    const arg = text.slice(open + 1, end).trim();
    const unquoted = (arg.startsWith('"') && arg.endsWith('"'))
      || (arg.startsWith("'") && arg.endsWith("'"))
      ? arg.slice(1, -1)
      : arg;
    refs.push(unquoted);
    urlRe.lastIndex = end + 1;
  }
  const importRe = /@import\b/gi;
  while ((m = importRe.exec(scan))) {
    let i = m.index + m[0].length;
    while (/\s/.test(text[i] ?? '')) i++;
    const quote = text[i];
    if (quote !== '"' && quote !== "'") continue;
    let value = '';
    let j = i + 1;
    while (j < text.length) {
      if (text[j] === '\\' && j + 1 < text.length) {
        value += text[j] + text[j + 1];
        j += 2;
        continue;
      }
      if (text[j] === quote) break;
      value += text[j++];
    }
    if (text[j] === quote) refs.push(value);
  }
  const re = new RegExp(CSS_IMAGE_FN_RE.source, 'gi');
  while ((m = re.exec(scan))) {
    const start = m.index;
    if (start > 0 && /[\w-]/.test(scan[start - 1])) continue;
    const open = start + m[0].length - 1;
    const end = findCssFunctionEnd(text, open);
    if (end < 0) break;
    for (const value of extractCssQuotedStrings(text.slice(open + 1, end))) refs.push(value);
    re.lastIndex = end + 1;
  }
  return refs;
}

// Normalize a decoded URL the way the HTML/WHATWG URL parser does: trim
// leading and trailing C0 controls and spaces, then remove ASCII tab, LF, and CR.
export function normalizeUrlForScan(value) {
  return removeAsciiTabsNewlines(trimC0Space(decodeForScan(String(value))));
}

const RASTER_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|avif)(?:;[^,]*)?,/i;
export const RASTER_ASSET_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif']);

function activeDataUrlPrefix(value) {
  const s = normalizeUrlForScan(value);
  if (!/^data:/i.test(s)) return null;
  const media = s.slice(5).split(/[,;]/, 1)[0].replace(/[\t\n\v\f\r ]+/g, '').toLowerCase();
  if (media === 'text/html' || media === 'application/xhtml+xml' || media === 'image/svg' || media === 'image/svg+xml') {
    return `data:${media}`;
  }
  return null;
}

export function isActiveUrlValue(value) {
  const v = normalizeUrlForScan(value);
  return /^(?:javascript|vbscript):/i.test(v) || activeDataUrlPrefix(v) !== null;
}

export function findActiveUrlInText(value) {
  const v = normalizeUrlForScan(value);
  const re = /(?:^|[\s"'(`=:,;])(?:(javascript|vbscript):|data:)/gi;
  let match;
  while ((match = re.exec(v))) {
    if (match[1]) return `${match[1]}:`;
    const active = activeDataUrlPrefix(v.slice(match.index + match[0].length - 5));
    if (active) return active;
  }
  return null;
}

function maskIgnoredUrls(text) {
  let out = '';
  let i = 0;
  // Mask XML namespace declarations structurally, attribute by attribute. A
  // regex over decoded text can span quote-smear attacks across attributes.
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, lt);
    if (text.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(text, lt);
      if (end < 0) {
        out += text.slice(lt);
        break;
      }
      out += text.slice(lt, end);
      i = end;
      continue;
    }
    const end = findXmlTagEnd(text, lt);
    if (end < 0) {
      out += text.slice(lt);
      break;
    }
    const tag = text.slice(lt, end + 1);
    const nameMatch = /^<[^\s/>="']+/.exec(tag);
    if (!nameMatch) {
      out += tag;
    } else {
      const { attrs } = parseTagAttributes(tag, nameMatch[0].length);
      const edits = [];
      for (const attr of attrs) {
        if (/^xmlns(?::|$)/i.test(attr.name) && attr.rawValue != null) {
          edits.push({ start: attr.start, end: attr.end, value: ' '.repeat(attr.end - attr.start) });
        }
      }
      let tagOut = tag;
      for (const edit of edits.sort((a, b) => b.start - a.start)) {
        tagOut = tagOut.slice(0, edit.start) + edit.value + tagOut.slice(edit.end);
      }
      out += tagOut;
    }
    i = end + 1;
  }
  out = out
    .replace(/(?<![\w-])data:(?=[^"'\s()]*,)[^"'\s)]*/gi, (m) => `data:${' '.repeat(Math.max(0, m.length - 5))}`);
  return out;
}

function hasUrlContextBefore(input, index) {
  const prefix = input.slice(Math.max(0, index - 500), index);
  const lastOpen = prefix.lastIndexOf('(');
  if (lastOpen >= 0 && !prefix.slice(lastOpen + 1).includes(')')
    && /(?:^|[^\w-])(?:url|(?:-webkit-|-moz-)?image-set|image)\s*$/i.test(prefix.slice(0, lastOpen))) {
    return true;
  }
  if (/\b(?:src|href|poster|data|xlink:href|background|action|formaction|ping|srcset|imagesrcset)\s*=\s*(?:"[^"]*|'[^']*|[^\s>]*)$/i.test(prefix)) {
    return true;
  }
  if (/(?:^|[\s;{])@import\s+(?:"[^"]*|'[^']*|[^\s;]*)$/i.test(prefix)) return true;
  if (/"(?:src|href|poster|data|xlink:href|background|backgroundImage|action|formaction|ping|srcset|imagesrcset)"\s*:\s*"[^"\n]*$/i.test(prefix)) {
    return true;
  }
  return false;
}

// Mask line comments while preserving newlines and URL delimiters such as
// url(//host/x). Runs before whitespace-newline removal in URL scanners.
function maskLineComments(text, { partial = false } = {}) {
  const input = String(text);
  let masked = '';
  let quote = null;
  const advanceQuote = (slice) => {
    for (let i = 0; i < slice.length; i++) {
      const ch = slice[i];
      if (quote) {
        if (ch === '\\' && i + 1 < slice.length) {
          i++;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      }
    }
  };
  for (let pos = 0; pos < input.length;) {
    const next = input.indexOf('//', pos);
    if (next < 0) {
      masked += input.slice(pos);
      break;
    }
    advanceQuote(input.slice(pos, next));
    if (quote) {
      masked += input.slice(pos, next + 2);
      pos = next + 2;
      continue;
    }
    const prev = next === 0 ? '' : input[next - 1];
    const rest = input.slice(next);
    const userinfo = '(?:[^\\s"\'<>()/?#@\\\\]+@)?';
    const host = '(?:\\[[0-9a-f:.]+\\]|localhost|[a-z0-9-]+(?:\\.[a-z0-9-]+)*)';
    const urlMatch = new RegExp(`^//(?![/*])${userinfo}${host}(?::\\d+)?([/?#][^\\s"'<>)\\}]*)?`, 'i').exec(rest);
    let looksLikeUrl = false;
    if (urlMatch) {
      const body = urlMatch[0].slice(2);
      const hasStructure = /@|:\d+(?=$|[/?#\s"'<>)]|$)|\/|\?|#/.test(body)
        || /^[^/]+\.[^/]+/i.test(body)
        || /^localhost(?=[^a-z0-9-]|$)/i.test(body)
        || /^\[/.test(body);
      const trailing = rest.slice(urlMatch[0].length);
      const trailingToken = (/^[ \t]+(\S+)/.exec(trailing)?.[1] ?? '').replace(/,+$/, '');
      const looksLikeSrcsetDescriptor = /^\d+(?:\.\d+)?[wx]$/i.test(trailingToken);
      const looksLikeUrlToken = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\.\.?\/|\/|#|\?)/i.test(trailingToken)
        || /[/.?#:]/.test(trailingToken);
      const looksLikeDelimiter = /^[ \t]*[,;.:)\]}]/.test(trailing);
      const hasTrailing = /[^\s]/.test(trailing);
      looksLikeUrl = hasStructure || hasUrlContextBefore(input, next)
        || (hasTrailing && (looksLikeSrcsetDescriptor || looksLikeUrlToken || looksLikeDelimiter))
        || (next === 0 && !hasTrailing);
    }
    const isCommentContext = !looksLikeUrl
      && (next === 0 || /[\s;{}()\u005b\]]/.test(prev));
    if (!isCommentContext) {
      masked += input.slice(pos, next + 2);
      pos = next + 2;
      continue;
    }
    let lineEnd = input.indexOf('\n', next + 2);
    if (lineEnd < 0) lineEnd = input.length;
    const line = input.slice(next, lineEnd);
    const hasAbsoluteUrl = /\b[a-z][a-z0-9+.-]*:\/\//i.test(line)
      || /\b(?:https?|ftp|file|wss?):/i.test(line);
    if (partial || hasAbsoluteUrl) {
      masked += input.slice(pos, next) + '  ';
      const restLine = input.slice(next + 2, lineEnd);
      masked += restLine;
      advanceQuote(restLine);
      if (lineEnd < input.length) {
        masked += ' ';
        pos = lineEnd + 1;
      } else {
        pos = lineEnd;
      }
      continue;
    }
    masked += input.slice(pos, next);
    masked += ' '.repeat(lineEnd - next);
    if (lineEnd < input.length) {
      masked += '\n';
      lineEnd++;
    }
    pos = lineEnd;
  }
  return masked;
}

const HTTP_URL_RE = /\bhttps?:[^\s"'<>)}]*[^\s"'<>)}.,;:]/gi;
const FILE_URL_RE = /\bfile:[/\\]{0,2}[^\s"'<>)}]*[^\s"'<>)}.,;:]/gi;
const OTHER_SCHEME_URL_RE = /\b(?!(?:https?|file):)(?:(?:ftp|wss?):[/\\]{0,2}|[a-z][a-z0-9+.-]*:\/\/)[^\s"'<>)}]*[^\s"'<>)}.,;:]/gi;
const URL_AUTHORITY_PATTERN = '(?:[^\\s"\'<>()/?#@\\\\]+@)?'
  + '(?:\\[[0-9a-f:.]+\\]|localhost|[a-z0-9-]+(?:\\.[a-z0-9-]+)*)'
  + '(?::\\d+)?';
const PROTOCOL_RELATIVE_RE = new RegExp(
  '(?<![:\\w./-])//(?![/*])' + URL_AUTHORITY_PATTERN + '(?:[/?#][^\\s"\'<>)\\}]*)?',
  'gi',
);
const BACKSLASH_URL_PREFIX_RE = new RegExp(
  '(?<![:\\w./-])(?:([\\\\/]{2,})(?=' + URL_AUTHORITY_PATTERN + ')|(\\\\)(?!u[0-9a-f]{4}|x[0-9a-f]{2})(?=' + URL_AUTHORITY_PATTERN + '[/?#]))',
  'gi',
);

function normalizeSpecialSchemeBackslashes(text) {
  return String(text).replace(
    /\b(?:file|ftp|wss?):[^\s"'<>)}]*/gi,
    (url) => url.replace(/\\/g, '/'),
  );
}

function normalizeBackslashUrlPrefixesWithMap(raw) {
  const s = String(raw);
  const re = new RegExp(BACKSLASH_URL_PREFIX_RE.source, 'gi');
  let out = '';
  const map = [];
  let last = 0;
  const pushRange = (start, end) => {
    for (let i = start; i < end; i++) {
      out += s[i];
      map.push({ start: i, end: i + 1 });
    }
  };
  let m;
  while ((m = re.exec(s))) {
    if (m[1] === '//') continue;
    pushRange(last, m.index);
    out += '//';
    const span = { start: m.index, end: m.index + (m[1] ? m[1].length : 1) };
    map.push(span, span);
    last = span.end;
  }
  pushRange(last, s.length);
  return { text: out, map };
}

function normalizeUrlBackslashesForScan(raw) {
  return normalizeBackslashUrlPrefixesWithMap(normalizeSpecialSchemeBackslashes(raw));
}

function composeSourceMaps(innerMap, outerMap) {
  return innerMap.map(({ start, end }) => ({
    start: outerMap[start]?.start ?? start,
    end: outerMap[Math.max(0, end - 1)]?.end ?? end,
  }));
}

function normalizeDecodedUrlBackslashes(raw) {
  let current = normalizeUrlBackslashesForScan(raw);
  for (let pass = 0; pass < 2; pass++) {
    const decoded = decodeTextAndMap(current.text, 1, current.map);
    const normalized = normalizeBackslashUrlPrefixesWithMap(decoded.text);
    current = {
      text: normalized.text,
      map: composeSourceMaps(normalized.map, decoded.map),
    };
  }
  return current;
}

function hasNormalizedUrlBackslashes(raw) {
  const text = String(raw);
  if (normalizeBackslashUrlPrefixesWithMap(text).text !== text) return true;
  let decoded = text;
  for (let pass = 0; pass < 2; pass++) {
    decoded = decodeTextAndMap(decoded, 1).text;
    const normalized = normalizeBackslashUrlPrefixesWithMap(decoded).text;
    if (normalized !== decoded) return true;
    decoded = normalized;
  }
  return false;
}

function collectUrlMatches(text) {
  const matches = [];
  const seen = new Set();
  for (const re of [HTTP_URL_RE, FILE_URL_RE, OTHER_SCHEME_URL_RE, PROTOCOL_RELATIVE_RE]) {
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

export function findExternalUrls(text, { cssComments = true, lineComments = true } = {}) {
  const normalized = normalizeDecodedUrlBackslashes(text).text;
  const decoded = stripCssLineContinuations(normalized);
  const prepared = maskCssCommentsForScan(decoded, cssComments);
  const commented = maskLineComments(prepared, { partial: !lineComments });
  const matches = collectUrlMatches(maskIgnoredUrls(removeAsciiTabsNewlines(commented)));
  return [...new Set(matches.map((m) => m.url))];
}

export function transformExternalUrls(text, replacer, { cssComments = true, lineComments = true } = {}) {
  const raw = String(text);
  const normalizedInfo = normalizeDecodedUrlBackslashes(raw);
  const strippedInfo = stripCssLineContinuationsWithMap(normalizedInfo.text, normalizedInfo.map);
  const prepared = maskCssCommentsForScan(strippedInfo.text, cssComments);
  const commented = maskLineComments(prepared, { partial: !lineComments });
  const { text: decoded, map } = removeAsciiTabsNewlinesWithMap(commented, strippedInfo.map);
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

// Parse srcset candidates without splitting data: URIs on their payload commas.
function parseSrcsetCandidates(value) {
  const s = String(value);
  const candidates = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    if (i >= s.length) break;
    const start = i;
    const isData = /^data:/i.test(s.slice(i));
    while (i < s.length && !/\s/.test(s[i]) && (isData || s[i] !== ',')) i++;
    const url = s.slice(start, i);
    const descStart = i;
    while (i < s.length && s[i] !== ',') i++;
    const descriptor = s.slice(descStart, i).trim();
    if (url) candidates.push({ url, descriptor });
    if (s[i] === ',') i++;
  }
  return candidates;
}

export function parseSrcset(value) {
  return parseSrcsetCandidates(value).map((candidate) => candidate.url);
}

export function detectAssetExtension(data) {
  const b = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (b.length >= 8 && b.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  let text = b.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '');
  for (;;) {
    text = text.replace(/^\s+/, '');
    const prolog = /^(?:<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)/i.exec(text);
    if (!prolog) break;
    text = text.slice(prolog[0].length);
  }
  if (/^<svg[\s>]/i.test(text)) return 'svg';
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

function hasEmbeddedDataImage(text) {
  for (const value of [text, decodeForScan(unescapeHtml(text))]) {
    if (/data:image\//i.test(removeAsciiTabsNewlines(value))) return true;
  }
  return false;
}

function hasEmbeddedCssDataImage(css) {
  for (const url of extractCssUrls(String(css))) {
    if (hasEmbeddedDataImage(url)) return true;
  }
  return false;
}

function tagHasEmbeddedDataImage(rawTag, nameLength) {
  const { attrs } = parseTagAttributes(rawTag, nameLength);
  for (const attr of attrs) {
    if (attr.rawValue == null) continue;
    if (attr.name === 'style') {
      if (hasEmbeddedCssDataImage(attr.rawValue)) return true;
    } else if (hasEmbeddedDataImage(attr.rawValue)) {
      return true;
    }
  }
  return false;
}

const SVG_STYLE_CLOSE_RE = /<\/(?:[^\s/>="']*:)?style\s*>/i;
const SVG_STYLE_CLOSE_TAG_RE = /^<\/(?:[^\s/>="']*:)?style\s*>$/i;
const SVG_STYLE_CLOSE_LIKE_RE = /<\/(?:[^\s/>="']*:)?style(?=[\s/>])[^>]*>/gi;

function findMalformedSvgStyleCloseTag(text) {
  const s = String(text);
  SVG_STYLE_CLOSE_LIKE_RE.lastIndex = 0;
  for (let match; (match = SVG_STYLE_CLOSE_LIKE_RE.exec(s));) {
    if (!SVG_STYLE_CLOSE_TAG_RE.test(match[0])) return match[0];
  }
  return null;
}

// Detect embedded raster images, including HTML-entity, CSS-escaped, and
// tab/newline-obfuscated forms, while ignoring comments, CDATA, and text.
export function findEmbeddedRasterSvg(svg) {
  const s = String(svg);
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    if (s.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(s, lt);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt + 9);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    if (s[lt + 1] === '?' || s[lt + 1] === '!') {
      const end = s[lt + 1] === '?' ? findXmlTagEnd(s, lt) : findXmlDeclarationEnd(s, lt);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    if (s[lt + 1] === '/') {
      const end = findXmlTagEnd(s, lt);
      if (end < 0) break;
      const closeTag = s.slice(lt, end + 1);
      if (/^<\/(?:[^\s/>="']*:)?style(?=[\s/>])/i.test(closeTag) && !SVG_STYLE_CLOSE_TAG_RE.test(closeTag)) {
        return 'malformed style closing tag';
      }
      i = end + 1;
      continue;
    }
    const nameMatch = /^<([^\s/>="']+)/.exec(s.slice(lt));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    const end = findXmlTagEnd(s, lt);
    if (end < 0) break;
    const local = htmlLocalName(nameMatch[1]).toLowerCase();
    if (local === 'image' || local === 'feimage') {
      return local === 'feimage' ? '<feImage>' : '<image>';
    }
    const rawTag = s.slice(lt, end + 1);
    if (tagHasEmbeddedDataImage(rawTag, nameMatch[0].length)) return 'data:image';
    i = end + 1;
    if (local === 'style' && !/\/\s*>$/.test(rawTag)) {
      const rest = s.slice(i);
      const close = SVG_STYLE_CLOSE_RE.exec(rest);
      const content = close ? rest.slice(0, close.index) : rest;
      if (hasEmbeddedCssDataImage(content)) return 'data:image';
      if (findMalformedSvgStyleCloseTag(content)) return 'malformed style closing tag';
      i = close ? i + close.index + close[0].length : s.length;
    }
  }
  return null;
}

const SHARED_REF_TEXT_EXT = new Set([
  '.html', '.htm', '.json', '.svg', '.css', '.js', '.mjs', '.txt', '.xml',
]);

// Convert any embedded raster images in shared SVGs to traced vector paths,
// re-hash renamed assets, rewrite references, and drop the old files.
export async function vectorizeSharedAssets(root) {
  const assetsDir = join(root, '_shared/assets');
  if (!existsSync(assetsDir)) return { vectorized: 0, renamed: 0, rewritten: 0 };
  const oldNames = sortedDir(assetsDir);
  const contents = new Map();
  for (const name of oldNames) contents.set(name, readFileSync(join(assetsDir, name)));
  const renames = new Map();
  let vectorized = 0;
  for (const name of oldNames) {
    if (!name.toLowerCase().endsWith('.svg')) continue;
    const data = contents.get(name);
    const text = data.toString('utf8');
    if (!findEmbeddedRasterSvg(text)) continue;
    const result = await vectorizeEmbeddedRasterImages(text);
    if (!result) {
      throw new Error(`unsupported embedded raster in shared SVG asset: ${name}`);
    }
    const remaining = findEmbeddedRasterSvg(result.svg);
    if (remaining) {
      throw new Error(`embedded raster remains in shared SVG asset ${name}: ${remaining}`);
    }
    vectorized++;
    const buffer = Buffer.from(result.svg, 'utf8');
    const nextName = sharedAssetName(buffer, 'svg');
    const existing = contents.get(nextName);
    if (existing && !existing.equals(buffer)) {
      throw new Error(`shared asset hash collision after vectorization: ${nextName}`);
    }
    contents.set(nextName, buffer);
    if (nextName !== name) renames.set(name, nextName);
  }
  if (!renames.size) return { vectorized, renamed: 0, rewritten: 0 };
  for (const name of renames.values()) {
    writeFileSync(join(assetsDir, name), contents.get(name));
  }
  let rewritten = 0;
  const refRe = /_shared\/assets\/([0-9a-f]{12}\.[A-Za-z0-9]+)/g;
  for (const rel of sortedFilesRecursive(root)) {
    const ext = extname(rel).toLowerCase();
    if (!SHARED_REF_TEXT_EXT.has(ext)) continue;
    const file = join(root, rel);
    const before = readFileSync(file, 'utf8');
    const after = before.replace(refRe, (match, name) => (
      renames.has(name) ? `_shared/assets/${renames.get(name)}` : match
    ));
    if (after !== before) {
      writeFileSync(file, after);
      rewritten++;
    }
  }
  for (const oldName of renames.keys()) {
    rmSync(join(assetsDir, oldName), { force: true });
  }
  return { vectorized, renamed: renames.size, rewritten };
}

// Count shared asset files and unique per-screen shared references from HTML.
export function designIndexCounts(root) {
  const assetsDir = join(root, '_shared/assets');
  const total = existsSync(assetsDir) ? sortedDir(assetsDir).length : 0;
  const screens = new Map();
  for (const screen of sortedSubdirs(root).filter((name) => isScreenDirName(name))) {
    const htmlPath = join(root, screen, 'index.html');
    if (!existsSync(htmlPath)) continue;
    const html = readFileSync(htmlPath, 'utf8');
    const refs = new Set();
    for (const match of html.matchAll(/\.\.\/_shared\/assets\/([0-9a-f]{12}\.[A-Za-z0-9]+)/g)) {
      refs.add(match[1]);
    }
    screens.set(screen, refs.size);
  }
  return { total, screens };
}

// Build the updated 1230 DESIGN_INDEX section text from the generated output tree.
function buildDesignIndexUpdate(root, indexPath, ops = {}) {
  const read = ops.readFileSync ?? readFileSync;
  const counts = designIndexCounts(root);
  const text = read(indexPath, 'utf8');
  const startTag = '<!-- design-screens:1230:start -->';
  const endTag = '<!-- design-screens:1230:end -->';
  const start = text.indexOf(startTag);
  const end = text.indexOf(endTag);
  if (start < 0 || end < start) throw new Error('DESIGN_INDEX.md missing 1230 section markers');
  let section = text.slice(start, end);
  section = section.replace(/(\d+)(\s+screens,)/, `${counts.screens.size}$2`);
  section = section.replace(/(\d+)(\s+content-hash shared assets)/, `${counts.total}$2`);
  const existingRows = new Set();
  section = section.split('\n').flatMap((line) => {
    const match = /^\| `([^`]+)` \|/.exec(line);
    if (!match) return [line];
    existingRows.add(match[1]);
    if (!counts.screens.has(match[1])) return [];
    return [line.replace(/assets: \d+ shared,/, `assets: ${counts.screens.get(match[1])} shared,`)];
  }).join('\n');
  for (const screen of counts.screens.keys()) {
    if (!existingRows.has(screen)) throw new Error(`DESIGN_INDEX.md missing row for screen: ${screen}`);
  }
  const next = text.slice(0, start) + section + text.slice(end);
  return { counts, previous: text, next, changed: next !== text };
}

// Rewrite the 1230 DESIGN_INDEX section counters from the generated output tree.
export function updateDesignIndex1230(root, indexPath, ops = {}) {
  const plan = buildDesignIndexUpdate(root, indexPath, ops);
  const write = ops.writeFileSync ?? writeFileSync;
  if (plan.changed) write(indexPath, plan.next);
  return { ...plan.counts, changed: plan.changed };
}

function encodeScheme(url) {
  return url.replace(/^https?/i, (scheme) => `&#${scheme.charCodeAt(0)};${scheme.slice(1)}`);
}

export function findXmlTagEnd(text, start) {
  let quote = null;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

export function findXmlDeclarationEnd(text, start) {
  let quote = null;
  let bracketDepth = 0;
  for (let i = start + 2; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      const end = findHtmlCommentEnd(text, i);
      if (end < 0) return -1;
      i = end - 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '[') {
      bracketDepth++;
      continue;
    }
    if (ch === ']' && bracketDepth > 0) {
      bracketDepth--;
      continue;
    }
    if (ch === '>' && bracketDepth === 0) return i;
  }
  return -1;
}

export function isUnsafeXmlDeclaration(declaration) {
  const value = String(declaration);
  if (/<!ENTITY\b/i.test(value)) return true;
  const trimmed = value.trim();
  if (!/^<!DOCTYPE\b/i.test(trimmed)) return false;
  return trimmed.includes('[')
    || /\b(?:SYSTEM|PUBLIC)\b/i.test(trimmed)
    || /\b[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
}

// Detect `<script>` elements in SVG/XML, including namespace-prefixed names.
export function hasSvgScriptElement(svg) {
  const s = String(svg);
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    if (s.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(s, lt);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt + 9);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    if (s[lt + 1] === '!') {
      const end = findXmlDeclarationEnd(s, lt);
      if (end < 0) {
        if (isUnsafeXmlDeclaration(s.slice(lt))) return true;
        break;
      }
      if (isUnsafeXmlDeclaration(s.slice(lt, end + 1))) return true;
      i = end + 1;
      continue;
    }
    if (s[lt + 1] === '?' || s[lt + 1] === '/') {
      const end = findXmlTagEnd(s, lt);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    const nameMatch = /^<([^\s/>="']+)/.exec(s.slice(lt));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    if (htmlLocalName(nameMatch[1]) === 'script') return true;
    const end = findXmlTagEnd(s, lt);
    if (end < 0) break;
    i = end + 1;
  }
  return false;
}

function escapeRegexText(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function skipSvgElement(s, from, local, rawTag) {
  if (/\/\s*>$/.test(rawTag)) return from;
  const re = new RegExp(`</(?:[^\\s/>="']*:)?${escapeRegexText(local)}(?=[\\s/>])[^>]*>`, 'i');
  const match = re.exec(s.slice(from));
  return match ? from + match.index + match[0].length : s.length;
}

// Preserve only known XML namespace URIs (scheme-encoded so raw SVG text has no
// http(s):// while XML parsers resolve the same URI). Strip scripts, active
// containers, event handlers, unknown elements/attributes, and external URLs.
export function neutralizeSvgExternalUrls(svg) {
  const s = String(svg);
  let result = '';
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      result += s.slice(i);
      break;
    }
    result += s.slice(i, lt);
    if (s.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(s, lt);
      if (end < 0) break;
      result += s.slice(lt, end);
      i = end;
      continue;
    }
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt + 9);
      if (end < 0) {
        result += s.slice(lt);
        break;
      }
      result += s.slice(lt, end + 3);
      i = end + 3;
      continue;
    }
    if (s[lt + 1] === '?') {
      const end = findXmlTagEnd(s, lt);
      if (end < 0) {
        result += s.slice(lt);
        break;
      }
      const pi = s.slice(lt, end + 1);
      const target = /^<\?\s*([^\s?>]+)/.exec(pi)?.[1]?.toLowerCase() || '';
      if (target === 'xml') result += pi;
      i = end + 1;
      continue;
    }
    if (s[lt + 1] === '!') {
      const end = findXmlDeclarationEnd(s, lt);
      if (end < 0) {
        if (!isUnsafeXmlDeclaration(s.slice(lt))) result += s.slice(lt);
        break;
      }
      const declaration = s.slice(lt, end + 1);
      if (!isUnsafeXmlDeclaration(declaration)) result += declaration;
      i = end + 1;
      continue;
    }
    if (s[lt + 1] === '/') {
      const m = /^<\/([^\s/>="']+)/.exec(s.slice(lt));
      if (!m) {
        result += '<';
        i = lt + 1;
        continue;
      }
      const end = findXmlTagEnd(s, lt);
      if (end < 0) break;
      const rawClose = s.slice(lt, end + 1);
      if (htmlLocalName(m[1]) === 'style' && !SVG_STYLE_CLOSE_TAG_RE.test(rawClose)) {
        throw new Error('malformed style closing tag in SVG');
      }
      if (isAllowedSvgTag(m[1]) && htmlLocalName(m[1]) !== 'style') result += rawClose;
      i = end + 1;
      continue;
    }
    const nameMatch = /^<([^\s/>="']+)/.exec(s.slice(lt));
    if (!nameMatch) {
      result += '<';
      i = lt + 1;
      continue;
    }
    const local = htmlLocalName(nameMatch[1]);
    const { attrs, end } = parseTagAttributes(s, lt + nameMatch[0].length);
    const rawTagEnd = end < s.length && s[end] === '>' ? end + 1 : end;
    const rawTag = s.slice(lt, rawTagEnd);
    if (!isAllowedSvgTag(nameMatch[1])) {
      i = skipSvgElement(s, rawTagEnd, local, rawTag);
      continue;
    }
    const edits = [];
    for (const attr of attrs) {
      const attrName = attr.name.toLowerCase();
      if (!isAllowedSvgAttr(attrName)) {
        edits.push({ start: attr.start, end: attr.end, value: '' });
        continue;
      }
      if (/^xmlns(?::|$)/.test(attrName)) {
        if (attr.rawValue == null) {
          edits.push({ start: attr.start, end: attr.end, value: '' });
          continue;
        }
        const decoded = decodeForScan(attr.rawValue).trim();
        if (!KNOWN_XML_NAMESPACES.has(decoded)) {
          edits.push({ start: attr.start, end: attr.end, value: '' });
        } else {
          const encoded = encodeScheme(decoded);
          if (encoded !== attr.rawValue) {
            edits.push({ start: attr.valueStart, end: attr.valueEnd, value: encoded });
          }
        }
        continue;
      }
      if (attr.rawValue == null) continue;
      const decoded = decodeForScan(attr.rawValue);
      const urlAttr = HTML_URL_ATTRS.has(attrName) || /(?:href|src)$/i.test(attrName);
      if (urlAttr) {
        const normalized = normalizeUrlForScan(decoded);
        if (!normalized || isDisallowedUrlValue(normalized, { allowDataImage: true })) {
          edits.push({ start: attr.start, end: attr.end, value: '' });
          continue;
        }
      }
      if (isActiveUrlValue(decoded)) {
        edits.push({ start: attr.start, end: attr.end, value: '' });
        continue;
      }
      if (attrName === 'style') {
        if (findExternalUrls(decoded).length) {
          edits.push({ start: attr.start, end: attr.end, value: '' });
          continue;
        }
        const cleaned = sanitizeCssActive(decoded, { decode: false, allowDataImage: true });
        if (cleaned !== decoded) {
          edits.push({
            start: attr.start,
            end: attr.end,
            value: `${attr.name}="${escapeHtmlAttribute(cleaned)}"`,
          });
        }
        continue;
      }
      if (findExternalUrls(decoded).length) {
        edits.push({ start: attr.start, end: attr.end, value: '' });
        continue;
      }
      if (getCssValueRanges(attrName, decoded).length
        && /(?:url|(?:-webkit-|-moz-)?image-set|image)\s*\(|expression\s*\(|@import\b/i.test(decoded)) {
        const cleaned = sanitizeCssValue(decoded, attrName, { allowDataImage: true });
        if (cleaned !== decoded) {
          edits.push({
            start: attr.start,
            end: attr.end,
            value: `${attr.name}="${escapeHtmlAttribute(cleaned)}"`,
          });
        }
      }
    }
    let tagOut = rawTag;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      tagOut = tagOut.slice(0, edit.start - lt) + (edit.value ?? '') + tagOut.slice(edit.end - lt);
    }
    result += tagOut;
    i = rawTagEnd;
    if (local === 'style' && !/\/\s*>$/.test(rawTag)) {
      const rest = s.slice(rawTagEnd);
      if (findMalformedSvgStyleCloseTag(rest)) {
        throw new Error('malformed style closing tag in SVG');
      }
      const close = SVG_STYLE_CLOSE_RE.exec(rest);
      if (!close) {
        result += sanitizeSvgStyleCss(rest);
        i = s.length;
      } else {
        result += sanitizeSvgStyleCss(rest.slice(0, close.index));
        result += rest.slice(close.index, close.index + close[0].length);
        i = rawTagEnd + close.index + close[0].length;
      }
    }
  }
  return transformExternalUrls(result, () => '');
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

function sharedSvgLocalRefs(svg) {
  const text = String(svg);
  const refs = new Set();
  const addRef = (raw) => {
    const value = decodeForScan(unescapeHtml(String(raw))).trim();
    if (!value || value.startsWith('#') || /^data:/i.test(value)) return;
    refs.add(value);
  };
  const attrRe = /\b(?:xlink:href|href|src|poster|data|background)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let match;
  while ((match = attrRe.exec(text))) addRef(match[1] ?? match[2] ?? match[3] ?? '');
  for (const raw of extractCssUrls(text)) addRef(raw);
  return [...refs];
}

function normalizeAssetRef(value) {
  if (typeof value !== 'string') return null;
  let ref = decodeForScan(value).trim();
  if (ref.length >= 2 && (ref[0] === '"' || ref[0] === "'") && ref.at(-1) === ref[0]) {
    ref = ref.slice(1, -1).trim();
  }
  ref = ref.split(/[?#]/, 1)[0];
  try {
    ref = decodeURIComponent(ref);
  } catch {
    // Keep malformed percent sequences unchanged.
  }
  ref = ref.replace(/^(?:\.\/)+/, '');
  if (!ref.startsWith('assets/')) return null;
  const rest = ref.slice('assets/'.length);
  if (!rest || rest.includes('\\')) return null;
  const parts = rest.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return null;
  return `assets/${parts.join('/')}`;
}

const HTML_URL_ATTRS = new Set([
  'src', 'href', 'poster', 'data', 'xlink:href', 'background', 'action', 'formaction', 'ping',
]);

export function parseTagAttributes(html, start) {
  const attrs = [];
  let selfClosing = false;
  let i = start;
  while (i < html.length) {
    while (i < html.length && /\s/.test(html[i])) i++;
    if (i >= html.length || html[i] === '>') break;
    if (html[i] === '/') {
      if (html[i + 1] === '>') selfClosing = true;
      i++;
      continue;
    }
    const attrStart = i;
    while (i < html.length && !/[\s=/>]/.test(html[i])) i++;
    if (i === attrStart) {
      i++;
      continue;
    }
    const name = html.slice(attrStart, i).toLowerCase();
    while (i < html.length && /\s/.test(html[i])) i++;
    let rawValue = null;
    let quote = '';
    let valueStart = -1;
    let valueEnd = -1;
    if (html[i] === '=') {
      i++;
      while (i < html.length && /\s/.test(html[i])) i++;
      if (html[i] === '"' || html[i] === "'") {
        quote = html[i++];
        valueStart = i;
        while (i < html.length && html[i] !== quote) i++;
        valueEnd = i;
        if (html[i] === quote) i++;
      } else {
        valueStart = i;
        while (i < html.length && !/[\s>]/.test(html[i])) i++;
        valueEnd = i;
      }
      rawValue = html.slice(valueStart, valueEnd);
    }
    attrs.push({ name, rawValue, quote, start: attrStart, valueStart, valueEnd, end: i });
  }
  return { attrs, end: i, selfClosing };
}

function extractCssAssetRefs(text, addRef) {
  for (const value of extractCssUrls(String(text))) {
    const ref = normalizeAssetRef(value.trim());
    if (ref) addRef(ref);
  }
}

function extractCssValueAssetRefs(key, value, addRef) {
  const text = String(value);
  for (const range of getCssValueRanges(key, text)) {
    extractCssAssetRefs(text.slice(range.start, range.end), addRef);
  }
}

function splitAsciiWhitespace(value) {
  return String(value).split(/[\t\n\f\r ]+/).filter(Boolean);
}

function collectHtmlRefs(html) {
  const raw = String(html);
  const refs = new Set();
  const addRef = (value) => {
    const ref = normalizeAssetRef(value);
    if (ref) refs.add(ref);
  };
  let i = 0;
  while (i < raw.length) {
    const lt = raw.indexOf('<', i);
    if (lt < 0) break;
    if (raw.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(raw, lt);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (raw[lt + 1] === '!' || raw[lt + 1] === '?' || raw[lt + 1] === '/') {
      const end = raw[lt + 1] === '!' ? findXmlDeclarationEnd(raw, lt) : findXmlTagEnd(raw, lt);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    const nameMatch = /^<([A-Za-z][\w:.-]*)/.exec(raw.slice(lt));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    const tag = nameMatch[1].toLowerCase();
    const { attrs, end } = parseTagAttributes(raw, lt + nameMatch[0].length);
    for (const attr of attrs) {
      if (attr.rawValue == null) continue;
      const value = unescapeHtml(attr.rawValue).trim();
      if (attr.name === 'srcset' || attr.name === 'imagesrcset') {
        for (const token of parseSrcset(value)) addRef(token);
      } else if (attr.name === 'ping') {
        for (const token of splitAsciiWhitespace(value)) addRef(token);
      } else if (HTML_URL_ATTRS.has(attr.name)) {
        addRef(value);
      }
      extractCssValueAssetRefs(attr.name, value, addRef);
    }
    let next = end < raw.length && raw[end] === '>' ? end + 1 : end;
    if (tag === 'title' || tag === 'textarea') {
      const closeRe = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'i');
      const close = closeRe.exec(raw.slice(next));
      if (!close) break;
      i = next + close.index + close[0].length;
    } else if (tag === 'style' || tag === 'script') {
      const closeRe = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = raw.slice(next);
      const close = closeRe.exec(rest);
      if (!close) break;
      if (tag === 'style') extractCssAssetRefs(rest.slice(0, close.index), addRef);
      i = next + close.index + close[0].length;
    } else {
      i = next;
    }
  }
  return refs;
}

function walkJsonStrings(value, onString, key = '') {
  if (typeof value === 'string') {
    onString(value, key);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) walkJsonStrings(item, onString, key);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [childKey, item] of Object.entries(value)) {
      walkJsonStrings(item, onString, childKey);
    }
  }
}

function splitJsonListTokens(key, text) {
  const name = String(key).toLowerCase();
  const decoded = unescapeHtml(text);
  if (name === 'ping') return splitAsciiWhitespace(decoded);
  if (name === 'srcset' || name === 'imagesrcset') return parseSrcset(decoded);
  return null;
}

const JSON_TEXT_KEYS = new Set([
  'content', 'name', 'title', 'text', 'description', 'desc', 'label', 'note', 'notes',
  'tooltip', 'placeholder', 'alt', 'caption', 'message', 'meta', 'metadata',
]);

export function isJsonTextKey(key) {
  return JSON_TEXT_KEYS.has(String(key).toLowerCase());
}

function collectJsonRefs(json) {
  const refs = new Set();
  walkJsonStrings(json, (text, key) => {
    const listTokens = splitJsonListTokens(key, text);
    if (listTokens) {
      for (const token of listTokens) {
        const direct = normalizeAssetRef(token);
        if (direct) refs.add(direct);
      }
      return;
    }
    if (isJsonTextKey(key)) return;
    const direct = normalizeAssetRef(text);
    if (direct) refs.add(direct);
    extractCssValueAssetRefs(key, text, (ref) => refs.add(ref));
  });
  return refs;
}

function rewriteJsonCssRefs(text, refMap) {
  const sourceText = String(text);
  const { text: decoded, map } = decodeTextAndMap(sourceText, 2);
  const edits = [];
  const unquote = (value) => String(value).trim().replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
  const addEdit = (start, end, target, isImport) => {
    const rawStart = map[start]?.start;
    const rawEnd = map[end - 1]?.end;
    if (rawStart == null || rawEnd == null) return;
    edits.push({ start: rawStart, end: rawEnd, target, isImport });
  };
  const urlRe = /(?:^|[^\w-])url\s*\(/gi;
  let urlMatch;
  while ((urlMatch = urlRe.exec(decoded))) {
    const prefix = /^[^\w-]/.test(urlMatch[0]) ? urlMatch[0][0] : '';
    const start = urlMatch.index + prefix.length;
    const open = urlMatch.index + urlMatch[0].length - 1;
    const end = findCssFunctionEnd(decoded, open);
    if (end < 0) break;
    const target = refMap.get(normalizeAssetRef(unquote(decoded.slice(open + 1, end))));
    if (target) addEdit(start, end + 1, target, false);
    urlRe.lastIndex = end + 1;
  }
  for (const match of decoded.matchAll(/@import(?:\s|\/\*[\s\S]*?\*\/)*(?:"([^"]*)"|'([^']*)')/gi)) {
    const target = refMap.get(normalizeAssetRef((match[1] ?? match[2] ?? '').trim()));
    if (target) addEdit(match.index, match.index + match[0].length, target, true);
  }
  let out = sourceText;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    const prefix = edit.isImport ? '@import ' : 'url(';
    const replacement = `${prefix}"${edit.target}"${edit.isImport ? '' : ')'}`;
    out = out.slice(0, edit.start) + replacement + out.slice(edit.end);
  }
  for (const [source, target] of refMap) {
    out = rewriteCssImageSetRefs(out, source, target);
  }
  return out;
}

function rewriteJsonListValue(value, key, refMap) {
  const name = String(key).toLowerCase();
  const rewriteToken = (token) => {
    const ref = normalizeAssetRef(token);
    return ref && refMap.has(ref) ? refMap.get(ref) : token;
  };
  if (name === 'ping') return rewriteWhitespaceList(value, rewriteToken);
  if (name === 'srcset' || name === 'imagesrcset') return rewriteSrcsetValue(value, rewriteToken);
  return value;
}

function rewriteJsonSrc(value, refMap, key = '') {
  if (typeof value === 'string') {
    const listKey = String(key).toLowerCase();
    if (listKey === 'ping' || listKey === 'srcset' || listKey === 'imagesrcset') {
      return rewriteJsonCssRefs(rewriteJsonListValue(value, key, refMap), refMap);
    }
    if (isJsonTextKey(key)) return value;
    const ref = normalizeAssetRef(value);
    if (ref && refMap.has(ref)) return refMap.get(ref);
    const cssRanges = getCssValueRanges(key, value);
    if (cssRanges.length) {
      let out = '';
      let last = 0;
      for (const range of cssRanges) {
        out += value.slice(last, range.start)
          + rewriteJsonCssRefs(value.slice(range.start, range.end), refMap);
        last = range.end;
      }
      return out + value.slice(last);
    }
    return value;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = rewriteJsonSrc(value[i], refMap, key);
    return value;
  }
  if (value && typeof value === 'object') {
    for (const [childKey, item] of Object.entries(value)) {
      value[childKey] = rewriteJsonSrc(item, refMap, childKey);
    }
  }
  return value;
}

function jsonListKey(key) {
  const name = String(key).toLowerCase();
  return name === 'ping' || name === 'srcset' || name === 'imagesrcset' ? name : '';
}

export function findJsonStringExternalUrls(value, key = '', options = {}) {
  const text = String(value);
  if (key && !isJsonResourceKey(key)) return [];
  const listKey = jsonListKey(key);
  const scanOptions = { ...options, cssComments: false, lineComments: false };
  if (!listKey) return findExternalUrls(text, scanOptions);
  const urls = new Set();
  const visit = (token) => {
    for (const url of findExternalUrls(token, scanOptions)) {
      urls.add(url);
    }
    return token;
  };
  if (listKey === 'ping') rewriteWhitespaceList(text, visit);
  else rewriteSrcsetValue(text, visit);
  return [...urls];
}

export function findJsonExternalUrls(value, basePath = '') {
  const found = [];
  const walk = (node, path, key = '') => {
    if (typeof node === 'string') {
      for (const url of findJsonStringExternalUrls(node, key)) {
        found.push({ path, url });
      }
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, `${path}[${index}]`, key));
      return;
    }
    if (node && typeof node === 'object') {
      for (const [childKey, item] of Object.entries(node)) {
        walk(item, path ? `${path}.${childKey}` : childKey, childKey);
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
  const cleanString = (text, path, key = '') => {
    const active = findActiveUrlInText(text);
    if (active) {
      changes.push({ path, url: active, action: 'dropped' });
      return { keep: false, value: text };
    }
    if (key && !isJsonResourceKey(key)) return { keep: true, value: text };
    if (isRasterReference(text) && !findJsonStringExternalUrls(text, key).length) {
      changes.push({ path, url: text.split(/[?#]/)[0], action: 'dropped' });
      return { keep: false, value: text };
    }
    if (hasNormalizedUrlBackslashes(text)) {
      const urls = findJsonStringExternalUrls(text, key);
      for (const url of urls) {
        changes.push({ path, url: url.split(/[?#]/)[0].replace(/[.,;:]+$/, ''), action: 'dropped' });
      }
      return { keep: false };
    }
    const urls = findJsonStringExternalUrls(text, key);
    if (!urls.length) return { keep: true, value: text };
    const targets = new Map();
    const unresolved = [];
    for (const url of urls) {
      const cleanUrl = url.split(/[?#]/)[0].replace(/[.,;:]+$/, '');
      const name = cleanUrl.split(/[/\\]/).pop() || '';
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
    const rewriteUrl = (url) => {
      const cleanUrl = url.split(/[?#]/)[0].replace(/[.,;:]+$/, '');
      const suffix = /[.,;:]+$/.exec(url)?.[0] ?? '';
      const target = targets.get(url);
      changes.push({ path, url: cleanUrl, action: 'rewritten', target });
      return `${target}${suffix}`;
    };
    const rewriteToken = (token) => transformExternalUrls(
      token,
      rewriteUrl,
      { cssComments: false, lineComments: false },
    );
    const listKey = jsonListKey(key);
    let out;
    if (listKey === 'ping') out = rewriteWhitespaceList(text, rewriteToken);
    else if (listKey) out = rewriteSrcsetValue(text, rewriteToken);
    else out = transformExternalUrls(text, rewriteUrl, { cssComments: false, lineComments: false });
    return { keep: true, value: out };
  };
  const walk = (node, path, key = '') => {
    if (Array.isArray(node)) {
      const out = [];
      node.forEach((item, index) => {
        const childPath = `${path}[${index}]`;
        if (typeof item === 'string') {
          const result = cleanString(item, childPath, key);
          if (result.keep) out.push(result.value);
        } else {
          out.push(walk(item, childPath, key));
        }
      });
      return out;
    }
    if (node && typeof node === 'object') {
      const out = {};
      for (const [childKey, item] of Object.entries(node)) {
        const childPath = path ? `${path}.${childKey}` : childKey;
        if (typeof item === 'string') {
          const result = cleanString(item, childPath, childKey);
          if (result.keep) out[childKey] = result.value;
        } else {
          out[childKey] = walk(item, childPath, childKey);
        }
      }
      return out;
    }
    return node;
  };
  if (typeof value === 'string') {
    const result = cleanString(value, '');
    return { value: result.keep ? result.value : '', changes };
  }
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

function compareCodePoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedFilesRecursive(dir, prefix = '') {
  if (!existsSync(dir)) return [];
  const out = [];
  const entries = readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => compareCodePoints(a.name, b.name));
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...sortedFilesRecursive(join(dir, entry.name), rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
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

export function listArchiveEntries(zipPath) {
  const archiveBytes = statSync(zipPath).size;
  if (archiveBytes > ZIP_LIMITS.maxArchiveBytes) {
    throw new Error(`archive exceeds size limit: ${archiveBytes} bytes`);
  }
  const py = [
    'import json, struct, sys, zipfile',
    'path = sys.argv[1]',
    'limit = int(sys.argv[2])',
    'name_limit = int(sys.argv[3])',
    'dir_limit = int(sys.argv[4])',
    'with open(path, "rb") as f:',
    '    f.seek(0, 2)',
    '    size = f.tell()',
    '    tail_len = min(size, 22 + 65535)',
    '    f.seek(size - tail_len)',
    '    tail = f.read(tail_len)',
    '    eocd_rel = -1',
    '    search_end = len(tail)',
    '    while search_end >= 0:',
    '        found = tail.rfind(b"PK\\x05\\x06", 0, search_end)',
    '        if found < 0 or len(tail) - found < 22:',
    '            break',
    '        comment_len = struct.unpack_from("<H", tail, found + 20)[0]',
    '        if found + 22 + comment_len == len(tail):',
    '            eocd_rel = found',
    '            break',
    '        search_end = found',
    '    if eocd_rel >= 0:',
    '        eocd = tail[eocd_rel:eocd_rel + 22]',
    '        eocd_total = struct.unpack_from("<H", eocd, 10)[0]',
    '        cd_size = struct.unpack_from("<I", eocd, 12)[0]',
    '        cd_offset = struct.unpack_from("<I", eocd, 16)[0]',
    '        total = eocd_total',
    '        cd_base = size - len(tail) + eocd_rel',
    '        if eocd_rel >= 20:',
    '            loc = tail[eocd_rel - 20:eocd_rel]',
    '            if loc[:4] == b"PK\\x06\\x07":',
    '                zoff = struct.unpack_from("<Q", loc, 8)[0]',
    '                diskno = struct.unpack_from("<I", loc, 4)[0]',
    '                disks = struct.unpack_from("<I", loc, 16)[0]',
    '                if diskno != 0 or disks > 1 or zoff + 56 > size:',
    '                    raise SystemExit("invalid ZIP64 directory locator")',
    '                f.seek(zoff)',
    '                z64 = f.read(56)',
    '                if len(z64) < 56 or z64[:4] != b"PK\\x06\\x06":',
    '                    raise SystemExit("invalid ZIP64 directory record")',
    '                total = struct.unpack_from("<Q", z64, 32)[0]',
    '                cd_size = struct.unpack_from("<Q", z64, 40)[0]',
    '                cd_offset = struct.unpack_from("<Q", z64, 48)[0]',
    '                cd_base = zoff',
    '                if eocd_total != 0xffff and eocd_total > total:',
    '                    total = eocd_total',
    '        if eocd_total == 0xffff and total == 0xffff:',
    '            total = limit + 1',
    '        if total > limit:',
    '            raise SystemExit(f"archive has more than {limit} entries")',
    '        if cd_size > dir_limit:',
    '            raise SystemExit("archive central directory exceeds size limit")',
    '        concat = cd_base - cd_size - cd_offset',
    '        cd_start = cd_offset + concat',
    '        if concat < 0 or cd_start < 0 or cd_start + cd_size > size:',
    '            raise SystemExit("invalid central directory bounds")',
    '        f.seek(cd_start)',
    '        remaining = cd_size',
    '        headers = 0',
    '        while remaining > 0:',
    '            header = f.read(46)',
    '            if remaining < 46 or len(header) != 46 or header[:4] != b"PK\\x01\\x02":',
    '                raise SystemExit("invalid central directory header")',
    '            name_len, extra_len, comment_len = struct.unpack_from("<HHH", header, 28)',
    '            span = 46 + name_len + extra_len + comment_len',
    '            if span > remaining:',
    '                raise SystemExit("invalid central directory header")',
    '            f.seek(span - 46, 1)',
    '            remaining -= span',
    '            headers += 1',
    '            if headers > limit:',
    '                raise SystemExit(f"archive has more than {limit} entries")',
    'with zipfile.ZipFile(path) as z:',
    '    infos = z.infolist()',
    '    if len(infos) > limit:',
    '        raise SystemExit(f"archive has more than {limit} entries")',
    '    filename_bytes = 0',
    '    entries = []',
    '    for i in infos:',
    '        filename_bytes += len(i.filename.encode("utf-8", "replace"))',
    '        if filename_bytes > name_limit:',
    '            raise SystemExit("archive exceeds filename byte limit")',
    '        entries.append({"name": i.filename, "file_size": i.file_size, "compress_size": i.compress_size})',
    '    print(json.dumps(entries))',
  ].join('\n');
  const raw = execFileSync('python3', [
    '-c', py, zipPath, String(ZIP_LIMITS.maxEntries), String(ZIP_LIMITS.maxFilenameBytes),
    String(ZIP_LIMITS.maxCentralDirectoryBytes),
  ], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(raw);
}

function validateArchiveEntries(zipPath) {
  const entries = listArchiveEntries(zipPath);
  let entryCount = 0;
  let totalBytes = 0;
  for (const info of entries) {
    entryCount++;
    if (entryCount > ZIP_LIMITS.maxEntries) {
      throw new Error(`archive has more than ${ZIP_LIMITS.maxEntries} entries`);
    }
    const safe = normalizeEntryPath(info.name);
    if (!safe || safe.endsWith('/')) continue;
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
    '        count += 1',
    "        if count > max_entries: raise SystemExit('archive entry count limit exceeded')",
    "        if not p or p.endswith('/'): continue",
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
  const tailwindPath = join(REPO_SHARED, 'tailwind-play.js');
  if (!existsSync(tailwindPath)) throw new Error('missing repository 1230 _shared/tailwind-play.js');
  return { fonts, tailwind: readFileSync(tailwindPath) };
}

function findTagAttr(tag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  if (!m) return null;
  return { raw: m[1] ?? m[2] ?? m[3] ?? '', match: m[0] };
}

function cleanCssUrlValue(rawInside) {
  const decoded = decodeForScan(normalizeSpecialSchemeBackslashes(rawInside)).trim();
  const stripped = decoded.replace(/^(['"])([\s\S]*)\1$/, '$2');
  const quote = /^['"]/.test(decoded) ? decoded[0] : '';
  return { decoded: stripped, quote };
}

const ALLOWED_SCRIPT_SRC = '../_shared/tailwind-play.js';
const HTML_ALLOWED_TAGS = new Set([
  'html', 'head', 'meta', 'title', 'style', 'script', 'body', 'div', 'span', 'img',
  'br', 'hr', 'p', 'a', 'strong', 'em', 'b', 'i', 'u', 's', 'small', 'code', 'pre',
  'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
  'label', 'button', 'input', 'select', 'option', 'textarea', 'header', 'footer',
  'main', 'section', 'article', 'nav', 'figure', 'figcaption', 'picture', 'source',
  'video', 'audio', 'canvas', 'svg', 'path', 'g', 'rect', 'circle', 'ellipse', 'line',
  'polyline', 'polygon', 'text', 'tspan', 'defs', 'symbol', 'use',
]);

function decodePercentRepeated(value) {
  let out = String(value);
  for (let i = 0; i < 3; i++) {
    const next = out.replace(/%([0-9a-f]{2})/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (next === out) break;
    out = next;
  }
  return out;
}

export function hasDisallowedRelativePath(value) {
  const rawPath = String(value).split(/[?#]/, 1)[0];
  const path = decodePercentRepeated(rawPath);
  if (path.startsWith('/') || path.startsWith('\\') || path.includes('\\')) return true;
  const parts = path.split('/').filter((part) => part !== '.' && part !== '');
  if (parts.filter((part) => part === '..').length > 1) return true;
  return parts[0] === '..' && parts[1] !== '_shared';
}

function normalizeUrlEntityForScan(value) {
  return removeAsciiTabsNewlines(trimC0Space(decodeHtmlEntities(String(value))));
}

export function isRasterReference(value, { allowScreenshot = false } = {}) {
  const v = normalizeUrlEntityForScan(value);
  if (!v) return false;
  if (RASTER_DATA_IMAGE_RE.test(v) || RASTER_DATA_IMAGE_RE.test(normalizeUrlForScan(v))) return true;
  const rawPath = normalizeUrlForScan(v).split(/[?#]/, 1)[0];
  const decoded = decodePercentRepeated(rawPath);
  const base = decoded.split(/[/\\]/).pop().toLowerCase();
  if (allowScreenshot && base === 'screenshot.png') return false;
  return RASTER_ASSET_EXTS.has(extname(base));
}

export function isDisallowedUrlValue(value, { allowDataImage = false } = {}) {
  const v = normalizeUrlEntityForScan(value);
  if (!v || v.startsWith('#')) return false;
  if (hasDisallowedRelativePath(v)) return true;
  if (isRasterReference(v)) {
    if (allowDataImage && RASTER_DATA_IMAGE_RE.test(normalizeUrlForScan(v))) return false;
    return true;
  }
  const decoded = normalizeUrlForScan(decodePercentRepeated(v));
  if (/^[a-z][a-z0-9+.-]*:/i.test(decoded)) return true;
  return false;
}

const INLINE_RASTER_DATA_URI_RE = /data:image\/(?:png|jpe?g|gif|webp|avif)(?:;[^,]*)?,[^"'()\s<>]*/gi;

export async function vectorizeInlineRasterDataImages(text, registerSvg) {
  const source = String(text);
  const edits = [];
  for (const match of source.matchAll(INLINE_RASTER_DATA_URI_RE)) {
    const uri = match[0];
    const parsed = /^data:image\/[a-z0-9.+-]+((?:;[^,]*)?),([\s\S]*)$/i.exec(uri);
    if (!parsed) continue;
    const isBase64 = /;base64(?:;|$)/i.test(parsed[1]);
    let data;
    try {
      data = isBase64
        ? Buffer.from(parsed[2].replace(/\s+/g, ''), 'base64')
        : Buffer.from(decodeURIComponent(parsed[2]), 'binary');
    } catch (error) {
      throw new Error(`cannot vectorize inline raster data URI: ${error?.message ?? String(error)}`);
    }
    if (!data.length) throw new Error('cannot vectorize inline raster data URI: empty image data');
    let traced;
    try {
      traced = await tracePngToSvg(data);
    } catch (error) {
      throw new Error(`cannot vectorize inline raster data URI: ${error?.message ?? String(error)}`);
    }
    const svg = traced?.svg;
    if (!svg) throw new Error('cannot vectorize inline raster data URI: tracer returned no SVG');
    const name = await registerSvg(Buffer.from(svg, 'utf8'));
    edits.push({ start: match.index, end: match.index + uri.length, replacement: `../_shared/assets/${name}` });
  }
  let out = source;
  for (const edit of edits.reverse()) {
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
  }
  return out;
}

function isDisallowedCssImageUrl(value, options = {}) {
  const decoded = decodeForScan(value).trim().replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
  return isDisallowedUrlValue(decoded, options);
}

function escapeStyleCss(css) {
  return String(css).replace(/</g, '\\3c ').replace(/>/g, '\\3e ');
}

function sanitizeSvgStyleCss(css, options) {
  const cleaned = sanitizeCssActive(stripCssLineContinuations(css), options);
  const decoded = decodeForScan(cleaned);
  if (/<\s*\/?\s*[A-Za-z!]/.test(decoded) || /\bon[a-z]+\s*=/i.test(decoded)) return '';
  return escapeStyleCss(cleaned);
}

function cssValueForScan(value) {
  return decodeForScan(value).trim().replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
}

function replaceCssUrlFunctions(css, replacer) {
  const s = String(css);
  let out = '';
  let last = 0;
  const re = /(?:^|[^\w-])url\s*\(/gi;
  let m;
  while ((m = re.exec(s))) {
    const prefix = /^[^\w-]/.test(m[0]) ? m[0][0] : '';
    const start = m.index + prefix.length;
    const open = m.index + m[0].length - 1;
    const end = findCssFunctionEnd(s, open);
    if (end < 0) {
      out += s.slice(last, start) + replacer(s.slice(open + 1), s.slice(start));
      last = s.length;
      break;
    }
    const inner = s.slice(open + 1, end);
    out += s.slice(last, start) + replacer(inner, s.slice(start, end + 1));
    last = end + 1;
    re.lastIndex = end + 1;
  }
  return out + s.slice(last);
}

function sanitizeCssImports(css) {
  const s = String(css);
  const scan = maskCssStringsForScan(s);
  let out = '';
  let last = 0;
  const re = /@import\s*/gi;
  let m;
  while ((m = re.exec(scan))) {
    const valueStart = m.index + m[0].length;
    let value = '';
    let ruleEnd = -1;
    const urlMatch = /^url\s*\(/i.exec(s.slice(valueStart));
    if (urlMatch) {
      const open = valueStart + urlMatch[0].length - 1;
      const end = findCssFunctionEnd(s, open);
      if (end < 0) {
        value = s.slice(open + 1);
        ruleEnd = s.length;
      } else {
        value = s.slice(open + 1, end);
        const semi = s.indexOf(';', end + 1);
        ruleEnd = semi >= 0 ? semi + 1 : s.length;
      }
    } else if (s[valueStart] === '"' || s[valueStart] === "'") {
      const quote = s[valueStart];
      let j = valueStart + 1;
      let closed = false;
      while (j < s.length) {
        if (s[j] === '\\') {
          j += 2;
          continue;
        }
        if (s[j] === quote) {
          j++;
          closed = true;
          break;
        }
        j++;
      }
      if (closed || j >= s.length) {
        value = s.slice(valueStart, j);
        const semi = s.indexOf(';', j);
        ruleEnd = closed && semi >= 0 ? semi + 1 : s.length;
      }
    }
    if (ruleEnd < 0) {
      const semi = s.indexOf(';', valueStart);
      const invalidEnd = semi >= 0 ? semi + 1 : s.length;
      out += s.slice(last, m.index);
      last = invalidEnd;
      re.lastIndex = invalidEnd;
      continue;
    }
    const importValue = cssValueForScan(value);
    if (!importValue || isDisallowedUrlValue(importValue)) {
      out += s.slice(last, m.index);
      last = ruleEnd;
    }
    re.lastIndex = ruleEnd;
  }
  return out + s.slice(last);
}

function sanitizeCssValue(value, key, options = {}) {
  const text = String(value);
  const ranges = getCssValueRanges(key, text);
  if (!ranges.length) return text;
  let out = '';
  let last = 0;
  for (const range of ranges) {
    out += text.slice(last, range.start)
      + sanitizeCssActive(text.slice(range.start, range.end), { decode: false, ...options });
    last = range.end;
  }
  return out + text.slice(last);
}

function sanitizeCssActive(css, { decode = true, allowDataImage = false } = {}) {
  let out = decode ? normalizeCssForScan(css) : stripCssComments(String(css));
  out = stripCssLineContinuations(out);
  out = normalizeCssFunctionNames(out);
  out = sanitizeCssImports(out);
  out = replaceCssUrlFunctions(out, (inner, full) => {
    const value = cssValueForScan(inner);
    return !value || isDisallowedUrlValue(value, { allowDataImage }) ? 'none' : full;
  });
  out = rewriteCssImageFunctions(out, (body, strings) => {
    if (strings.some((value) => isDisallowedCssImageUrl(value, { allowDataImage }))) return true;
    const bare = replaceCssUrlFunctions(body, () => '');
    return /(?:^|[\s,(])["']?(?:\/|\\\\|[a-z][a-z0-9+.-]*:|\.\.[/\\](?!_shared[/\\]))/i.test(bare);
  });
  return out.replace(/expression\s*\(/gi, '(');
}

function sanitizeHtml(html) {
  const s = String(html);
  let out = '';
  let svgDepth = 0;
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      out += s.slice(i);
      break;
    }
    out += s.slice(i, lt);
    if (s.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(s, lt);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt + 9);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    if (s[lt + 1] === '!' || s[lt + 1] === '?') {
      const isDoctype = /^<!doctype\b/i.test(s.slice(lt, lt + 10));
      const end = isDoctype ? s.indexOf('>', lt + 2) : findXmlDeclarationEnd(s, lt);
      if (end < 0) break;
      const declaration = s.slice(lt, end + 1);
      if (isDoctype && /^<!doctype\s+html\s*>$/i.test(declaration)
        && !isUnsafeXmlDeclaration(declaration)) out += declaration;
      i = end + 1;
      continue;
    }
    if (s[lt + 1] === '/') {
      const m = /^<\/([A-Za-z][\w:.-]*)\s*>/.exec(s.slice(lt));
      if (!m) {
        i = lt + 1;
        continue;
      }
      const tag = m[1].toLowerCase();
      if (tag === 'svg' && svgDepth > 0) svgDepth--;
      if (HTML_ALLOWED_TAGS.has(tag) && tag !== 'script' && tag !== 'style') out += m[0];
      i = lt + m[0].length;
      continue;
    }
    const nameMatch = /^<([A-Za-z][\w:.-]*)/.exec(s.slice(lt));
    if (!nameMatch) {
      out += '<';
      i = lt + 1;
      continue;
    }
    const tag = nameMatch[1].toLowerCase();
    const { attrs, end, selfClosing } = parseTagAttributes(s, lt + nameMatch[0].length);
    const rawTagEnd = end < s.length && s[end] === '>' ? end + 1 : end;
    const rawTag = s.slice(lt, rawTagEnd);
    if (tag === 'svg' && !selfClosing) svgDepth++;
    if (tag === 'script') {
      const closeRe = /<\/script(?=[\s/>])[^>]*>/i;
      const rest = s.slice(rawTagEnd);
      const close = closeRe.exec(rest);
      const srcAttr = attrs.find((a) => a.name === 'src');
      const src = srcAttr && srcAttr.rawValue != null
        ? normalizeUrlForScan(srcAttr.rawValue)
        : '';
      if (src === ALLOWED_SCRIPT_SRC) {
        out += `<script src="${ALLOWED_SCRIPT_SRC}"></script>`;
      }
      i = close ? rawTagEnd + close.index + close[0].length : s.length;
      continue;
    }
    if (!HTML_ALLOWED_TAGS.has(tag)) {
      i = rawTagEnd;
      continue;
    }
    if (tag === 'style') {
      if (svgDepth > 0) {
        const closeRe = /<\/style(?=[\s/>])[^>]*>/i;
        const rest = s.slice(rawTagEnd);
        const close = closeRe.exec(rest);
        i = close ? rawTagEnd + close.index + close[0].length : s.length;
        continue;
      }
      if (selfClosing) {
        out += '<style></style>';
        i = rawTagEnd;
        continue;
      }
      const closeRe = /<\/style(?=[\s/>])[^>]*>/i;
      const rest = s.slice(rawTagEnd);
      const close = closeRe.exec(rest);
      const css = close ? rest.slice(0, close.index) : rest;
      const cleanedCss = escapeStyleCss(sanitizeCssActive(decodeForScan(css), { decode: false }));
      out += `<style>${cleanedCss}</style>`;
      i = close ? rawTagEnd + close.index + close[0].length : s.length;
      continue;
    }
    const removals = [];
    const replacements = [];
    for (const attr of attrs) {
      let remove = false;
      let replace = null;
      if (/^on/i.test(attr.name) || attr.name === 'srcdoc'
        || (tag === 'meta' && attr.name === 'http-equiv')) {
        remove = true;
      } else if ((attr.name === 'srcset' || attr.name === 'imagesrcset') && attr.rawValue != null) {
        const tokens = parseSrcset(unescapeHtml(attr.rawValue));
        if (!tokens.length || tokens.some((token) => isDisallowedUrlValue(token))) remove = true;
      } else if (attr.name === 'ping' && attr.rawValue != null) {
        const rawHtml = unescapeHtml(attr.rawValue);
        const tokens = splitAsciiWhitespace(decodeForScan(rawHtml));
        if (!tokens.length || tokens.some((token) => isDisallowedUrlValue(token))) remove = true;
      } else if (HTML_URL_ATTRS.has(attr.name) && attr.rawValue != null) {
        const decoded = decodeForScan(attr.rawValue).trim();
        const rawHtml = unescapeHtml(attr.rawValue);
        if (!decoded || isDisallowedUrlValue(rawHtml) || isDisallowedUrlValue(decoded)) remove = true;
      } else if (attr.rawValue != null) {
        const decoded = decodeForScan(attr.rawValue);
        const cssDecoded = stripCssLineContinuations(decoded);
        const hasCssFunction = /(?:url|(?:-webkit-|-moz-)?image-set|image|expression)\s*\(/i.test(cssDecoded);
        if (getCssValueRanges(attr.name, cssDecoded).length) {
          const cleaned = sanitizeCssValue(cssDecoded, attr.name);
          if (cleaned !== decoded || (attr.name.toLowerCase() === 'style' && hasCssFunction)) {
            replace = cleaned;
          }
        }
      }
      if (remove) removals.push({ start: attr.start, end: attr.end });
      else if (replace != null) {
        replacements.push({
          start: attr.start,
          end: attr.end,
          value: `${attr.name}="${escapeHtmlAttribute(replace)}"`,
        });
      } else if (attr.rawValue != null && /[<>]/.test(attr.rawValue)) {
        replacements.push({
          start: attr.valueStart,
          end: attr.valueEnd,
          value: attr.rawValue.replace(/</g, '&lt;').replace(/>/g, '&gt;'),
        });
      }
    }
    if (!removals.length && !replacements.length) {
      out += rawTag;
    } else {
      const edits = [...removals, ...replacements].sort((a, b) => b.start - a.start);
      let tagOut = rawTag;
      for (const edit of edits) {
        tagOut = tagOut.slice(0, edit.start - lt) + (edit.value ?? '')
          + tagOut.slice(edit.end - lt);
      }
      out += tagOut;
    }
    if (svgDepth === 0 && (tag === 'title' || tag === 'textarea')) {
      const closeRe = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = s.slice(rawTagEnd);
      const close = closeRe.exec(rest);
      const content = close ? rest.slice(0, close.index) : rest;
      out += content.replace(/</g, '&lt;').replace(/>/g, '&gt;');
      if (close) {
        out += `</${tag}>`;
        i = rawTagEnd + close.index + close[0].length;
      } else {
        i = s.length;
      }
      continue;
    }
    i = rawTagEnd;
  }
  return out;
}

function urlBasename(url) {
  return String(url).split(/[?#]/)[0].split(/[/\\]/).pop() || '';
}

export function applyHtmlFixes(html, {
  fonts, missingFonts, sharedFonts, resolveRemote = () => null, changes = [],
}) {
  let out = String(html);
  // Remote tailwind script -> local shared copy (including protocol-relative/encoded URLs).
  out = out.replace(/<script\b[^>]*>/gi, (tag) => {
    const attr = findTagAttr(tag, 'src');
    if (!attr) return tag;
    const decoded = decodeForScan(normalizeSpecialSchemeBackslashes(attr.raw)).trim();
    if (!findExternalUrls(decoded).length || !/tailwind/i.test(decoded)) return tag;
    const fixedAttr = attr.match.replace(attr.raw, '../_shared/tailwind-play.js');
    return tag.replace(attr.match, fixedAttr);
  });
  // Remote font-face URLs -> local files that exist; drop blocks for missing fonts.
  out = out.replace(/@font-face\s*\{[\s\S]*?\}\s*/gi, (block) => {
    const urlMatch = block.match(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"]+))\s*\)/i);
    if (!urlMatch) return block;
    const rawUrl = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3]).trim();
    const decodedUrl = decodeForScan(normalizeSpecialSchemeBackslashes(rawUrl)).trim()
      .replace(/^(['"])([\s\S]*)\1$/, '$2');
    if (!findExternalUrls(decodedUrl).length) return block;
    const name = urlBasename(decodedUrl);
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
  // Inline-block wrapper adds a baseline gap under the canvas; make it a block box.
  out = out.replace(/(<body\b[^>]*>\s*<div\b[^>]*\bclass=")([^"]*)(")/i, (match, prefix, cls, suffix) => {
    const tokens = cls.trim().split(/\s+/).filter(Boolean);
    if (!tokens.includes('inline-block')) return match;
    const next = tokens.filter((token) => token !== 'inline-block');
    for (const extra of ['block', 'align-top', 'leading-none']) {
      if (!next.includes(extra)) next.push(extra);
    }
    return `${prefix}${next.join(' ')}${suffix}`;
  });
  const record = (url, target) => {
    if (target) changes.push({ url, action: 'rewritten', target });
    else changes.push({ url, action: 'dropped' });
    return target;
  };
  // Drop external CSS @import rules before generic url() handling.
  out = out.replace(
    /@import(?:\s|\/\*[\s\S]*?\*\/)*(?:url\([^)]*\)|"[^"]*"|'[^']*')[^;]*;?/gi,
    (rule) => (findExternalUrls(rule).length ? '' : rule),
  );
  // Remote <img> tags: rewrite to a local shared asset or drop the tag.
  out = out.replace(/<img\b[^>]*>/gi, (tag) => {
    const attr = findTagAttr(tag, 'src');
    if (!attr) return tag;
    const decoded = decodeForScan(normalizeSpecialSchemeBackslashes(attr.raw)).trim();
    const urls = findExternalUrls(decoded);
    if (!urls.length) return tag;
    const url = urls[0];
    const target = record(url, resolveRemote(urlBasename(url), url));
    return target ? tag.replace(attr.raw, target) : '';
  });
  // Remote srcset candidates: replace or drop the whole candidate, including
  // its descriptor, so no orphan descriptor survives in the attribute.
  out = out.replace(/(\b(?:srcset|imagesrcset)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (full, prefix, dq, sq, unq) => {
      const rawValue = dq ?? sq ?? unq ?? '';
      const candidates = parseSrcsetCandidates(unescapeHtml(rawValue));
      const kept = [];
      let changed = false;
      for (const candidate of candidates) {
        const urls = findExternalUrls(candidate.url);
        if (!urls.length) {
          kept.push(candidate);
          continue;
        }
        changed = true;
        const url = urls[0];
        const target = record(url, resolveRemote(urlBasename(url), url));
        if (target) kept.push({ url: target, descriptor: candidate.descriptor });
      }
      if (!changed) return full;
      if (!kept.length) return '';
      const value = kept.map((candidate) => (
        candidate.descriptor ? `${candidate.url} ${candidate.descriptor}` : candidate.url
      )).join(', ');
      const quote = dq != null ? '"' : (sq != null ? "'" : '"');
      return `${prefix}${quote}${value}${quote}`;
    });
  // Remaining remote CSS url() references: rewrite or neutralize.
  out = out.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi, (full, dq, sq, raw) => {
    const { decoded, quote } = cleanCssUrlValue(dq ?? sq ?? raw ?? '');
    const urls = findExternalUrls(decoded);
    if (!urls.length) return full;
    const url = urls[0];
    const target = record(url, resolveRemote(urlBasename(url), url));
    return target ? `url(${quote}${target}${quote})` : 'none';
  });
  // Strip any other external URL left in attributes, comments, or inline text.
  out = transformExternalUrls(out, (url) => {
    const target = record(url, resolveRemote(urlBasename(url), url));
    return target || '';
  });
  // Apply a strict tag/attribute allow-list and remove active content.
  return sanitizeHtml(out);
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

function existingNonDirectory(p) {
  try {
    return !lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

const UNSAFE_SYSTEM_ROOTS = new Set([
  '/usr', '/etc', '/bin', '/sbin', '/lib', '/lib64', '/var', '/opt', '/boot',
  '/dev', '/proc', '/sys', '/run', '/media', '/mnt', '/srv',
]);

export function assertSafeRoots({
  outRoot, tempRoot, root = ROOT, home = homedir(), batchBase, tempBase,
}) {
  const rRoot = canonicalPath(root, 'repo root');
  const rHome = canonicalPath(home, 'home');
  const rCwd = canonicalPath(process.cwd(), 'cwd');
  let rOut;
  let rTemp;
  let rBatch;
  let rTempBase;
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
  try {
    rBatch = canonicalPath(batchBase ?? join(rRoot, 'docs/ui/source'), 'batch base');
    rTempBase = canonicalPath(tempBase ?? join(tmpdir(), 'opencode'), 'temp base');
  } catch (err) {
    throw new Error(`refusing unsafe root base: ${err.message}`);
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
    || [...UNSAFE_SYSTEM_ROOTS].some((systemRoot) => contains(systemRoot, p))
    || protectedPaths.some((protectedPath) => contains(p, protectedPath));
  if (unsafe(rOut)) throw new Error(`refusing unsafe output root: ${outRoot}`);
  if (unsafe(rTemp)) throw new Error(`refusing unsafe temp root: ${tempRoot}`);
  if (!contains(rBatch, rOut) || rOut === rBatch) {
    throw new Error(`refusing output root outside batch base: ${outRoot}`);
  }
  if (!contains(rTempBase, rTemp) || rTemp === rTempBase) {
    throw new Error(`refusing temp root outside dedicated temp base: ${tempRoot}`);
  }
  if (contains(rTemp, rOut) || contains(rOut, rTemp)) {
    throw new Error(`output root and temp root overlap: ${outRoot} / ${tempRoot}`);
  }
  if (existingNonDirectory(rOut)) {
    throw new Error(`refusing unsafe output root: ${outRoot} (not a directory)`);
  }
  if (existingNonDirectory(rTemp)) {
    throw new Error(`refusing unsafe temp root: ${tempRoot} (not a directory)`);
  }
  return { outRoot: rOut, tempRoot: rTemp };
}

export function commitOutput(stagingRoot, outRoot, { indexPath = null, ops } = {}) {
  const exists = ops?.existsSync ?? existsSync;
  const write = ops?.writeFileSync ?? writeFileSync;
  let indexPlan = null;
  if (indexPath) {
    if (!exists(indexPath)) throw new Error('DESIGN_INDEX.md missing');
    indexPlan = buildDesignIndexUpdate(stagingRoot, indexPath, ops);
  }
  installOutput(stagingRoot, outRoot, ops, () => {
    if (!indexPlan?.changed) return;
    try {
      write(indexPath, indexPlan.next);
    } catch (err) {
      try { write(indexPath, indexPlan.previous); } catch { /* keep original error */ }
      throw err;
    }
  });
}

export function installOutput(stagingRoot, outRoot, ops = {}, onInstalled = null) {
  const rename = ops.renameSync ?? renameSync;
  const copy = ops.cpSync ?? cpSync;
  const remove = ops.rmSync ?? rmSync;
  const exists = ops.existsSync ?? existsSync;
  const backupRoot = ops.backupRoot
    ?? join(dirname(outRoot), `.${basename(outRoot)}.backup-${process.pid}-${Date.now()}`);
  const hadExisting = exists(outRoot);
  if (hadExisting && !lstatSync(outRoot).isDirectory()) {
    throw new Error(`refusing unsafe output root: ${outRoot} (not a directory)`);
  }
  if (hadExisting) rename(outRoot, backupRoot);
  try {
    try {
      rename(stagingRoot, outRoot);
    } catch (err) {
      if (!err || err.code !== 'EXDEV') throw err;
      copy(stagingRoot, outRoot, { recursive: true });
    }
  } catch (err) {
    try { remove(outRoot, { recursive: true, force: true }); } catch { /* best effort */ }
    if (hadExisting) {
      try { rename(backupRoot, outRoot); } catch { /* keep original error */ }
    }
    throw err;
  }
  try {
    if (onInstalled) onInstalled();
  } catch (err) {
    try { remove(outRoot, { recursive: true, force: true }); } catch { /* best effort */ }
    if (hadExisting) {
      try { rename(backupRoot, outRoot); } catch { /* keep original error */ }
    }
    throw err;
  }
  if (hadExisting) {
    try { remove(backupRoot, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

function collectOctoIds(value, ids = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) collectOctoIds(item, ids);
  } else if (value && typeof value === 'object') {
    if (typeof value.octoId === 'string') ids.add(value.octoId);
    for (const child of Object.values(value)) collectOctoIds(child, ids);
  }
  return ids;
}

function walkDesignNodes(dsl, visitor) {
  const roots = Array.isArray(dsl?.content) ? dsl.content : [dsl?.content];
  const visit = (node, parent) => {
    if (!node || typeof node !== 'object') return;
    visitor(node, parent);
    for (const child of node.children ?? []) visit(child, node);
  };
  for (const root of roots) visit(root, null);
}

function formatPx(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > 100000) return null;
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function tailwindPx(prefix, value) {
  const px = formatPx(value);
  return px === null ? null : `${prefix}-[${px}px]`;
}

function parseSolidColor(value) {
  if (!value || typeof value !== 'object' || value.type !== 'color') return null;
  const { red, green, blue } = value;
  const alpha = value.alpha ?? 1;
  if (![red, green, blue].every((v) => Number.isFinite(v) && v >= 0 && v <= 255)) return null;
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) return null;
  return { r: Math.round(red), g: Math.round(green), b: Math.round(blue), a: alpha };
}

function colorToHex(color) {
  const hex = (v) => Math.round(v).toString(16).padStart(2, '0');
  return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`;
}

function colorToCss(color) {
  if (color.a === 1) return colorToHex(color);
  return `rgba(${color.r},${color.g},${color.b},${Math.round(color.a * 10000) / 10000})`;
}

function compositeColor(fg, bg) {
  return {
    r: Math.round(fg.r * fg.a + bg.r * (1 - fg.a)),
    g: Math.round(fg.g * fg.a + bg.g * (1 - fg.a)),
    b: Math.round(fg.b * fg.a + bg.b * (1 - fg.a)),
    a: 1,
  };
}

function safeTailwindColorClass(prefix, color) {
  const css = colorToCss(color);
  if (!/^(?:#[0-9a-f]{6}|rgba?\([0-9.,]+\))$/i.test(css)) return null;
  return `${prefix}-[${css}]`;
}

function collectOctoTexts(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectOctoTexts(item, out);
  } else if (value && typeof value === 'object') {
    if (typeof value.content === 'string' && Array.isArray(value.meta?.bbox)) {
      out.push({ text: value.content.trim(), bbox: value.meta.bbox });
    }
    for (const child of Object.values(value)) collectOctoTexts(child, out);
  }
  return out;
}

function isNearbyOctoText(content, box, octoTextsByContent) {
  const candidates = octoTextsByContent.get(content);
  if (!candidates?.length) return false;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return candidates.some(([x1, y1, x2, y2]) => (
    Math.max(Math.abs(cx - (x1 + x2) / 2), Math.abs(cy - (y1 + y2) / 2)) <= 32
  ));
}

function findBalancedElementClose(html, openEnd, tagName) {
  const re = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'gi');
  re.lastIndex = openEnd;
  let depth = 1;
  let match;
  while ((match = re.exec(html))) {
    if (match[0][1] === '/') depth--;
    else if (!/\/>$/.test(match[0])) depth++;
    if (depth === 0) return match.index;
  }
  return -1;
}

function findPositionedCanvasRoot(html, canvasBox) {
  const widthToken = tailwindPx('w', canvasBox?.width);
  const heightToken = tailwindPx('h', canvasBox?.height);
  if (!widthToken || !heightToken) return null;
  const re = /<div\b[^>]*>/gi;
  let match;
  let best = null;
  while ((match = re.exec(html))) {
    const tag = match[0];
    if (!/\bclass\s*=\s*"[^"]*"/i.test(tag)) continue;
    const classAttr = /\bclass\s*=\s*"([^"]*)"/i.exec(tag);
    const tokens = classAttr[1].trim().split(/\s+/);
    if (!tokens.includes(widthToken) || !tokens.includes(heightToken)) continue;
    if (!tokens.includes('relative') || !tokens.includes('overflow-hidden')) continue;
    const closeStart = findBalancedElementClose(html, re.lastIndex, 'div');
    if (closeStart < 0) continue;
    if (!best || match.index > best.openStart) best = { openStart: match.index, closeStart };
  }
  return best;
}

function findUniqueClassElement(html, requiredTokens) {
  const re = /<[a-zA-Z][\w:-]*\b[^>]*>/g;
  const matches = [];
  let match;
  while ((match = re.exec(html))) {
    const tag = match[0];
    const classAttr = /\bclass\s*=\s*"([^"]*)"/i.exec(tag);
    if (!classAttr) continue;
    const tokens = classAttr[1].trim().split(/\s+/);
    const ok = requiredTokens.every((required) => {
      const lower = required.toLowerCase();
      return tokens.some((token) => (
        required.startsWith('bg-') ? token.toLowerCase() === lower : token === required
      ));
    });
    if (ok) matches.push({ tagStart: match.index, tagEnd: match.index + tag.length, classAttr: classAttr[0], classValue: classAttr[1] });
  }
  return matches.length === 1 ? matches[0] : null;
}

function replaceClassTokenInElement(html, element, oldToken, newToken) {
  const nextClass = element.classValue.replace(/(^|\s)([^\s]+)(?=\s|$)/g, (part) => (
    part.trim().toLowerCase() === oldToken.toLowerCase() && part.trim() === oldToken
      ? part.replace(oldToken, newToken)
      : part
  ));
  if (nextClass === element.classValue) return html;
  const nextTag = element.classAttr.replace(element.classValue, nextClass);
  const oldTag = html.slice(element.tagStart, element.tagEnd);
  if (!oldTag.includes(element.classAttr)) return html;
  return html.slice(0, element.tagStart) + oldTag.replace(element.classAttr, nextTag) + html.slice(element.tagEnd);
}

function missingTextOverlaySpans(dsl, octoIds, octoTextsByContent, canvasBox) {
  const spans = [];
  const stats = { emitted: 0, skippedDuplicate: 0, skippedInvalid: 0 };
  walkDesignNodes(dsl, (node) => {
    if (node.type !== 'TEXT' || octoIds.has(node.key)) return;
    const content = typeof node.content === 'string' ? node.content : '';
    if (!content.trim()) {
      stats.skippedInvalid++;
      return;
    }
    const box = node.box;
    if (!box || !(box.width > 0) || !(box.height > 0)
      || !Number.isFinite(box.x) || !Number.isFinite(box.y)) {
      stats.skippedInvalid++;
      return;
    }
    if (isNearbyOctoText(content.trim(), box, octoTextsByContent)) {
      stats.skippedDuplicate++;
      return;
    }
    const style = node.style ?? {};
    const color = parseSolidColor(style.font_color);
    const classes = [
      'absolute',
      tailwindPx('left', box.x - (canvasBox?.x ?? 0)),
      tailwindPx('top', box.y - (canvasBox?.y ?? 0)),
      tailwindPx('w', box.width),
      tailwindPx('h', box.height),
      'z-[999]',
      'flex',
      style.text_align_vertical === 'top' ? 'items-start' : (style.text_align_vertical === 'bottom' ? 'items-end' : 'items-center'),
      style.text_align_horizontal === 'center' ? 'justify-center' : (style.text_align_horizontal === 'right' ? 'justify-end' : 'justify-start'),
      color ? safeTailwindColorClass('text', color) : null,
      tailwindPx('text', style.font_size),
      Number.isFinite(Number(style.font_weight)) ? `font-[${Math.round(Number(style.font_weight))}]` : null,
      tailwindPx('leading', style.line_height),
      'whitespace-pre',
      'pointer-events-none',
    ].filter(Boolean);
    spans.push(`<span class="${classes.join(' ')}">${escapeHtmlText(content)}</span>`);
    stats.emitted++;
  });
  return { spans, stats };
}

function applySuppositionalTints(html, dsl, octoIds) {
  let out = html;
  const stats = { applied: 0, skipped: 0, reasons: {}, targets: [] };
  const skip = (reason) => {
    stats.skipped++;
    stats.reasons[reason] = (stats.reasons[reason] ?? 0) + 1;
  };
  walkDesignNodes(dsl, (node, parent) => {
    if (node.type !== 'SUPPOSITIONAL' || octoIds.has(node.key)) return;
    const style = node.style ?? {};
    const fg = parseSolidColor(style.background_color);
    if (style.background_image || !fg || !(fg.a > 0 && fg.a < 1)) {
      skip(style.background_image ? 'background_image' : 'not_translucent_solid');
      return;
    }
    if (!parent || parent.type !== 'FRAME') {
      skip('missing_parent_frame');
      return;
    }
    const parentStyle = parent.style ?? {};
    const bg = parseSolidColor(parentStyle.background_color);
    if (parentStyle.background_image || !bg || bg.a !== 1) {
      skip('parent_not_opaque_solid');
      return;
    }
    const box = node.box;
    const parentBox = parent.box;
    if (!box || !parentBox
      || Math.abs(box.width - parentBox.width) > 0.01
      || Math.abs(box.height - parentBox.height) > 0.01) {
      skip('parent_size_mismatch');
      return;
    }
    const widthToken = tailwindPx('w', parentBox.width);
    const heightToken = tailwindPx('h', parentBox.height);
    const parentHex = colorToHex(bg);
    const bgToken = `bg-[${parentHex}]`;
    if (!widthToken || !heightToken) {
      skip('invalid_size');
      return;
    }
    const element = findUniqueClassElement(out, [widthToken, heightToken, bgToken]);
    if (!element) {
      skip('html_match_not_unique');
      return;
    }
    const blendedHex = colorToHex(compositeColor(fg, bg));
    const next = replaceClassTokenInElement(out, element, bgToken, `bg-[${blendedHex}]`);
    if (next === out) {
      skip('html_match_not_unique');
      return;
    }
    out = next;
    stats.applied++;
    stats.targets.push(`${node.key}:${parent.key}:${parentHex}->${blendedHex}`);
  });
  return { html: out, stats };
}

export function mergeDesignOverlays(html, { dsl, octoJson }) {
  const baseStats = {
    textEmitted: 0,
    textSkippedDuplicate: 0,
    textSkippedInvalid: 0,
    tintApplied: 0,
    tintSkipped: 0,
    tintReasons: {},
    tintTargets: [],
  };
  if (!dsl) return { html: String(html), stats: baseStats };
  const octoIds = collectOctoIds(octoJson);
  let out = String(html);
  const tinted = applySuppositionalTints(out, dsl, octoIds);
  out = tinted.html;
  baseStats.tintApplied = tinted.stats.applied;
  baseStats.tintSkipped = tinted.stats.skipped;
  baseStats.tintReasons = tinted.stats.reasons;
  baseStats.tintTargets = tinted.stats.targets;
  const roots = Array.isArray(dsl.content) ? dsl.content : [dsl.content];
  const canvasBox = roots[0]?.box;
  if (!canvasBox) {
    baseStats.textSkippedInvalid += 1;
    return { html: out, stats: baseStats };
  }
  const octoTextsByContent = new Map();
  for (const { text, bbox } of collectOctoTexts(octoJson)) {
    if (!Array.isArray(bbox) || bbox.length < 4) continue;
    const list = octoTextsByContent.get(text) ?? [];
    list.push(bbox);
    octoTextsByContent.set(text, list);
  }
  const { spans, stats } = missingTextOverlaySpans(dsl, octoIds, octoTextsByContent, canvasBox);
  baseStats.textEmitted = stats.emitted;
  baseStats.textSkippedDuplicate = stats.skippedDuplicate;
  baseStats.textSkippedInvalid += stats.skippedInvalid;
  if (!spans.length) return { html: out, stats: baseStats };
  const root = findPositionedCanvasRoot(out, canvasBox);
  if (!root) {
    baseStats.textEmitted = 0;
    baseStats.textSkippedInvalid += spans.length;
    return { html: out, stats: baseStats };
  }
  out = out.slice(0, root.closeStart) + spans.join('') + out.slice(root.closeStart);
  return { html: out, stats: baseStats };
}

async function main() {
  const zipPath = resolve(process.argv[2] || DEFAULT_ZIP);
  const requestedRoots = {
    outRoot: process.argv[3] || join(ROOT, 'docs/ui/source/1230'),
    tempRoot: process.argv[4] || join(tmpdir(), 'opencode', 'design-import-1230-work'),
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
    if (!screens.length) throw new Error('archive has no screen directories');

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
      remoteDropped: 0, remoteRewritten: 0, remainingExternalUrls: 0, tracedPngHashes: new Set(),
    };
    const overlayTotals = {
      textEmitted: 0, textSkippedDuplicate: 0, textSkippedInvalid: 0,
      tintApplied: 0, tintSkipped: 0, tintReasons: {}, tintTargets: [],
    };
    const registerSharedAsset = (data, ext) => {
      let output = data;
      if (ext === 'svg') {
        const rawSvg = data.toString('utf8');
        let svgText;
        try {
          svgText = neutralizeSvgExternalUrls(rawSvg);
        } catch (err) {
          if (err instanceof Error && /malformed style closing tag/i.test(err.message)) {
            const raster = findEmbeddedRasterSvg(rawSvg);
            throw new Error(`malformed style closing tag in shared SVG asset${raster === 'data:image' ? ' (embedded raster)' : ''}`);
          }
          throw err;
        }
        const nested = sharedSvgLocalRefs(svgText);
        if (nested.length) {
          throw new Error(`shared SVG asset has nested local reference(s): ${nested.slice(0, 3).join(', ')}`);
        }
        output = Buffer.from(svgText, 'utf8');
      }
      const name = sharedAssetName(output, ext);
      if (ext !== 'svg') {
        throw new Error(`cannot vectorize raster asset: only SVG assets are allowed (${name})`);
      }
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
      const registerSvg = (data) => registerSharedAsset(data, 'svg');
      const htmlConverted = await vectorizeInlineRasterDataImages(htmlRaw, registerSvg);
      const jsonConverted = await vectorizeInlineRasterDataImages(jsonRaw, registerSvg);
      const json = JSON.parse(jsonConverted);
      const refs = new Set([...collectHtmlRefs(htmlConverted), ...collectJsonRefs(json)]);

      // Candidate assets per basename: screen assets win over wrong-default assets.
      const screenAssetsDir = join(screenSrc, 'assets');
      const wrongAssetsDir = join(screenSrc, 'wrong-default-html-export/assets');
      const index = new Map();
      const localAssetExts = new Set(['.png', '.svg', '.jpg', '.jpeg', '.gif', '.webp']);
      for (const dir of [screenAssetsDir, wrongAssetsDir]) {
        if (!existsSync(dir)) continue;
        const priority = dir === screenAssetsDir ? 0 : 1;
        for (const name of sortedFilesRecursive(dir)) {
          const ext = extname(name).toLowerCase();
          if (!localAssetExts.has(ext)) continue;
          const base = name.slice(0, -ext.length);
          if (!index.has(base)) index.set(base, {});
          const slot = index.get(base);
          if (!slot[ext]) slot[ext] = { path: join(dir, ...name.split('/')), priority };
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

      const requestedBases = new Set();
      const addRequestedBase = (name) => {
        const ext = extname(name).toLowerCase();
        const base = ext ? name.slice(0, -ext.length) : name;
        if (index.has(base)) requestedBases.add(base);
      };
      for (const ref of refs) addRequestedBase(ref.slice('assets/'.length));
      for (const { url } of findExternalUrls(htmlConverted, { cssComments: true, lineComments: true })) {
        addRequestedBase(urlBasename(url));
      }
      for (const { url } of findJsonExternalUrls(json)) addRequestedBase(urlBasename(url));
      const preparedSvgByBase = new Map();
      for (const base of requestedBases) {
        const slots = index.get(base);
        if (!slots || slots['.svg']) continue;
        const rasterExt = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif'].find((ext) => slots[ext]);
        if (!rasterExt) continue;
        const raster = readCandidate(slots[rasterExt]);
        if (!raster) continue;
        const alias = aliasArchiveSvg({ archiveDir, pngData: raster.data });
        const prepared = alias?.svg ? { ...alias, traced: false } : await prepareArchiveNodeSvg({
          screenSrc,
          nodeId: base,
          pngData: raster.data,
          layoutWidth: raster.width,
          layoutHeight: raster.height,
        });
        if (prepared.svg) {
          preparedSvgByBase.set(base, prepared);
        } else {
          const label = rasterExt === '.png' ? 'PNG asset' : 'raster asset';
          throw new Error(`cannot vectorize ${label} ${screen}/${raster.filename}: ${prepared.reason ?? 'unknown failure'}`);
        }
      }
      const chooseRefAsset = (base, slots, reqExt) => {
        const png = readCandidate(slots['.png']);
        const rasterEntry = [reqExt, '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif']
          .filter((ext) => ext && RASTER_ASSET_EXTS.has(ext))
          .map((ext) => slots[ext])
          .find(Boolean);
        const raster = readCandidate(rasterEntry);
        const existingSvg = readCandidate(slots['.svg']);
        const prepared = existingSvg ? null : preparedSvgByBase.get(base);
        const svg = existingSvg ?? (prepared?.svg ? {
          data: Buffer.from(prepared.svg, 'utf8'),
          filename: `${base}.svg`,
          priority: 2,
          width: png?.width ?? raster?.width ?? null,
          height: png?.height ?? raster?.height ?? null,
        } : null);
        const chosen = chooseAsset({ requestedExt: reqExt, png, svg });
        if ((!chosen || chosen.kind !== 'svg') && raster) {
          const label = (reqExt === '.png' || slots['.png']) ? 'PNG asset' : 'raster asset';
          throw new Error(`cannot vectorize ${label} ${screen}/${raster.filename}: raster conversion failed`);
        }
        if (chosen?.kind === 'svg' && prepared?.traced && prepared.pngHash) {
          stats.tracedPngHashes.add(prepared.pngHash);
        }
        return chosen;
      };

      const refMap = new Map();
      const referencedBases = new Set();
      for (const ref of [...refs].sort()) {
        const filename = ref.slice('assets/'.length);
        const reqExt = extname(filename).toLowerCase();
        const base = reqExt ? filename.slice(0, -reqExt.length) : filename;
        referencedBases.add(base);
        const slots = index.get(base) || {};
        let chosen;
        if (reqExt && reqExt !== '.png' && reqExt !== '.svg' && !RASTER_ASSET_EXTS.has(reqExt)) {
          const slotExt = reqExt === '.jpeg' ? '.jpg' : reqExt;
          const entry = slots[reqExt] || slots[slotExt] || (reqExt === '.jpg' ? slots['.jpeg'] : null);
          const candidate = readCandidate(entry);
          if (candidate) {
            const data = Buffer.isBuffer(candidate.data) ? candidate.data : Buffer.from(candidate.data);
            let kind = detectAssetExtension(data) || reqExt.slice(1);
            if (kind === 'jpeg') kind = 'jpg';
            chosen = { kind, candidate: { ...candidate, data }, pngDropped: false, pngKept: false };
          }
        } else {
          chosen = chooseRefAsset(base, slots, reqExt);
        }
        if (!chosen) throw new Error(`missing referenced asset ${screen}/${ref}`);
        const name = registerSharedAsset(chosen.candidate.data, chosen.kind);
        refMap.set(ref, `../_shared/assets/${name}`);

        stats.svg += chosen.kind === 'svg' ? 1 : 0;
        if (reqExt === '.png') {
          if (chosen.pngDropped) stats.pngDropped++;
          if (chosen.pngKept) stats.pngKept++;
        }
      }

      const resolveRemote = (name) => {
        if (!name || name !== basename(name) || name === '.' || name === '..') return null;
        const requestedExt = extname(name).slice(1).toLowerCase();
        const allowedExts = new Set(['png', 'svg', 'jpg', 'jpeg', 'gif', 'webp', 'avif']);
        if (requestedExt && !allowedExts.has(requestedExt)) return null;
        if (requestedExt === 'svg' || RASTER_ASSET_EXTS.has(`.${requestedExt}`)) {
          const reqExt = `.${requestedExt}`;
          const base = name.slice(0, -reqExt.length);
          const slots = index.get(base) || {};
          const chosen = chooseRefAsset(base, slots, reqExt);
          if (chosen) {
            referencedBases.add(base);
            const sharedName = registerSharedAsset(chosen.candidate.data, chosen.kind);
            stats.svg += chosen.kind === 'svg' ? 1 : 0;
            if (reqExt === '.png') {
              if (chosen.pngDropped) stats.pngDropped++;
              if (chosen.pngKept) stats.pngKept++;
            }
            return `../_shared/assets/${sharedName}`;
          }
          return null;
        }
        for (const dir of [screenAssetsDir, wrongAssetsDir]) {
          const candidate = join(dir, name);
          if (!existsSync(candidate) || !statSync(candidate).isFile()) continue;
          const data = readFileSync(candidate);
          const ext = detectAssetExtension(data);
          if (!ext || !allowedExts.has(ext)) continue;
          if (requestedExt && requestedExt !== ext && !(requestedExt === 'jpeg' && ext === 'jpg')) continue;
          if (ext !== 'svg') {
            throw new Error(`cannot vectorize raster asset ${screen}/${name}: only SVG assets are allowed`);
          }
          const sharedName = registerSharedAsset(data, ext);
          return `../_shared/assets/${sharedName}`;
        }
        return null;
      };
      const htmlRemoteChanges = [];
      let html = htmlConverted;
      for (const [ref, target] of [...refMap.entries()].sort((a, b) => compareCodePoints(a[0], b[0]))) {
        html = rewriteAssetRefs(html, ref.slice('assets/'.length), target);
      }
      const dslPath = join(screenSrc, 'dsl.json');
      const dsl = existsSync(dslPath) ? JSON.parse(readFileSync(dslPath, 'utf8')) : null;
      const mergedOverlays = mergeDesignOverlays(html, { dsl, octoJson: json });
      html = mergedOverlays.html;
      overlayTotals.textEmitted += mergedOverlays.stats.textEmitted;
      overlayTotals.textSkippedDuplicate += mergedOverlays.stats.textSkippedDuplicate;
      overlayTotals.textSkippedInvalid += mergedOverlays.stats.textSkippedInvalid;
      overlayTotals.tintApplied += mergedOverlays.stats.tintApplied;
      overlayTotals.tintSkipped += mergedOverlays.stats.tintSkipped;
      for (const [reason, count] of Object.entries(mergedOverlays.stats.tintReasons)) {
        overlayTotals.tintReasons[reason] = (overlayTotals.tintReasons[reason] ?? 0) + count;
      }
      overlayTotals.tintTargets.push(...mergedOverlays.stats.tintTargets);
      html = applyHtmlFixes(html, {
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
      html = minifyHtmlBetweenTags(html);
      const rewrittenJson = rewriteJsonSrc(json, refMap);
      const remoteCleanup = cleanJsonExternalUrls(rewrittenJson, resolveRemote);
      for (const change of remoteCleanup.changes) {
        if (change.action === 'rewritten') {
          console.log(`Remote URL rewritten: ${screen}:${change.path} ${change.url} -> ${change.target}`);
        } else {
          console.log(`Remote URL dropped: ${screen}:${change.path} ${change.url}`);
        }
      }
      stats.remoteDropped += remoteCleanup.changes.filter((c) => c.action === 'dropped').length;
      stats.remoteRewritten += remoteCleanup.changes.filter((c) => c.action === 'rewritten').length;
      const cleanedJson = remoteCleanup.value;
      const jsonOut = JSON.stringify(cleanedJson);
      stats.remainingExternalUrls += findExternalUrls(html, { cssComments: true, lineComments: true }).length;
      stats.remainingExternalUrls += new Set(findJsonExternalUrls(cleanedJson).map(({ url }) => url)).size;
      for (const m of jsonOut.matchAll(/_shared\/assets\/([0-9a-f]{12}\.[a-z0-9]+)/gi)) {
        usedAssets.add(m[1]);
      }
      for (const m of html.matchAll(/_shared\/assets\/([0-9a-f]{12}\.[a-z0-9]+)/gi)) {
        usedAssets.add(m[1]);
      }

      // Drop unreferenced assets from both the screen assets and wrong-default assets.
      for (const dir of [screenAssetsDir, wrongAssetsDir]) {
        for (const name of sortedFilesRecursive(dir)) {
          const ext = extname(name).toLowerCase();
          if (!localAssetExts.has(ext)) continue;
          if (!referencedBases.has(name.slice(0, -ext.length))) stats.unreferenced++;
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
        const cssComments = /\.(?:svg|html?|css|xml)$/i.test(name);
        const found = findExternalUrls(data.toString('utf8'), {
          cssComments,
          lineComments: !/\.json$/i.test(name),
        });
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
    await vectorizeSharedAssets(stagingRoot);

    const missing = [...missingFonts].sort();
    if (stats.remainingExternalUrls > 0) {
      throw new Error(`${stats.remainingExternalUrls} external URLs remain in generated HTML/JSON output`);
    }
    const rechecked = assertSafeRoots(requestedRoots);
    if (rechecked.outRoot !== outRoot || rechecked.tempRoot !== tempRoot) {
      throw new Error('output or temp root changed during import');
    }
    mkdirSync(dirname(outRoot), { recursive: true });
    const afterMkdir = assertSafeRoots(requestedRoots);
    if (afterMkdir.outRoot !== outRoot || afterMkdir.tempRoot !== tempRoot) {
      throw new Error('output root containment changed before rename');
    }
    const indexPath = resolve(outRoot) === join(ROOT, 'docs/ui/source/1230')
      ? join(ROOT, 'docs/ui/DESIGN_INDEX.md') : null;
    commitOutput(stagingRoot, outRoot, { indexPath });
    console.log(
      `Summary: screens=${stats.screens}, png dropped in favor of svg=${stats.pngDropped}, `
      + `png kept=${stats.pngKept}, svg=${stats.svg}, unique shared assets=${writtenAssets}, `
      + `traced PNG hashes=${stats.tracedPngHashes.size}, `
      + `unreferenced assets dropped=${stats.unreferenced}, `
      + `dropped remote images=${stats.remoteDropped}, rewritten remote images=${stats.remoteRewritten}, `
      + `remaining external URLs=${stats.remainingExternalUrls}, `
      + `missing fonts=${missing.length ? missing.join(',') : 'none'}`,
    );
    console.log(
      `Overlay summary: text emitted=${overlayTotals.textEmitted}, `
      + `duplicate text skipped=${overlayTotals.textSkippedDuplicate}, invalid text skipped=${overlayTotals.textSkippedInvalid}, `
      + `tints applied=${overlayTotals.tintApplied}, tints skipped=${overlayTotals.tintSkipped}, `
      + `tint skip reasons=${JSON.stringify(overlayTotals.tintReasons)}`,
    );
    for (const target of overlayTotals.tintTargets) console.log(`Tint applied: ${target}`);
    if (missing.length) {
      for (const name of missing) console.log(`Gap: missing font ${name}; removed its @font-face block`);
    }
  } finally {
    assertSafeRoots(requestedRoots);
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
