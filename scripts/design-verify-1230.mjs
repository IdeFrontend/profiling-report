#!/usr/bin/env node
/* global document, getComputedStyle */
// Verifier for the 1230 design batch: static structure checks plus offline browser smoke.
// Usage: node scripts/design-verify-1230.mjs [batchRoot]
import { createHash } from 'node:crypto';
import {
  existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync,
} from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  decodeForScan, decodeHtmlEntities, designIndexCounts, extractCssUrls, findActiveUrlInText, findEmbeddedRasterSvg, findExternalUrls as scanExternalUrls,
  findJsonStringExternalUrls, findHtmlCommentEnd, findXmlDeclarationEnd, findXmlTagEnd, getCssValueRanges, hasSvgScriptElement, htmlLocalName,
  isActiveUrlValue, isDisallowedUrlValue, isJsonTextKey, isScreenDirName,
  normalizeCssForScan, normalizeUrlForScan, parseSrcset,
} from './design-import-1230.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
const RAW_TAGS = new Set(['script', 'style']);
const RCDATA_TAGS = new Set(['title', 'textarea']);
const ACTIVE_TAGS = new Set([
  'iframe', 'object', 'embed', 'applet', 'frame', 'frameset', 'base', 'portal',
]);
const TEXT_ASSET_EXT = new Set(['.svg', '.html', '.htm', '.css', '.txt', '.xml', '.json', '.js', '.mjs']);
const PINNED_TAILWIND_SHA256 = '176e894661aa9cdc9a5cba6c720044cbbf7b8bd80d1c9a142a7c24b1b6c50d15';
const URL_ATTRS = new Set([
  'src', 'href', 'poster', 'data', 'xlink:href', 'background', 'action', 'formaction', 'ping',
]);

const RASTER_REF_RE = /\.(?:png|jpe?g|gif|webp|avif)$/i;
const RASTER_DATA_RE = /^data:image\/(?:png|jpe?g|gif|webp|avif)(?:;[^,]*)?,/i;

function isRasterReference(value) {
  const normalized = normalizeUrlForScan(value);
  if (RASTER_DATA_RE.test(normalized)) return true;
  const rawPath = normalized.split(/[?#]/, 1)[0];
  let decoded = rawPath;
  for (let i = 0; i < 3; i++) {
    const next = decoded.replace(/%([0-9a-f]{2})/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (next === decoded) break;
    decoded = next;
  }
  return RASTER_REF_RE.test(decoded);
}

function hasDisallowedRelativePath(value) {
  const rawPath = String(value).split(/[?#]/, 1)[0];
  let decoded = rawPath;
  for (let i = 0; i < 3; i++) {
    const next = decoded.replace(/%([0-9a-f]{2})/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (next === decoded) break;
    decoded = next;
  }
  if (decoded.startsWith('/') || decoded.startsWith('\\') || decoded.includes('\\')) return true;
  const parts = decoded.split('/').filter((part) => part !== '.' && part !== '');
  if (parts.filter((part) => part === '..').length > 1) return true;
  return parts[0] === '..' && parts[1] !== '_shared';
}

export function unescapeHtml(text) {
  return decodeHtmlEntities(text);
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function trimC0Space(value) {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) start++;
  while (end > start && value.charCodeAt(end - 1) <= 0x20) end--;
  return value.slice(start, end);
}

const MATHML_TEXT_INTEGRATION_POINTS = new Set(['mi', 'mo', 'mn', 'ms', 'mtext']);

function parentNamespace(stack, childTag = '') {
  const top = stack[stack.length - 1];
  if (!top) return 'html';
  if (!top.htmlChildren) return top.ns;
  if (top.ns === 'math'
    && MATHML_TEXT_INTEGRATION_POINTS.has(htmlLocalName(top.tag))
    && (childTag === 'mglyph' || childTag === 'malignmark')) {
    return 'math';
  }
  return 'html';
}

function namespaceForTag(parentNs, localTag) {
  if (parentNs !== 'html') return parentNs;
  if (localTag === 'svg') return 'svg';
  if (localTag === 'math') return 'math';
  return parentNs;
}

function isForeignNamespace(stack) {
  const top = stack[stack.length - 1];
  return Boolean(top) && top.ns !== 'html';
}

const HTML_BREAKOUT_TAGS = new Set([
  'b', 'big', 'blockquote', 'body', 'br', 'center', 'code', 'dd', 'div', 'dl', 'dt', 'em',
  'embed', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'hr', 'i', 'img', 'li', 'listing',
  'menu', 'meta', 'nobr', 'ol', 'p', 'pre', 'ruby', 's', 'small', 'span', 'strong', 'strike',
  'sub', 'sup', 'table', 'tt', 'u', 'ul', 'var',
]);
const HTML_FONT_BREAKOUT_ATTRS = new Set(['color', 'face', 'size']);

function isHtmlIntegrationPoint(ns, localTag, attrs) {
  if (ns === 'svg') {
    return localTag === 'foreignobject' || localTag === 'desc' || localTag === 'title';
  }
  if (ns !== 'math') return false;
  if (localTag === 'annotation-xml') {
    const attr = attrs.find((item) => item.name === 'encoding');
    const encoding = attr && attr.value != null ? unescapeHtml(attr.value) : '';
    return /^(?:text\/html|application\/xhtml\+xml)$/i.test(encoding);
  }
  return localTag === 'mi' || localTag === 'mo' || localTag === 'mn'
    || localTag === 'ms' || localTag === 'mtext';
}

function popForeignForHtmlBreakout(stack, localTag, attrs = []) {
  if (localTag === 'font') {
    if (!attrs.some(({ name }) => HTML_FONT_BREAKOUT_ATTRS.has(name))) return;
  } else if (!HTML_BREAKOUT_TAGS.has(localTag)) {
    return;
  }
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.ns === 'html' || top.htmlChildren) break;
    stack.pop();
  }
}

function pushContext(stack, tag, localTag, attrs, selfClosing) {
  if (selfClosing || VOID_TAGS.has(localTag)) return;
  const parentNs = parentNamespace(stack, localTag);
  const ns = namespaceForTag(parentNs, localTag);
  stack.push({
    tag,
    ns,
    htmlChildren: isHtmlIntegrationPoint(ns, localTag, attrs),
  });
}

function popContext(stack, localTag) {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (htmlLocalName(stack[i].tag) === localTag) {
      stack.length = i;
      return;
    }
  }
}

// Balanced-tag check for the stock export HTML. Returns an error string or null.
function findDeclarationEnd(html, start) {
  if (/^<!doctype\b/i.test(html.slice(start, start + 10))) {
    return html.indexOf('>', start + 2);
  }
  if (html.startsWith('<![CDATA[', start)) return html.indexOf('>', start + 9);
  return findXmlDeclarationEnd(html, start);
}

function isSpecialHtmlDeclaration(html, start) {
  return /^<!doctype\b/i.test(html.slice(start, start + 10))
    || /^<!entity\b/i.test(html.slice(start, start + 9));
}

function findHtmlBogusCommentEnd(html, start) {
  return html.indexOf('>', start + 2);
}

function unsafeXmlDeclarationKind(declaration) {
  const trimmed = declaration.trim();
  if (/^<!DOCTYPE\b/i.test(trimmed)) {
    if (trimmed.includes('[')) return 'DOCTYPE internal subset';
    if (/\b(?:SYSTEM|PUBLIC)\b/i.test(trimmed) || /\b[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
      return 'DOCTYPE external identifier';
    }
  }
  return /<!ENTITY\b/i.test(declaration) ? 'ENTITY' : null;
}

export function checkHtmlWellFormed(html) {
  const stack = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(html, lt);
      if (end < 0) return `unterminated HTML comment at line ${lineOf(html, lt)}`;
      i = end;
      continue;
    }
    if (html.startsWith('<![CDATA[', lt) && isForeignNamespace(stack)) {
      const end = html.indexOf(']]>', lt + 9);
      if (end < 0) return `unterminated CDATA at line ${lineOf(html, lt)}`;
      i = end + 3;
      continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const isBogus = html[lt + 1] === '?' || !isSpecialHtmlDeclaration(html, lt);
      if (isBogus) {
        const end = findHtmlBogusCommentEnd(html, lt);
        if (end < 0) return `unterminated declaration at line ${lineOf(html, lt)}`;
        i = end + 1;
        continue;
      }
      const end = html[lt + 1] === '!' ? findDeclarationEnd(html, lt) : findXmlTagEnd(html, lt);
      if (end < 0) return `unterminated declaration at line ${lineOf(html, lt)}`;
      if (html[lt + 1] === '!') {
        const kind = unsafeXmlDeclarationKind(html.slice(lt, end + 1));
        if (kind) return `disallowed ${kind} declaration at line ${lineOf(html, lt)}`;
      }
      i = end + 1;
      continue;
    }
    if (html[lt + 1] === '/') {
      const m = /^<\/([A-Za-z][\w:.-]*)\s*>/.exec(html.slice(lt));
      if (!m) return `malformed closing tag at line ${lineOf(html, lt)}`;
      const tag = m[1].toLowerCase();
      const top = stack.pop();
      if (!top) return `unexpected closing </${tag}> at line ${lineOf(html, lt)}`;
      if (top.tag !== tag) {
        return `mismatched </${tag}> at line ${lineOf(html, lt)} (expected </${top.tag}> from line ${top.line})`;
      }
      i = lt + m[0].length;
      continue;
    }
    if (!/[A-Za-z]/.test(html[lt + 1] ?? '')) {
      return `stray "<" at line ${lineOf(html, lt)}`;
    }
    const nameMatch = /^<([A-Za-z][\w:.-]*)/.exec(html.slice(lt));
    if (!nameMatch) return `malformed opening tag at line ${lineOf(html, lt)}`;
    const tag = nameMatch[1].toLowerCase();
    const localTag = htmlLocalName(tag);
    const { attrs, end, selfClosing } = parseAttributes(html, lt + nameMatch[0].length);
    if (end >= html.length || html[end] !== '>') {
      return `unterminated <${tag}> at line ${lineOf(html, lt)}`;
    }
    popForeignForHtmlBreakout(stack, localTag, attrs);
    const parentNs = parentNamespace(stack, localTag);
    i = end + 1;
    if (parentNs === 'html' && RCDATA_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = html.slice(i);
      const close = closeRe.exec(rest);
      if (!close) return `unclosed <${tag}> at line ${lineOf(html, lt)}`;
      i += close.index + close[0].length;
      continue;
    }
    if (RAW_TAGS.has(tag)) {
      if (tag === 'style' && selfClosing && parentNs !== 'html') continue;
      const closeRe = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = html.slice(i);
      const close = closeRe.exec(rest);
      if (!close) return `unclosed <${tag}> at line ${lineOf(html, lt)}`;
      if (tag === 'style') {
        const err = styleMarkupErrors(
          rest.slice(0, close.index),
          lineOf(html, lt),
          parentNs === 'svg' ? 'svg' : parentNs === 'math' ? 'math' : 'html',
        )[0];
        if (err) return err;
      }
      i += close.index + close[0].length;
      continue;
    }
    if (!selfClosing && !VOID_TAGS.has(localTag)) {
      const ns = namespaceForTag(parentNs, localTag);
      stack.push({
        tag,
        line: lineOf(html, lt),
        ns,
        htmlChildren: isHtmlIntegrationPoint(ns, localTag, attrs),
      });
    }
  }
  if (stack.length) {
    const top = stack[stack.length - 1];
    return `unclosed <${top.tag}> opened at line ${top.line}`;
  }
  return null;
}

function parseAttributes(html, start) {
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
    const nameStart = i;
    while (i < html.length && !/[\s=/>]/.test(html[i])) i++;
    const name = html.slice(nameStart, i).toLowerCase();
    while (i < html.length && /\s/.test(html[i])) i++;
    let value = null;
    if (html[i] === '=') {
      i++;
      while (i < html.length && /\s/.test(html[i])) i++;
      if (html[i] === '"' || html[i] === "'") {
        const q = html[i++];
        const valueStart = i;
        while (i < html.length && html[i] !== q) i++;
        value = html.slice(valueStart, i);
        if (html[i] === q) i++;
      } else {
        const valueStart = i;
        while (i < html.length && !/[\s>]/.test(html[i])) i++;
        value = html.slice(valueStart, i);
      }
    }
    if (name) attrs.push({ name, value });
  }
  return { attrs, end: i, selfClosing };
}

function extractCssRefs(css, kind, addRef) {
  for (const value of extractCssUrls(css)) addRef(value, kind);
}

export function extractHtmlRefs(html) {
  const refs = [];
  const stack = [];
  const addRef = (raw, kind) => {
    let value = unescapeHtml(raw).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1).trim();
    }
    refs.push({ ref: value, kind });
  };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(html, lt);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (html.startsWith('<![CDATA[', lt) && isForeignNamespace(stack)) {
      const end = html.indexOf(']]>', lt + 9);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?' || html[lt + 1] === '/') {
      if (html[lt + 1] === '/') {
        const closeName = /^<\/([^\s/>="']+)/.exec(html.slice(lt));
        if (closeName) popContext(stack, htmlLocalName(closeName[1]));
        const end = findXmlTagEnd(html, lt);
        if (end < 0) break;
        i = end + 1;
        continue;
      }
      const isBogus = html[lt + 1] === '?' || !isSpecialHtmlDeclaration(html, lt);
      const end = isBogus
        ? findHtmlBogusCommentEnd(html, lt)
        : html[lt + 1] === '!' ? findDeclarationEnd(html, lt) : findXmlTagEnd(html, lt);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    const nameMatch = /^<([^\s/>="']+)/.exec(html.slice(lt));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    const tag = nameMatch[1].toLowerCase();
    const localTag = htmlLocalName(tag);
    const { attrs, end, selfClosing } = parseAttributes(html, lt + nameMatch[0].length);
    popForeignForHtmlBreakout(stack, localTag, attrs);
    const parentNs = parentNamespace(stack, localTag);
    for (const { name, value } of attrs) {
      if (value == null) continue;
      if (name === 'srcset' || name === 'imagesrcset') {
        for (const token of parseSrcset(unescapeHtml(value))) {
          if (token) refs.push({ ref: token.trim(), kind: `${tag} ${name}` });
        }
      } else if (name === 'ping') {
        for (const token of unescapeHtml(value).split(/[\t\n\f\r ]+/).filter(Boolean)) {
          refs.push({ ref: token.trim(), kind: `${tag} ping` });
        }
      } else if (URL_ATTRS.has(name)) {
        addRef(value, `${tag} ${name}`);
      }
      const decodedCss = unescapeHtml(value);
      for (const range of getCssValueRanges(name, decodedCss)) {
        extractCssRefs(decodedCss.slice(range.start, range.end), `${tag} ${name} url`, addRef);
      }
    }
    let next = end;
    if (next < html.length && html[next] === '>') next++;
    if (parentNs === 'html' && RCDATA_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'i');
      const close = closeRe.exec(html.slice(next));
      if (!close) break;
      i = next + close.index + close[0].length;
    } else if (RAW_TAGS.has(tag)) {
      if (tag === 'style' && selfClosing && parentNs !== 'html') {
        i = next;
        continue;
      }
      const closeRe = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = html.slice(next);
      const close = closeRe.exec(rest);
      if (!close) break;
      if (tag === 'style') {
        extractCssRefs(rest.slice(0, close.index), 'style url', addRef);
      }
      i = next + close.index + close[0].length;
    } else {
      pushContext(stack, tag, localTag, attrs, selfClosing);
      i = next;
    }
  }
  return refs;
}

const JSON_ASSET_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|svg|woff2?|ttf|otf|eot|css|js|mjs|html?|xml)$/i;
const JSON_URL_LIKE_KEY_RE = /(?:src|href|url|uri|poster|background|image|icon|avatar|logo|thumbnail|cover|asset)/i;

function localJsonAssetPath(value, key = '') {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  let ref = decodeForScan(value).trim();
  if (!ref || ref.startsWith('#')) return null;
  if (raw.startsWith('/') || ref.startsWith('/') || raw.includes('\\')
    || decodeHtmlEntities(raw).includes('\\')) {
    if (key === 'content') return null;
    const rawLast = raw.split(/[?#]/, 1)[0].split(/[\\/]/).pop() || '';
    return JSON_URL_LIKE_KEY_RE.test(key) || JSON_ASSET_EXT_RE.test(rawLast) ? raw : null;
  }
  ref = ref.split(/[?#]/, 1)[0];
  try {
    ref = decodeURIComponent(ref);
  } catch {
    // Keep malformed percent sequences unchanged.
  }
  ref = ref.replace(/^(?:\.\/)+/, '');
  if (!ref || /^[a-z][a-z0-9+.-]*:\/\//i.test(ref)) {
    return !ref || key === 'content' ? null : ref;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) return null;
  if (ref.startsWith('assets/')) {
    const rest = ref.slice('assets/'.length);
    if (!rest || rest.includes('\\')) return null;
    const parts = rest.split('/');
    if (parts.includes('..')) return ref;
    if (parts.some((part) => !part || part === '.')) return null;
    return `assets/${parts.join('/')}`;
  }
  if (/\s/.test(ref)) return null;
  const lastSegment = ref.split('/').pop() || '';
  const explicitRelative = ref.startsWith('../') || raw.startsWith('./');
  const knownAssetExt = JSON_ASSET_EXT_RE.test(lastSegment);
  if (explicitRelative || knownAssetExt) return ref;
  return null;
}

export function extractJsonSrcRefs(value, out = [], key = '') {
  if (Array.isArray(value)) {
    for (const item of value) extractJsonSrcRefs(item, out, key);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [childKey, val] of Object.entries(value)) {
      extractJsonSrcRefs(val, out, childKey);
    }
    return out;
  }
  if (typeof value !== 'string') return out;
  const name = String(key).toLowerCase();
  if (name === 'src') {
    out.push({ ref: value.trim(), kind: 'arkUIDSL src' });
  } else if (name === 'ping' || name === 'srcset' || name === 'imagesrcset') {
    const text = unescapeHtml(value);
    const tokens = name === 'ping'
      ? text.split(/[\t\n\f\r ]+/).filter(Boolean)
      : parseSrcset(text);
    for (const token of tokens) {
      const direct = localJsonAssetPath(token, name);
      if (direct) out.push({ ref: direct, kind: 'arkUIDSL asset' });
    }
  } else if (!isJsonTextKey(key)) {
    const direct = localJsonAssetPath(value, name);
    if (direct) out.push({ ref: direct, kind: 'arkUIDSL asset' });
  }
  const decodedCss = unescapeHtml(value);
  for (const range of getCssValueRanges(key, decodedCss)) {
    extractCssRefs(decodedCss.slice(range.start, range.end), 'arkUIDSL url', (raw, kind) => {
      out.push({ ref: raw.trim(), kind });
    });
  }
  return out;
}

function cssCodeOnly(css) {
  const s = String(css);
  let out = '';
  let quote = null;
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\' && i + 1 < s.length) {
        out += ch === '\n' ? '\n' : ' ';
        out += s[i + 1] === '\n' ? '\n' : ' ';
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
        out += ch;
      } else {
        out += ch === '\n' ? '\n' : ' ';
      }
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

function styleMarkupErrors(css, atLine, context = 'html') {
  const s = cssCodeOnly(css);
  const errors = [];
  const where = context === 'svg' ? 'inside SVG <style>' : context === 'math' ? 'inside MathML <style>' : 'inside <style>';
  for (const match of s.matchAll(/<\/?([A-Za-z][\w:.-]*)(?=[\s/>])[^>]*>/g)) {
    const name = match[1].toLowerCase();
    const hasHandler = /\bon[a-z]+\s*=/i.test(match[0]);
    errors.push(`${name === 'script' ? 'active ' : ''}disallowed <${name}>${hasHandler ? ' with event handler' : ''} ${where} at line ${atLine}`);
  }
  if (!errors.length && /\bon[a-z]+\s*=/i.test(s)) {
    errors.push(`disallowed event handler ${where} at line ${atLine}`);
  }
  return errors;
}

function activeCssErrors(css, atLine) {
  const errors = [];
  const normalized = normalizeCssForScan(String(css));
  const checkUrl = (raw) => {
    const value = normalizeUrlForScan(raw ?? '').replace(/^(['"])([\s\S]*)\1$/, '$2');
    if (isActiveUrlValue(value) || /^data:text\/css(?:;|,)/i.test(value)) {
      errors.push(`active URL in CSS at line ${atLine}`);
      return;
    }
    if (isDisallowedUrlValue(value)) {
      errors.push(`disallowed URL in CSS at line ${atLine}`);
    }
  };
  for (const value of extractCssUrls(css)) checkUrl(value);
  for (const match of normalized.matchAll(/--[A-Za-z0-9_-]+\s*:\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')/g)) {
    checkUrl(match[1] ?? match[2] ?? '');
  }
  if (/expression\s*\(/i.test(normalized)) errors.push(`CSS expression() at line ${atLine}`);
  return errors;
}

export function findActiveHtmlContent(html) {
  const s = String(html);
  const errors = [];
  const stack = [];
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
    if (s.startsWith('<![CDATA[', lt) && isForeignNamespace(stack)) {
      const end = s.indexOf(']]>', lt + 9);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    if (s[lt + 1] === '!' || s[lt + 1] === '?' || s[lt + 1] === '/') {
      if (s[lt + 1] === '/') {
        const closeName = /^<\/([^\s/>="']+)/.exec(s.slice(lt));
        if (closeName) popContext(stack, htmlLocalName(closeName[1]));
        const end = findXmlTagEnd(s, lt);
        if (end < 0) break;
        i = end + 1;
        continue;
      }
      const isBogus = s[lt + 1] === '?' || !isSpecialHtmlDeclaration(s, lt);
      if (isBogus) {
        const end = findHtmlBogusCommentEnd(s, lt);
        if (end < 0) break;
        if (s[lt + 1] === '?') {
          const pi = s.slice(lt + 2, end);
          const target = /^\s*([^\s?>]+)/.exec(pi)?.[1]?.toLowerCase() || '';
          const line = lineOf(s, lt);
          if (target === 'xml-stylesheet') {
            errors.push(`disallowed xml-stylesheet processing instruction at line ${line}`);
          } else {
            const active = findActiveUrlInText(pi);
            if (active) errors.push(`active URL in processing instruction at line ${line}`);
          }
        }
        i = end + 1;
        continue;
      }
      if (s[lt + 1] === '!') {
        const end = findDeclarationEnd(s, lt);
        if (end < 0) break;
        const declaration = s.slice(lt, end + 1);
        const kind = unsafeXmlDeclarationKind(declaration);
        if (kind) {
          errors.push(`disallowed ${kind} declaration at line ${lineOf(s, lt)}`);
        }
        i = end + 1;
        continue;
      }
      const end = findXmlTagEnd(s, lt);
      if (end < 0) break;
      const pi = s.slice(lt + 2, end);
      const target = /^\s*([^\s?>]+)/.exec(pi)?.[1]?.toLowerCase() || '';
      const line = lineOf(s, lt);
      if (target === 'xml-stylesheet') {
        errors.push(`disallowed xml-stylesheet processing instruction at line ${line}`);
      } else {
        const active = findActiveUrlInText(pi);
        if (active) errors.push(`active URL in processing instruction at line ${line}`);
      }
      i = end + 1;
      continue;
    }
    const nameMatch = /^<([^\s/>="']+)/.exec(s.slice(lt));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    const tag = nameMatch[1].toLowerCase();
    const localTag = htmlLocalName(nameMatch[1]);
    const { attrs, end, selfClosing } = parseAttributes(s, lt + nameMatch[0].length);
    popForeignForHtmlBreakout(stack, localTag, attrs);
    const parentNs = parentNamespace(stack, localTag);
    const line = lineOf(s, lt);
    if (ACTIVE_TAGS.has(localTag)) {
      errors.push(`disallowed active element <${tag}> at line ${line}`);
    }
    for (const { name, value } of attrs) {
      if (/^on/i.test(name)) {
        errors.push(`event handler ${name} on <${tag}> at line ${line}`);
      }
      if (name === 'srcdoc') {
        errors.push(`disallowed srcdoc on <${tag}> at line ${line}`);
      }
      if (value == null) continue;
      const decoded = decodeForScan(value);
      const normalized = normalizeUrlForScan(decoded);
      if (name === 'srcset' || name === 'imagesrcset') {
        for (const token of parseSrcset(decoded)) {
          const tokenNorm = normalizeUrlForScan(token);
          if (isActiveUrlValue(tokenNorm)) {
            errors.push(`active URL in <${tag} ${name}> at line ${line}`);
          } else if (isDisallowedUrlValue(tokenNorm)) {
            errors.push(`disallowed URL in <${tag} ${name}> at line ${line}`);
          }
        }
      } else if (name === 'ping') {
        for (const token of decoded.split(/[\t\n\f\r ]+/).filter(Boolean)) {
          const tokenNorm = normalizeUrlForScan(token);
          if (isActiveUrlValue(tokenNorm)) {
            errors.push(`active URL in <${tag} ${name}> at line ${line}`);
          } else if (isDisallowedUrlValue(tokenNorm)) {
            errors.push(`disallowed URL in <${tag} ${name}> at line ${line}`);
          }
        }
      } else if (name === 'values' || name === 'to') {
        for (const token of decoded.split(';')) {
          const tokenNorm = normalizeUrlForScan(token);
          if (isActiveUrlValue(tokenNorm)) {
            errors.push(`active URL in <${tag} ${name}> at line ${line}`);
          } else if (isDisallowedUrlValue(tokenNorm)) {
            errors.push(`disallowed URL in <${tag} ${name}> at line ${line}`);
          }
        }
      } else if (isActiveUrlValue(normalized)) {
        errors.push(`active URL in <${tag} ${name}> at line ${line}`);
      }
      if (tag === 'meta' && name === 'http-equiv' && /^\s*refresh\s*$/i.test(decoded)) {
        errors.push(`disallowed meta refresh at line ${line}`);
      }
      for (const range of getCssValueRanges(name, decoded)) {
        for (const err of activeCssErrors(decoded.slice(range.start, range.end), line)) errors.push(err);
      }
    }
    let next = end;
    if (next < s.length && s[next] === '>') next++;
    if (parentNs === 'html' && RCDATA_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = s.slice(next);
      const close = closeRe.exec(rest);
      i = close ? next + close.index + close[0].length : s.length;
    } else if (localTag === 'script') {
      const closeRe = parentNs === 'html'
        ? new RegExp(`</${localTag}(?=[\\s/>])[^>]*>`, 'i')
        : new RegExp(`</(?:[^\\s/>="']*:)?${localTag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = s.slice(next);
      const close = closeRe.exec(rest);
      const content = close ? rest.slice(0, close.index) : rest;
      const srcAttr = attrs.find((a) => a.name === 'src');
      const src = srcAttr && srcAttr.value != null ? normalizeUrlForScan(srcAttr.value) : '';
      if (content.trim()) errors.push(`inline script content at line ${line}`);
      if (!src) errors.push(`inline script without src at line ${line}`);
      else if (src !== '../_shared/tailwind-play.js') {
        errors.push(`unexpected script src at line ${line}: ${src}`);
      }
      i = close ? next + close.index + close[0].length : s.length;
    } else if (localTag === 'style') {
      if (selfClosing && parentNs !== 'html') {
        i = next;
        continue;
      }
      const closeRe = parentNs === 'html'
        ? new RegExp(`</${localTag}(?=[\\s/>])[^>]*>`, 'i')
        : new RegExp(`</(?:[^\\s/>="']*:)?${localTag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = s.slice(next);
      const close = closeRe.exec(rest);
      const content = close ? rest.slice(0, close.index) : rest;
      for (const err of activeCssErrors(content, line)) errors.push(err);
      const context = parentNs === 'svg' ? 'svg' : parentNs === 'math' ? 'math' : 'html';
      for (const err of styleMarkupErrors(content, line, context)) errors.push(err);
      i = close ? next + close.index + close[0].length : s.length;
    } else {
      pushContext(stack, tag, localTag, attrs, selfClosing);
      i = next;
    }
  }
  return errors;
}

export function findExternalUrls(text, options) {
  return scanExternalUrls(text, options);
}

function findExternalUrlsInJson(value) {
  const urls = new Set();
  const walk = (node, key = '') => {
    if (typeof node === 'string') {
      for (const url of findJsonStringExternalUrls(node, key)) urls.add(url);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, key);
      return;
    }
    if (node && typeof node === 'object') {
      for (const [childKey, val] of Object.entries(node)) walk(val, childKey);
    }
  };
  walk(value);
  return [...urls];
}

function findActiveJsonUrls(value) {
  const hits = new Set();
  const walk = (node) => {
    if (typeof node === 'string') {
      const hit = findActiveUrlInText(node);
      if (hit) hits.add(hit);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node && typeof node === 'object') {
      for (const val of Object.values(node)) walk(val);
    }
  };
  walk(value);
  return [...hits];
}

export function pngDimensions(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    return null;
  }
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width === 0 || height === 0) return null;
  return { width, height };
}

export function minimumRenderedElementCount(screen) {
  // This design-note screen contains one title, two labels, and two sliced header images.
  return screen === 'DesignSpec_ReportHeaderBackground' ? 11 : 20;
}

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function inspectRequiredScreenFile(batchRoot, dir, name) {
  const full = join(dir, name);
  let st;
  try {
    st = lstatSync(full);
  } catch {
    return { error: `missing required file ${name}` };
  }
  if (st.isSymbolicLink()) return { error: `required file ${name} is a symlink` };
  if (!st.isFile()) return { error: `missing required file ${name}` };
  let real;
  try {
    real = realpathSync(full);
  } catch {
    return { error: `missing required file ${name}` };
  }
  if (!real.startsWith(batchRoot + sep)) {
    return { error: `required file ${name} escapes batch` };
  }
  return { path: real };
}

function resolveLocalRef(batchRoot, dir, ref) {
  const clean = ref.split(/[?#]/, 1)[0];
  let decoded = clean;
  try { decoded = decodeURIComponent(clean); } catch { /* keep raw path */ }
  const target = resolve(dir, decoded);
  if (!target.startsWith(batchRoot + sep)) {
    return { error: 'escapes batch' };
  }
  const rel = relative(batchRoot, target);
  let current = batchRoot;
  for (const part of rel.split(sep)) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) {
        return { error: 'escapes batch (symlink)' };
      }
    } catch {
      break;
    }
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    return { error: 'missing file' };
  }
  let realTarget;
  try {
    realTarget = realpathSync(target);
  } catch {
    return { error: 'missing file' };
  }
  if (!realTarget.startsWith(batchRoot + sep)) {
    return { error: 'escapes batch (symlink)' };
  }
  return { target: realTarget };
}

export function verifyBatchStatic(requestedRoot) {
  const rootAbs = resolve(requestedRoot);
  if (!existsSync(rootAbs) || !statSync(rootAbs).isDirectory()) {
    const err = new Error(`batch root not found: ${rootAbs}`);
    err.code = 'ENOENT';
    throw err;
  }
  const batchRoot = realpathSync(rootAbs);
  const screens = readdirSync(batchRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && isScreenDirName(d.name))
    .map((d) => d.name)
    .sort();
  if (!screens.length) {
    const err = new Error(`no screen folders under ${batchRoot}`);
    err.code = 'NO_SCREENS';
    throw err;
  }

  const results = new Map();
  const globalErrors = [];

  for (const screen of screens) {
    const dir = join(batchRoot, screen);
    const r = {
      screen,
      refs: 0,
      missing: 0,
      external: 0,
      errors: [],
      elements: null,
      shotDims: null,
      browserRan: false,
    };
    results.set(screen, r);
    const addError = (msg) => r.errors.push(msg);

    const files = {};
    for (const required of ['index.html', 'arkUIDSL.json', 'screenshot.png']) {
      const info = inspectRequiredScreenFile(batchRoot, dir, required);
      files[required] = info;
      if (info.error) addError(info.error);
    }
    let html = null;
    let refs = [];

    if (files['index.html'].path) {
      html = readFileSync(files['index.html'].path, 'utf-8');
      const parseError = checkHtmlWellFormed(html);
      if (parseError) addError(`index.html not well formed: ${parseError}`);
      for (const active of findActiveHtmlContent(html)) {
        addError(`active content in index.html: ${active}`);
      }
      refs.push(...extractHtmlRefs(html));
      for (const url of new Set(findExternalUrls(html))) {
        r.external++;
        addError(`external URL in index.html: ${url}`);
      }
    }

    if (files['arkUIDSL.json'].path) {
      const jsonText = readFileSync(files['arkUIDSL.json'].path, 'utf-8');
      let parsed = null;
      try {
        parsed = JSON.parse(jsonText);
        refs.push(...extractJsonSrcRefs(parsed));
      } catch (e) {
        addError(`arkUIDSL.json parse error: ${e.message}`);
      }
      const jsonUrls = parsed != null
        ? findExternalUrlsInJson(parsed)
        : findExternalUrls(jsonText, { cssComments: false, lineComments: false });
      for (const url of new Set(jsonUrls)) {
        r.external++;
        addError(`external URL in arkUIDSL.json: ${url}`);
      }
      if (parsed != null) {
        for (const active of findActiveJsonUrls(parsed)) {
          addError(`active URL in arkUIDSL.json: ${active}`);
        }
      }
    }

    if (files['screenshot.png'].path) {
      const shot = pngDimensions(readFileSync(files['screenshot.png'].path));
      if (!shot) addError('screenshot.png is not a valid PNG');
      else r.shotDims = `${shot.width}x${shot.height}`;
    }

    const resolveAndCheckRef = (ref, kind, baseDir, countRef) => {
      if (countRef) r.refs++;
      if (!ref) {
        r.missing++;
        addError(`empty ${kind} reference`);
        return null;
      }
      const rawRef = trimC0Space(ref);
      if (rawRef.startsWith('/') || rawRef.includes('\\')) {
        r.missing++;
        addError(`${kind} points outside batch: ${ref}`);
        return null;
      }
      const refNorm = normalizeUrlForScan(ref);
      if (isActiveUrlValue(refNorm)) {
        r.missing++;
        addError(`${kind} is an active URL: ${ref}`);
        return null;
      }
      if (refNorm.startsWith('#')) return null;
      if (/^data:/i.test(refNorm)) {
        if (!isDisallowedUrlValue(refNorm)) return null;
        r.missing++;
        addError(`${kind} is a disallowed data URL: ${ref}`);
        return null;
      }
      if (/^(?:https?:)?\/\//i.test(refNorm)) {
        r.missing++;
        addError(`${kind} points outside batch: ${ref}`);
        return null;
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(refNorm)) {
        r.missing++;
        addError(`${kind} is not a local file: ${ref}`);
        return null;
      }
      if (hasDisallowedRelativePath(refNorm)) {
        r.missing++;
        addError(`${kind} points outside batch: ${ref}`);
        return null;
      }
      if (isRasterReference(refNorm)) {
        r.missing++;
        addError(`${kind} is a raster reference in SVG-only batch: ${ref}`);
        return null;
      }
      if (isDisallowedUrlValue(refNorm)) {
        r.missing++;
        addError(`${kind} points outside batch: ${ref}`);
        return null;
      }
      const resolved = resolveLocalRef(batchRoot, baseDir, refNorm);
      if (resolved.error) {
        r.missing++;
        addError(`${kind} ${resolved.error}: ${ref}`);
        return null;
      }
      return resolved.target;
    };

    r.refs = refs.length;
    const assetPaths = new Set();
    for (const { ref, kind } of refs) {
      const target = resolveAndCheckRef(ref, kind, dir, false);
      if (target) assetPaths.add(target);
    }

    const visitedAssets = new Set();
    const pendingAssets = [...assetPaths].sort();
    while (pendingAssets.length) {
      const asset = pendingAssets.shift();
      if (visitedAssets.has(asset)) continue;
      visitedAssets.add(asset);
      const assetExt = extname(asset).toLowerCase();
      if (!TEXT_ASSET_EXT.has(assetExt)) continue;
      let text;
      try { text = readFileSync(asset, 'utf-8'); } catch { continue; }
      const relAsset = relative(batchRoot, asset);
      const isTailwind = assetExt === '.js' && basename(asset) === 'tailwind-play.js'
        && dirname(asset) === join(batchRoot, '_shared');
      let pinnedTailwind = false;
      if (isTailwind) {
        pinnedTailwind = createHash('sha256').update(readFileSync(asset)).digest('hex')
          === PINNED_TAILWIND_SHA256;
        if (!pinnedTailwind) addError(`tailwind-play.js differs from pinned repository copy: ${relAsset}`);
      }
      if ((assetExt === '.js' || assetExt === '.mjs') && !pinnedTailwind) {
        addError(`unpinned JavaScript asset: ${relAsset}`);
      }
      if (!pinnedTailwind) {
        const cssComments = ['.css', '.html', '.htm', '.svg', '.xml'].includes(assetExt);
        for (const url of findExternalUrls(text, { cssComments, lineComments: assetExt !== '.json' })) {
          r.external++;
          addError(`external URL in referenced asset ${relAsset}: ${url}`);
        }
      }
      if (assetExt === '.svg' || assetExt === '.html' || assetExt === '.htm') {
        for (const active of findActiveHtmlContent(text)) {
          addError(`active content in referenced asset ${relAsset}: ${active}`);
        }
        if (assetExt === '.svg' && hasSvgScriptElement(text)) {
          addError(`active content in referenced asset ${relAsset}: script element`);
        }
      }
      if (assetExt === '.css') {
        for (const active of activeCssErrors(text, 1)) {
          addError(`active content in referenced asset ${relAsset}: ${active}`);
        }
      }
      let nestedRefs = [];
      if (assetExt === '.html' || assetExt === '.htm' || assetExt === '.svg') {
        nestedRefs = extractHtmlRefs(text);
      } else if (assetExt === '.css') {
        extractCssRefs(text, 'url', (raw, kind) => nestedRefs.push({ ref: raw, kind }));
      }
      for (const { ref, kind } of nestedRefs) {
        const target = resolveAndCheckRef(
          ref,
          `nested ${relAsset} ${kind}`,
          dirname(asset),
          true,
        );
        if (target && !visitedAssets.has(target)) pendingAssets.push(target);
      }
    }
  }

  // Check 5: leftover temporary renders anywhere under the batch.
  const rebuiltFiles = walkFiles(batchRoot).filter((f) => basename(f) === '_rebuilt.html');
  for (const file of rebuiltFiles) {
    const rel = relative(batchRoot, file);
    const owner = rel.split(sep)[0];
    const r = results.get(owner);
    if (r) r.errors.push(`leftover _rebuilt.html: ${rel}`);
    else globalErrors.push(`leftover _rebuilt.html: ${rel}`);
  }

  // Check 6: shared assets must be content-unique and named <sha1-12>.<ext>.
  const sharedDir = join(batchRoot, '_shared', 'assets');
  let sharedDupGroups = 0;
  let sharedHashMismatch = 0;
  let sharedPathError = null;
  let sharedReal = null;
  for (const [dir, label] of [[join(batchRoot, '_shared'), '_shared'], [sharedDir, '_shared/assets']]) {
    let st = null;
    try {
      st = lstatSync(dir);
    } catch {
      // Missing path is reported below.
    }
    if (st?.isSymbolicLink()) {
      sharedPathError = `shared assets path is a symlink: ${label}`;
      break;
    }
    if (!st || !st.isDirectory()) {
      sharedPathError = 'shared assets directory missing: _shared/assets';
      break;
    }
  }
  if (!sharedPathError) {
    try {
      sharedReal = realpathSync(sharedDir);
      if (!sharedReal.startsWith(batchRoot + sep)) {
        sharedPathError = 'shared assets path escapes batch root';
      }
    } catch {
      sharedPathError = 'shared assets directory missing: _shared/assets';
    }
  }
  if (sharedPathError) {
    globalErrors.push(sharedPathError);
  } else {
    const files = walkFiles(sharedReal).sort();
    const byHash = new Map();
    const mismatches = [];
    for (const file of files) {
      const data = readFileSync(file);
      const hash = createHash('sha1').update(data).digest('hex');
      const rel = relative(sharedReal, file);
      if (!byHash.has(hash)) byHash.set(hash, []);
      byHash.get(hash).push(rel);
      const ext = extname(rel).toLowerCase();
      if (rel !== 'screenshot.png' && isRasterReference(rel)) {
        globalErrors.push(`raster file in shared assets: _shared/assets/${rel}`);
      }
      const stem = basename(rel, extname(rel));
      if (ext.length <= 1 || !/^[0-9a-f]{12}$/.test(stem) || stem !== hash.slice(0, 12)) {
        sharedHashMismatch++;
        mismatches.push(`${rel} does not match sha1-12 ${hash.slice(0, 12)}`);
      }
      if (TEXT_ASSET_EXT.has(ext)) {
        const text = data.toString('utf8');
        const cssComments = ['.css', '.html', '.htm', '.svg', '.xml'].includes(ext);
        for (const url of findExternalUrls(text, {
          cssComments,
          lineComments: ext !== '.json',
        })) {
          globalErrors.push(`external URL in shared asset ${rel}: ${url}`);
        }
        if (ext === '.svg' || ext === '.html' || ext === '.htm') {
          for (const active of findActiveHtmlContent(text)) {
            globalErrors.push(`active content in shared asset ${rel}: ${active}`);
          }
          if (ext === '.svg' && hasSvgScriptElement(text)) {
            globalErrors.push(`active content in shared asset ${rel}: script element`);
          }
          if (ext === '.svg') {
            const raster = findEmbeddedRasterSvg(text);
            if (raster) globalErrors.push(`embedded raster in shared asset ${rel}: ${raster}`);
          }
        }
        if (ext === '.css') {
          for (const active of activeCssErrors(text, 1)) {
            globalErrors.push(`active content in shared asset ${rel}: ${active}`);
          }
        }
        if (ext === '.js' || ext === '.mjs') {
          globalErrors.push(`unpinned JavaScript asset: _shared/assets/${rel}`);
        }
      }
    }
    const dupGroups = [...byHash.values()].filter((names) => names.length > 1);
    sharedDupGroups = dupGroups.length;
    if (dupGroups.length) {
      const sample = dupGroups.slice(0, 3).map((g) => g.slice(0, 4).join(' == ')).join('; ');
      globalErrors.push(`shared assets have ${dupGroups.length} duplicate content groups (e.g. ${sample})`);
    }
    if (mismatches.length) {
      globalErrors.push(`shared assets have ${mismatches.length} hash/name mismatches (e.g. ${mismatches.slice(0, 3).join('; ')})`);
    }
  }

  if (basename(batchRoot) === '1230') {
    const indexPath = resolve(batchRoot, '..', '..', 'DESIGN_INDEX.md');
    if (!existsSync(indexPath)) {
      globalErrors.push('DESIGN_INDEX.md missing');
    } else {
      const text = readFileSync(indexPath, 'utf8');
      const start = text.indexOf('<!-- design-screens:1230:start -->');
      const end = text.indexOf('<!-- design-screens:1230:end -->');
      if (start < 0 || end < start) {
        globalErrors.push('DESIGN_INDEX.md missing 1230 section markers');
      } else {
        const section = text.slice(start, end);
        const counts = designIndexCounts(batchRoot);
        const screenMatch = /\((\d+)\s+screens,/.exec(section);
        if (!screenMatch || Number(screenMatch[1]) !== counts.screens.size) {
          globalErrors.push(`DESIGN_INDEX.md screen count mismatch: expected ${counts.screens.size}`);
        }
        const totalMatch = /(\d+)\s+content-hash shared assets/.exec(section);
        if (!totalMatch || Number(totalMatch[1]) !== counts.total) {
          globalErrors.push(`DESIGN_INDEX.md shared asset total mismatch: expected ${counts.total}`);
        }
        const rows = new Map();
        for (const line of section.split('\n')) {
          const m = /^\| `([^`]+)` \|[^\n]*assets: (\d+) shared,/.exec(line);
          if (m) rows.set(m[1], Number(m[2]));
        }
        for (const screen of rows.keys()) {
          if (!counts.screens.has(screen)) {
            globalErrors.push(`DESIGN_INDEX.md has stale row for absent screen: ${screen}`);
          }
        }
        for (const [screen, count] of counts.screens) {
          if (rows.get(screen) !== count) {
            globalErrors.push(`DESIGN_INDEX.md asset count mismatch for ${screen}: expected ${count}`);
          }
        }
      }
    }
  }

  return {
    batchRoot,
    screens,
    results,
    globalErrors,
    rebuiltFiles,
    sharedDupGroups,
    sharedHashMismatch,
  };
}

export function isAllowedBrowserFileUrl(batchRoot, url) {
  if (typeof url !== 'string') return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol !== 'file:') return false;
  const rootAbs = resolve(batchRoot);
  const rootUrl = pathToFileURL(rootAbs).href;
  const prefix = rootUrl.endsWith('/') ? rootUrl : `${rootUrl}/`;
  if (!parsed.href.startsWith(prefix)) return false;
  let filePath;
  try { filePath = resolve(fileURLToPath(parsed)); } catch { return false; }
  const rel = relative(rootAbs, filePath);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith(sep)) return false;
  let current = rootAbs;
  let targetExists = false;
  for (const part of rel.split(sep)) {
    current = join(current, part);
    let st;
    try { st = lstatSync(current); } catch { break; }
    if (st.isSymbolicLink()) return false;
    if (current === filePath) targetExists = true;
  }
  if (targetExists) {
    let rootReal;
    let targetReal;
    try {
      rootReal = realpathSync(rootAbs);
      targetReal = realpathSync(filePath);
    } catch {
      return false;
    }
    if (!targetReal.startsWith(rootReal + sep)) return false;
  }
  return true;
}

async function runBrowserSmoke(staticResult, browser, browserError) {
  const { batchRoot, screens, results } = staticResult;
  const recordBrowserError = (r, msg) => {
    r.errors.push(msg);
  };

  if (!browser) {
    if (browserError) console.log(`browser error: ${browserError}`);
    return;
  }

  const queue = screens.filter((s) => {
    const r = results.get(s);
    return r.errors.length === 0 && r.shotDims && existsSync(join(batchRoot, s, 'index.html'));
  });
  const lanes = Array.from({ length: Math.min(1, queue.length) }, async () => {
    while (queue.length) {
      const screen = queue.shift();
      const r = results.get(screen);
      const dir = join(batchRoot, screen);
      const consoleErrors = [];
      const pageErrors = [];
      const failedRequests = [];
      const blockedRequests = [];
      const requestUrls = new Set();
      let context = null;
      try {
        const shot = pngDimensions(readFileSync(join(dir, 'screenshot.png')));
        if (!shot) throw new Error('screenshot.png is not a valid PNG');
        context = await browser.newContext({
          viewport: { width: shot.width, height: shot.height },
          deviceScaleFactor: 1,
        });
        await context.route('**/*', async (route) => {
          const url = route.request().url();
          if (isAllowedBrowserFileUrl(batchRoot, url)) {
            await route.continue();
            return;
          }
          blockedRequests.push(url);
          await route.abort('blockedbyclient').catch(() => {});
        });
        const page = await context.newPage();
        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text());
        });
        page.on('pageerror', (err) => pageErrors.push(err?.message ?? String(err)));
        page.on('request', (req) => requestUrls.add(req.url()));
        page.on('requestfailed', (req) => {
          failedRequests.push(`${req.url()} (${req.failure()?.errorText ?? 'failed'})`);
        });
        await page.goto(pathToFileURL(join(dir, 'index.html')).href, {
          waitUntil: 'networkidle',
          timeout: 30000,
        });
        await page.evaluate(async () => {
          if (document.fonts?.ready) await document.fonts.ready;
        });
        const elements = await page.evaluate(() => {
          const visible = [...document.body.querySelectorAll('*')].filter((el) => {
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return rect.width > 0 && rect.height > 0
              && style.display !== 'none' && style.visibility !== 'hidden';
          });
          return visible.length;
        });
        const shotBuf = await page.screenshot({ fullPage: false });
        const got = pngDimensions(shotBuf);
        r.elements = elements;
        r.browserRan = true;
        const minimumElements = minimumRenderedElementCount(screen);
        if (elements < minimumElements) {
          recordBrowserError(r, `rendered elements ${elements} < ${minimumElements}`);
        }
        for (const url of blockedRequests) {
          recordBrowserError(r, `blocked request outside batch: ${url}`);
        }
        for (const url of requestUrls) {
          if (!isAllowedBrowserFileUrl(batchRoot, url)) {
            recordBrowserError(r, `request URL outside batch: ${url}`);
          }
        }
        for (const err of consoleErrors) recordBrowserError(r, `console error: ${err}`);
        for (const err of pageErrors) recordBrowserError(r, `page error: ${err}`);
        for (const err of failedRequests) recordBrowserError(r, `failed request: ${err}`);
        if (!got) {
          recordBrowserError(r, 'browser screenshot is not a valid PNG');
        } else {
          const dw = Math.abs(got.width - shot.width);
          const dh = Math.abs(got.height - shot.height);
          if (dw > 16 || dh > 16) {
            recordBrowserError(
              r,
              `screenshot dimensions ${got.width}x${got.height} differ from ${shot.width}x${shot.height} by more than 16 px`,
            );
          }
        }
      } catch (e) {
        r.browserRan = true;
        recordBrowserError(r, `browser smoke error: ${e?.message ?? String(e)}`);
      } finally {
        if (context) await context.close().catch(() => {});
      }
    }
  });
  await Promise.all(lanes);
  await browser.close().catch(() => {});
}

async function main() {
  const argRoot = process.argv.slice(2).find((a) => !a.startsWith('--'));
  const batchRoot = argRoot ? resolve(process.cwd(), argRoot) : resolve(ROOT, 'docs/ui/source/1230');

  if (!existsSync(batchRoot) || !statSync(batchRoot).isDirectory()) {
    console.error(`error: batch root not found: ${batchRoot}`);
    process.exit(2);
  }

  const staticResult = verifyBatchStatic(batchRoot);
  const {
    results, screens, globalErrors, rebuiltFiles, sharedDupGroups, sharedHashMismatch,
  } = staticResult;

  // Check 7: offline browser smoke with the repository Playwright dependency.
  let browser = null;
  let browserError = null;
  let chromium = null;
  try {
    ({ chromium } = await import('@playwright/test'));
  } catch (e) {
    browserError = e?.message ?? String(e);
  }
  if (chromium) {
    try {
      browser = await chromium.launch({ headless: true });
    } catch (e) {
      browserError = e?.message ?? String(e);
    }
  }

  await runBrowserSmoke(staticResult, browser, browserError);

  let passCount = 0;
  let failCount = 0;
  for (const screen of screens) {
    const r = results.get(screen);
    const ok = r.errors.length === 0;
    if (ok) passCount++;
    else failCount++;
    const elements = r.elements == null ? '-' : r.elements;
    const shot = r.shotDims ?? '-';
    const browserState = r.browserRan ? `elements=${elements} shot=${shot}` : 'browser=skipped';
    console.log(
      `${ok ? 'PASS' : 'FAIL'} ${screen} refs=${r.refs} missing=${r.missing} external=${r.external} `
      + `${browserState} errors=${r.errors.length}`,
    );
    for (const msg of r.errors.slice(0, 20)) console.log(`  [${screen}] ${msg}`);
    if (r.errors.length > 20) console.log(`  [${screen}] ... ${r.errors.length - 20} more error(s)`);
  }

  for (const msg of globalErrors) console.log(`FAIL batch: ${msg}`);

  const browserFailed = Boolean(browserError);
  const failed = failCount > 0 || globalErrors.length > 0 || browserFailed;
  const summaryParts = [
    `screens=${screens.length}`,
    `pass=${passCount}`,
    `fail=${failCount}`,
    `shared_duplicate_groups=${sharedDupGroups}`,
    `shared_hash_mismatch=${sharedHashMismatch}`,
    `rebuilt_html=${rebuiltFiles.length}`,
    `browser=${browserFailed ? 'FAILED' : 'OK'}`,
    `exit=${failed ? 1 : 0}`,
  ];
  console.log(`summary: ${summaryParts.join(' ')}`);
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
