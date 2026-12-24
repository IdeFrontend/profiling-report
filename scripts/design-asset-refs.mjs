// Rewrite asset references in shipped design files.
//
// index.html keeps the stock export's quoting: single-quoted url() values are
// entity-escaped (`url(&#39;assets/x.png&#39;)`), while arkUIDSL.json stores plain
// JSON strings. The HTML parser accepts extra whitespace, mixed case, and
// entity-encoded quotes, so match attribute syntax rather than literal spellings.
import { decodeHTML } from 'entities';

const URL_ATTRS = 'src|href|poster|data|xlink:href|background|action|formaction|ping|srcset|imagesrcset';
const URL_ATTR_SET = new Set(URL_ATTRS.split('|'));
const CSS_VALUE_KEY_SET = new Set([
  'style', 'class', 'css', 'fill', 'stroke', 'filter', 'clippath', 'mask', 'markerstart', 'markermid',
  'markerend', 'cursor', 'background', 'backgroundimage', 'liststyleimage',
  'borderimage', 'borderimagesource', 'maskimage', 'shapeoutside',
]);
const JSON_RESOURCE_KEY_RE = /(?:src|href|url|uri|poster|background|image|icon|avatar|logo|thumbnail|cover|asset|ping|srcset)/i;
const JSON_EXTRA_RESOURCE_KEYS = new Set(['data', 'action', 'formaction', 'ping', 'srcset', 'imagesrcset']);
const CLASS_CSS_PROPERTY_RE = /^-{0,2}[a-z][a-z0-9-]*$/i;
const CLASS_CSS_VALUE_RE = /(?:^|[^a-z0-9_-])(?:url|(?:-webkit-|-moz-)?image-set|image)\s*\(|@import\b/i;

export function isCssValueKey(key) {
  const name = String(key).toLowerCase().replace(/[-_]/g, '');
  return CSS_VALUE_KEY_SET.has(name);
}

function hasCssValueFunction(value) {
  return CLASS_CSS_VALUE_RE.test(normalizeCssFunctionNames(value));
}

function classCssRanges(value) {
  const text = String(value);
  const ranges = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('[', i);
    if (open < 0) break;
    let depth = 0;
    let quote = null;
    let end = -1;
    for (let j = open; j < text.length; j++) {
      const ch = text[j];
      if (quote) {
        if (ch === '\\') j++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) {
          end = j;
          break;
        }
      }
    }
    if (end < 0) break;
    const token = text.slice(open, end + 1);
    const inner = token.slice(1, -1);
    const colon = inner.indexOf(':');
    const property = colon > 0 ? inner.slice(0, colon).trim() : '';
    const isProperty = colon > 0 && colon < inner.length - 1
      && CLASS_CSS_PROPERTY_RE.test(property)
      && (isCssValueKey(property) || hasCssValueFunction(inner.slice(colon + 1)));
    if (isProperty || hasCssValueFunction(inner)) {
      ranges.push({ start: open, end: end + 1 });
    }
    i = end + 1;
  }
  return ranges;
}

export function getCssValueRanges(key, value) {
  const text = String(value ?? '');
  if (String(key).toLowerCase() === 'class') return classCssRanges(text);
  if (!isCssValueKey(key) || !text.length) return [];
  return [{ start: 0, end: text.length }];
}

export function isJsonResourceKey(key) {
  const name = String(key);
  if (!name) return true;
  return JSON_EXTRA_RESOURCE_KEYS.has(name.toLowerCase())
    || isCssValueKey(name)
    || JSON_RESOURCE_KEY_RE.test(name);
}

function stripQuotes(value) {
  const m = /^(['"])([\s\S]*)\1$/.exec(value);
  return m ? m[2] : value;
}

function decodeCssEscapes(value) {
  const s = String(value);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\') {
      out += s[i];
      continue;
    }
    if (i + 1 >= s.length) {
      out += '\\';
      break;
    }
    const next = s[i + 1];
    if (next === '\n' || next === '\f') {
      i++;
      continue;
    }
    if (next === '\r') {
      i++;
      if (s[i + 1] === '\n') i++;
      continue;
    }
    if (/[0-9a-f]/i.test(next)) {
      let hex = '';
      let j = i + 1;
      while (j < s.length && hex.length < 6 && /[0-9a-f]/i.test(s[j])) {
        hex += s[j];
        j++;
      }
      if (j < s.length && /[ \t\r\n\f]/.test(s[j])) {
        if (s[j] === '\r' && s[j + 1] === '\n') j += 2;
        else j++;
      }
      const code = parseInt(hex, 16);
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) out += '\uFFFD';
      else out += String.fromCodePoint(code);
      i = j - 1;
      continue;
    }
    out += next;
    i++;
  }
  return out;
}

const CSS_FUNCTION_NAMES = new Set([
  'url', 'image', 'image-set', 'expression',
  '-webkit-image', '-moz-image', '-webkit-image-set', '-moz-image-set',
]);

function isCssIdentChar(ch) {
  return /[A-Za-z0-9_-]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}

function readCssIdentEnd(s, start) {
  let i = start;
  while (i < s.length) {
    if (isCssIdentChar(s[i])) {
      i++;
      continue;
    }
    if (s[i] === '\\' && i + 1 < s.length) {
      const hex = /^[0-9a-f]{1,6}/i.exec(s.slice(i + 1, i + 7));
      if (hex) {
        i += 1 + hex[0].length;
        if (s[i] === '\r' && s[i + 1] === '\n') i += 2;
        else if (/[ \t\r\n\f]/.test(s[i] ?? '')) i++;
        continue;
      }
      if (!/[\n\r\f]/.test(s[i + 1])) {
        i += 2;
        continue;
      }
    }
    break;
  }
  return i;
}

function maskCssCommentsOnly(css) {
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

function maskCssNonCode(text) {
  const s = String(text);
  const jsonMode = /^\s*[{[]/.test(s);
  let out = '';
  let i = 0;
  let inTag = false;
  let tagQuote = null;
  let cssQuote = null;
  let inComment = false;
  while (i < s.length) {
    const ch = s[i];
    if (inComment) {
      if (ch === '*' && s[i + 1] === '/') {
        out += '  ';
        i += 2;
        inComment = false;
        continue;
      }
      out += ch === '\n' ? '\n' : ' ';
      i++;
      continue;
    }
    if (cssQuote) {
      if (ch === '\\' && i + 1 < s.length) {
        out += ' ';
        out += s[i + 1] === '\n' ? '\n' : ' ';
        i += 2;
        continue;
      }
      if (ch === cssQuote) {
        out += ' ';
        i++;
        cssQuote = null;
        continue;
      }
      out += ch === '\n' ? '\n' : ' ';
      i++;
      continue;
    }
    if (inTag) {
      if (tagQuote) {
        if (ch === tagQuote) {
          out += ch;
          i++;
          tagQuote = null;
          continue;
        }
        if (ch === '/' && s[i + 1] === '*') {
          out += '  ';
          i += 2;
          inComment = true;
          continue;
        }
        if (ch === '"' || ch === "'") {
          cssQuote = ch;
          out += ' ';
          i++;
          continue;
        }
        out += ch;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        tagQuote = ch;
        out += ch;
        i++;
        continue;
      }
      if (ch === '>') {
        inTag = false;
        out += ch;
        i++;
        continue;
      }
      out += ch;
      i++;
      continue;
    }
    if (ch === '<') {
      if (/^<[A-Za-z!/?]/.test(s.slice(i, i + 2))) {
        inTag = true;
        out += ch;
        i++;
        continue;
      }
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && s[i + 1] === '*') {
      out += '  ';
      i += 2;
      inComment = true;
      continue;
    }
    if (ch === "'" || (!jsonMode && ch === '"')) {
      cssQuote = ch;
      out += ' ';
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function normalizeCssFunctionNames(text) {
  const s = String(text);
  const scan = maskCssNonCode(s);
  let out = '';
  let i = 0;
  while (i < s.length) {
    if (scan[i] !== s[i]) {
      out += s[i++];
      continue;
    }
    if (s[i] === '@') {
      const end = readCssIdentEnd(s, i + 1);
      if (end > i + 1) {
        const decoded = decodeCssEscapes(s.slice(i + 1, end));
        if (decoded.toLowerCase() === 'import') {
          out += `@${decoded}`;
          i = end;
          continue;
        }
      }
      out += s[i++];
      continue;
    }
    if (isCssIdentChar(s[i]) || s[i] === '\\') {
      const end = readCssIdentEnd(s, i);
      if (end > i) {
        const raw = s.slice(i, end);
        const decoded = decodeCssEscapes(raw);
        if (CSS_FUNCTION_NAMES.has(decoded.toLowerCase())) {
          let after = end;
          while (after < s.length && /\s/.test(s[after])) after++;
          if (s[after] === '(') {
            out += decoded;
            i = end;
            continue;
          }
        }
        out += raw;
        i = end;
        continue;
      }
    }
    out += s[i++];
  }
  return out;
}

function decodeRefValue(value) {
  let text = String(value);
  for (let pass = 0; pass < 2; pass++) {
    const next = decodeCssEscapes(decodeHTML(text));
    if (next === text) break;
    text = next;
  }
  return text.trim();
}

function normalizeRefValue(value) {
  let text = stripQuotes(decodeRefValue(value)).trim();
  text = text.split(/[?#]/, 1)[0];
  try {
    text = decodeURIComponent(text);
  } catch {
    // Keep malformed percent sequences as-is for comparison.
  }
  return text.replace(/^(?:\.\/)+/, '');
}

function refMatches(value, source) {
  return normalizeRefValue(value) === normalizeRefValue(source);
}

function quoteTokenAt(text, index) {
  const m = /^(?:(["'])|&(quot|apos);|&#(?:[xX]0*(22|27)|0*(34|39));?)/i.exec(text.slice(index));
  if (!m) return null;
  const quote = m[1]
    ?? ((/^quot$/i.test(m[2] ?? '') || m[3] === '22' || m[4] === '34') ? '"' : "'");
  return { token: m[0], quote, length: m[0].length };
}

function findNextQuoteToken(text, start) {
  for (let i = start; i < text.length; i++) {
    if (text[i] !== '"' && text[i] !== "'" && text[i] !== '&') continue;
    const token = quoteTokenAt(text, i);
    if (token) return { ...token, index: i, end: i + token.length };
  }
  return null;
}

function findClosingQuoteToken(text, start, quote) {
  let search = start;
  while (search < text.length) {
    const token = findNextQuoteToken(text, search);
    if (!token) return null;
    if (token.quote === quote) return token;
    search = token.end;
  }
  return null;
}

function readQuotedValue(text, start) {
  const open = quoteTokenAt(text, start);
  if (!open) return null;
  const close = findClosingQuoteToken(text, start + open.length, open.quote);
  if (!close) return null;
  const rawBody = text.slice(start + open.length, close.index);
  return {
    value: decodeRefValue(rawBody),
    openToken: open.token,
    closeToken: close.token,
    end: close.end,
  };
}

function findCssFunctionEnd(css, open) {
  let depth = 1;
  for (let i = open + 1; i < css.length; i++) {
    if (css[i] === '"' || css[i] === "'" || css[i] === '&') {
      const token = quoteTokenAt(css, i);
      if (token) {
        const close = findClosingQuoteToken(css, i + token.length, token.quote);
        if (!close) return -1;
        i = close.end - 1;
        continue;
      }
    }
    if (css[i] === '(') depth++;
    else if (css[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function rewriteCssImageSetRefs(text, source, target) {
  const s = normalizeCssFunctionNames(text);
  const scan = maskCssNonCode(s);
  let out = '';
  let last = 0;
  const re = /(?:-webkit-|-moz-)?(?:image-set|image)\s*\(/gi;
  let m;
  while ((m = re.exec(scan))) {
    const start = m.index;
    if (start > 0 && /[\w-]/.test(scan[start - 1])) continue;
    const open = start + m[0].length - 1;
    const end = findCssFunctionEnd(scan, open);
    if (end < 0) break;
    const body = s.slice(open + 1, end);
    const bodyScan = maskCssCommentsOnly(body);
    let bodyOut = '';
    let i = 0;
    while (i < body.length) {
      const q = findNextQuoteToken(bodyScan, i);
      if (!q) {
        bodyOut += body.slice(i);
        break;
      }
      bodyOut += body.slice(i, q.index);
      const close = findClosingQuoteToken(bodyScan, q.end, q.quote);
      if (!close) {
        bodyOut += body.slice(q.index);
        break;
      }
      const inner = body.slice(q.end, close.index);
      if (refMatches(inner, source)) {
        bodyOut += `${q.token}${target}${close.token}`;
      } else {
        bodyOut += body.slice(q.index, close.end);
      }
      i = close.end;
    }
    out += s.slice(last, start) + s.slice(start, open + 1) + bodyOut + s.slice(end, end + 1);
    last = end + 1;
    re.lastIndex = end + 1;
  }
  out += s.slice(last);
  return out;
}

function skipCssTrivia(text, start) {
  let i = start;
  while (i < text.length) {
    if (/\s/.test(text[i])) {
      i++;
      continue;
    }
    if (text[i] === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) return text.length;
      i = end + 2;
      continue;
    }
    break;
  }
  return i;
}

function rewriteImportRefs(text, source, target) {
  const s = normalizeCssFunctionNames(text);
  const scan = maskCssNonCode(s);
  let out = '';
  let last = 0;
  const re = /@import\b/gi;
  let m;
  while ((m = re.exec(scan))) {
    const valueStart = skipCssTrivia(s, m.index + m[0].length);
    const quoted = readQuotedValue(s, valueStart);
    if (!quoted || !refMatches(quoted.value, source)) continue;
    out += s.slice(last, valueStart) + quoted.openToken + target + quoted.closeToken;
    last = quoted.end;
    re.lastIndex = quoted.end;
  }
  out += s.slice(last);
  return out;
}

function rewriteCssUrlRefs(text, source, target) {
  const s = normalizeCssFunctionNames(text);
  const scan = maskCssNonCode(s);
  let out = '';
  let last = 0;
  const re = /url\s*\(/gi;
  let m;
  while ((m = re.exec(scan))) {
    const start = m.index;
    if (start > 0 && /[\w-]/.test(scan[start - 1])) continue;
    const open = start + m[0].length - 1;
    const end = findCssFunctionEnd(scan, open);
    if (end < 0) break;
    const trimmed = s.slice(open + 1, end).trim();
    const quoted = readQuotedValue(trimmed, 0);
    let replacement = s.slice(start, end + 1);
    if (quoted && quoted.end === trimmed.length) {
      if (refMatches(quoted.value, source)) {
        replacement = `url(${quoted.openToken}${target}${quoted.closeToken})`;
      }
    } else if (refMatches(trimmed, source)) {
      replacement = `url(${target})`;
    }
    out += s.slice(last, start) + replacement;
    last = end + 1;
    re.lastIndex = end + 1;
  }
  return out + s.slice(last);
}

function entityDecodeAt(raw, index) {
  if (raw[index] !== '&') return null;
  const match = /^&(?:#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[A-Za-z][A-Za-z0-9]+;)/.exec(raw.slice(index));
  if (!match) return null;
  return { raw: match[0], decoded: decodeHTML(match[0]) };
}

function isAsciiWhitespaceText(text) {
  return /^[\t\n\f\r ]+$/.test(text);
}

export function rewriteWhitespaceList(raw, rewriteToken) {
  let out = '';
  let i = 0;
  let tokenStart = -1;
  const flush = (end) => {
    if (tokenStart < 0) return;
    const token = raw.slice(tokenStart, end);
    out += rewriteToken(token);
    tokenStart = -1;
  };
  while (i < raw.length) {
    let separatorLength = 0;
    if (/[\t\n\f\r ]/.test(raw[i])) {
      separatorLength = 1;
    } else {
      const entity = entityDecodeAt(raw, i);
      if (entity && isAsciiWhitespaceText(entity.decoded)) separatorLength = entity.raw.length;
    }
    if (separatorLength) {
      flush(i);
      out += raw.slice(i, i + separatorLength);
      i += separatorLength;
    } else {
      if (tokenStart < 0) tokenStart = i;
      i++;
    }
  }
  flush(raw.length);
  return out;
}

export function rewriteSrcsetValue(raw, rewriteToken) {
  let out = '';
  let i = 0;
  let expectUrl = true;
  while (i < raw.length) {
    const entity = entityDecodeAt(raw, i);
    const decoded = entity ? entity.decoded : raw[i];
    const length = entity ? entity.raw.length : 1;
    if (isAsciiWhitespaceText(decoded)) {
      out += raw.slice(i, i + length);
      i += length;
      continue;
    }
    if (decoded === ',') {
      out += raw.slice(i, i + length);
      i += length;
      expectUrl = true;
      continue;
    }
    if (!expectUrl) {
      out += raw.slice(i, i + length);
      i += length;
      continue;
    }
    const start = i;
    let prefix = '';
    let probe = i;
    while (probe < raw.length && prefix.length < 5) {
      const nextEntity = entityDecodeAt(raw, probe);
      const nextDecoded = nextEntity ? nextEntity.decoded : raw[probe];
      if (isAsciiWhitespaceText(nextDecoded) || nextDecoded === ',') break;
      prefix += nextDecoded;
      probe += nextEntity ? nextEntity.raw.length : 1;
    }
    const isData = /^data:/i.test(prefix);
    while (i < raw.length) {
      const nextEntity = entityDecodeAt(raw, i);
      const nextDecoded = nextEntity ? nextEntity.decoded : raw[i];
      if (isAsciiWhitespaceText(nextDecoded) || (!isData && nextDecoded === ',')) break;
      i += nextEntity ? nextEntity.raw.length : 1;
    }
    const token = raw.slice(start, i);
    out += rewriteToken(token);
    expectUrl = false;
  }
  return out;
}

function findHtmlTagEnd(text, start) {
  let quote = null;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') return i;
  }
  return -1;
}

function findHtmlCommentEnd(text, start) {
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

function maskProtectedMarkup(text, { protectStyle = false } = {}) {
  const s = String(text);
  const saved = [];
  let out = '';
  let i = 0;
  let sentinel = '\uE000';
  while (s.includes(sentinel)) sentinel += '\uE000';
  const protect = (part) => {
    const token = `${sentinel}${saved.length}\uE001`;
    saved.push(part);
    out += token;
  };
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      out += s.slice(i);
      break;
    }
    out += s.slice(i, lt);
    if (s.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(s, lt);
      const stop = end < 0 ? s.length : end;
      protect(s.slice(lt, stop));
      i = stop;
      continue;
    }
    const tagPattern = protectStyle
      ? /^<(script|style|textarea|title|xmp)(?=[\s/>])/i
      : /^<(script|textarea|title|xmp)(?=[\s/>])/i;
    const tagMatch = tagPattern.exec(s.slice(lt));
    if (tagMatch) {
      const tagEnd = findHtmlTagEnd(s, lt);
      if (tagEnd < 0) {
        out += s.slice(lt);
        break;
      }
      const openTag = s.slice(lt, tagEnd + 1);
      out += openTag;
      i = tagEnd + 1;
      if (/\/\s*>$/.test(openTag)) continue;
      const tag = tagMatch[1].toLowerCase();
      const closeRe = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = s.slice(i);
      const close = closeRe.exec(rest);
      if (!close) {
        protect(rest);
        break;
      }
      protect(rest.slice(0, close.index));
      out += close[0];
      i += close.index + close[0].length;
      continue;
    }
    out += '<';
    i = lt + 1;
  }
  return {
    text: out,
    restore: (result) => result.replace(
      new RegExp(`${sentinel}(\\d+)\\uE001`, 'g'),
      (_m, n) => saved[Number(n)] ?? '',
    ),
  };
}

function decodeHtmlWithOffsets(raw) {
  const s = String(raw);
  let decoded = '';
  const starts = [];
  const ends = [];
  let i = 0;
  while (i < s.length) {
    const entity = entityDecodeAt(s, i);
    const piece = entity ? entity.decoded : s[i];
    const rawEnd = entity ? i + entity.raw.length : i + 1;
    for (let k = 0; k < piece.length; k++) {
      starts.push(i);
      ends.push(rawEnd);
    }
    decoded += piece;
    i = rawEnd;
  }
  return { decoded, starts, ends };
}

function styleAttrRanges(tag) {
  const ranges = [];
  const s = String(tag);
  let i = 1;
  while (i < s.length && !/[\s/>]/.test(s[i])) i++;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length || s[i] === '>' || s[i] === '/') break;
    const attrStart = i;
    while (i < s.length && !/[\s=/>]/.test(s[i])) i++;
    const attrName = s.slice(attrStart, i).toLowerCase();
    while (i < s.length && /\s/.test(s[i])) i++;
    let valueStart = -1;
    let valueEnd = -1;
    if (s[i] === '=') {
      i++;
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s[i] === '"' || s[i] === "'") {
        const quote = s[i++];
        valueStart = i;
        while (i < s.length && s[i] !== quote) i++;
        valueEnd = i;
        if (s[i] === quote) i++;
      } else {
        valueStart = i;
        while (i < s.length && !/[\s>]/.test(s[i])) i++;
        valueEnd = i;
      }
    }
    if (valueStart >= 0) {
      const { decoded, starts, ends } = decodeHtmlWithOffsets(s.slice(valueStart, valueEnd));
      for (const range of getCssValueRanges(attrName, decoded)) {
        const start = starts[range.start];
        const end = ends[range.end - 1];
        if (start == null || end == null) continue;
        ranges.push({
          valueStart: valueStart + start,
          valueEnd: valueStart + end,
        });
      }
    }
  }
  return ranges;
}

function maskCssHtmlContexts(text) {
  const s = String(text);
  const saved = [];
  let sentinel = '\uE000';
  while (s.includes(sentinel)) sentinel += '\uE000';
  const protect = (part) => {
    if (!part) return '';
    const token = `${sentinel}${saved.length}\uE001`;
    saved.push(part);
    return token;
  };
  let out = '';
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      out += protect(s.slice(i));
      break;
    }
    if (lt > i) out += protect(s.slice(i, lt));
    if (s.startsWith('<!--', lt)) {
      const end = findHtmlCommentEnd(s, lt);
      const stop = end < 0 ? s.length : end;
      out += protect(s.slice(lt, stop));
      i = stop;
      continue;
    }
    if (!/^<[A-Za-z!/?]/.test(s.slice(lt, lt + 2))) {
      out += protect('<');
      i = lt + 1;
      continue;
    }
    const end = findHtmlTagEnd(s, lt);
    if (end < 0) {
      out += protect(s.slice(lt));
      break;
    }
    const tag = s.slice(lt, end + 1);
    const nameMatch = /^<\s*\/?\s*([A-Za-z][\w:.-]*)/.exec(tag);
    const local = nameMatch ? nameMatch[1].toLowerCase().replace(/^.*:/, '') : '';
    const isClosing = /^<\//.test(tag);
    if (local === 'style') {
      out += protect(tag);
      i = end + 1;
      if (isClosing || /\/\s*>$/.test(tag)) continue;
      const rest = s.slice(i);
      const close = /<\/style(?=[\s/>])[^>]*>/i.exec(rest);
      if (!close) {
        out += rest;
        break;
      }
      out += rest.slice(0, close.index);
      out += protect(close[0]);
      i += close.index + close[0].length;
      continue;
    }
    if (['script', 'textarea', 'title', 'xmp'].includes(local)) {
      out += protect(tag);
      i = end + 1;
      if (isClosing || /\/\s*>$/.test(tag)) continue;
      const rest = s.slice(i);
      const close = new RegExp(`</${local}(?=[\\s/>])[^>]*>`, 'i').exec(rest);
      if (!close) {
        out += protect(rest);
        break;
      }
      out += protect(rest.slice(0, close.index));
      out += protect(close[0]);
      i += close.index + close[0].length;
      continue;
    }
    const ranges = styleAttrRanges(tag);
    if (!ranges.length) {
      out += protect(tag);
    } else {
      let pos = 0;
      for (const range of ranges) {
        out += protect(tag.slice(pos, range.valueStart));
        out += tag.slice(range.valueStart, range.valueEnd);
        pos = range.valueEnd;
      }
      out += protect(tag.slice(pos));
    }
    i = end + 1;
  }
  return {
    text: out,
    restore: (result) => result.replace(
      new RegExp(`${sentinel}(\\d+)\\uE001`, 'g'),
      (_m, n) => saved[Number(n)] ?? '',
    ),
  };
}

function rewriteTagAttributes(tag, attrPattern, replacer) {
  const s = String(tag);
  let out = '';
  let i = 1;
  while (i < s.length && !/[\s/>]/.test(s[i])) i++;
  out += s.slice(0, i);
  while (i < s.length) {
    const spaceStart = i;
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length || s[i] === '>' || s[i] === '/') {
      out += s.slice(spaceStart, i);
      break;
    }
    const attrStart = i;
    while (i < s.length && !/[\s=/>]/.test(s[i])) i++;
    const attrName = s.slice(attrStart, i).toLowerCase();
    while (i < s.length && /\s/.test(s[i])) i++;
    if (s[i] === '=') {
      i++;
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s[i] === '"' || s[i] === "'") {
        const quote = s[i++];
        while (i < s.length && s[i] !== quote) i++;
        if (s[i] === quote) i++;
      } else {
        while (i < s.length && !/[\s>]/.test(s[i])) i++;
      }
    }
    const attrSlice = s.slice(attrStart, i);
    out += s.slice(spaceStart, attrStart)
      + (URL_ATTR_SET.has(attrName) ? attrSlice.replace(attrPattern, replacer) : attrSlice);
  }
  out += s.slice(i);
  return out;
}

function rewriteHtmlTags(text, attrPattern, replacer) {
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
    if (!/^<[A-Za-z!/?]/.test(s.slice(lt, lt + 2))) {
      out += '<';
      i = lt + 1;
      continue;
    }
    const end = findHtmlTagEnd(s, lt);
    if (end < 0) {
      out += s.slice(lt);
      break;
    }
    out += rewriteTagAttributes(s.slice(lt, end + 1), attrPattern, replacer);
    i = end + 1;
  }
  return out;
}

function rewriteJsonAssetRefs(input, source, target) {
  const rewriteToken = (token) => (refMatches(token, source) ? target : token);
  const rewriteString = (value, key) => {
    const name = String(key).toLowerCase();
    if (!isJsonResourceKey(key)) return value;
    if (name === 'ping') return rewriteWhitespaceList(value, rewriteToken);
    if (name === 'srcset' || name === 'imagesrcset') return rewriteSrcsetValue(value, rewriteToken);
    let next = value;
    const ranges = getCssValueRanges(key, next);
    if (ranges.length) {
      let out = '';
      let last = 0;
      for (const range of ranges) {
        let part = next.slice(range.start, range.end);
        part = rewriteCssUrlRefs(part, source, target);
        part = rewriteImportRefs(part, source, target);
        part = rewriteCssImageSetRefs(part, source, target);
        out += next.slice(last, range.start) + part;
        last = range.end;
      }
      next = out + next.slice(last);
    }
    return next === value && refMatches(next, source) ? target : next;
  };
  let i = 0;
  const skipWs = () => {
    while (i < input.length && /\s/.test(input[i])) i++;
  };
  const parseString = () => {
    const start = i;
    i++;
    while (i < input.length) {
      if (input[i] === '\\') {
        i += 2;
        continue;
      }
      if (input[i] === '"') {
        i++;
        break;
      }
      i++;
    }
    const raw = input.slice(start, i);
    return { raw, value: JSON.parse(raw) };
  };
  const parseValue = (key = '') => {
    skipWs();
    if (input[i] === '"') {
      const token = parseString();
      const next = rewriteString(token.value, key);
      return next === token.value ? token.raw : JSON.stringify(next);
    }
    if (input[i] === '[') {
      i++;
      let out = '[';
      let last = i;
      skipWs();
      if (input[i] === ']') {
        i++;
        return `${out}${input.slice(last, i)}`;
      }
      while (i < input.length) {
        out += input.slice(last, i);
        out += parseValue(key);
        last = i;
        skipWs();
        if (input[i] === ',') {
          i++;
          out += input.slice(last, i);
          last = i;
          skipWs();
          continue;
        }
        if (input[i] === ']') {
          i++;
          out += input.slice(last, i);
          return out;
        }
        return out + input.slice(last);
      }
      return out + input.slice(last);
    }
    if (input[i] === '{') {
      i++;
      let out = '{';
      let last = i;
      skipWs();
      if (input[i] === '}') {
        i++;
        return `${out}${input.slice(last, i)}`;
      }
      while (i < input.length) {
        out += input.slice(last, i);
        skipWs();
        const keyToken = parseString();
        out += keyToken.raw;
        last = i;
        skipWs();
        if (input[i] === ':') {
          i++;
          out += input.slice(last, i);
          last = i;
        }
        skipWs();
        out += input.slice(last, i);
        out += parseValue(keyToken.value);
        last = i;
        skipWs();
        if (input[i] === ',') {
          i++;
          out += input.slice(last, i);
          last = i;
          skipWs();
          continue;
        }
        if (input[i] === '}') {
          i++;
          out += input.slice(last, i);
          return out;
        }
        return out + input.slice(last);
      }
      return out + input.slice(last);
    }
    const start = i;
    while (i < input.length && !/[\s,\]}]/.test(input[i])) i++;
    return input.slice(start, i);
  };
  skipWs();
  const start = i;
  const rewritten = parseValue('');
  return `${input.slice(0, start)}${rewritten}${input.slice(i)}`;
}

export function rewriteAssetRefs(text, name, target) {
  const source = `assets/${name}`;
  const input = String(text);
  const isJsonInput = /^\s*[{[]/.test(input);
  const rewriteToken = (token) => (refMatches(token, source) ? target : token);
  const replaceUrlList = (raw) => rewriteWhitespaceList(raw, rewriteToken);
  const replaceSrcset = (raw) => rewriteSrcsetValue(raw, rewriteToken);
  const attrPattern = new RegExp(
    `(\\b(${URL_ATTRS})\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|(&#39;|&#x27;|&quot;|&#34;)([\\s\\S]*?)\\5|([^\\s>]+))`,
    'gi',
  );
  const rewriteAttrValue = (attr, raw) => {
    const attrName = attr.toLowerCase();
    if (attrName === 'ping') return replaceUrlList(raw);
    if (attrName === 'srcset' || attrName === 'imagesrcset') return replaceSrcset(raw);
    return refMatches(raw, source) ? target : raw;
  };
  const attrReplacer = (full, prefix, attr, dq, sq, eq, eqValue, unquoted) => {
    const raw = dq ?? sq ?? eqValue ?? unquoted ?? '';
    const next = rewriteAttrValue(attr, raw);
    if (next === raw) return full;
    const isSrcset = /^(?:srcset|imagesrcset)$/i.test(attr);
    if (dq != null) return `${isSrcset ? `${attr}=` : prefix}"${next}"`;
    if (sq != null) return `${isSrcset ? `${attr}=` : prefix}'${next}'`;
    if (eq != null) return `${isSrcset ? `${attr}=` : prefix}${eq}${next}${eq}`;
    return `${isSrcset ? `${attr}=` : prefix}${next}`;
  };
  if (isJsonInput) return rewriteJsonAssetRefs(input, source, target);
  if (/^\s*"(?:\\.|[^"])*"\s*:\s*"(?:\\.|[^"])*"\s*$/.test(input)) {
    const wrapped = rewriteJsonAssetRefs(`{${input}}`, source, target);
    return wrapped.slice(1, -1);
  }
  if (!input.includes('<') && /\b(?:src|href|poster|data|xlink:href|background|action|formaction|ping|srcset|imagesrcset)\s*=/i.test(input)) {
    return input.replace(attrPattern, attrReplacer);
  }
  if (!input.includes('<')) {
    let out = input;
    out = rewriteCssUrlRefs(out, source, target);
    out = rewriteImportRefs(out, source, target);
    out = rewriteCssImageSetRefs(out, source, target);
    return out;
  }
  const cssContexts = maskCssHtmlContexts(input);
  let out = cssContexts.text;
  out = rewriteCssUrlRefs(out, source, target);
  out = rewriteImportRefs(out, source, target);
  out = rewriteCssImageSetRefs(out, source, target);
  out = cssContexts.restore(out);
  const protectedMarkup = maskProtectedMarkup(out);
  out = protectedMarkup.text;
  const protectedStyle = maskProtectedMarkup(out, { protectStyle: true });
  out = protectedStyle.text;
  out = rewriteHtmlTags(out, attrPattern, attrReplacer);
  out = protectedStyle.restore(out);
  return protectedMarkup.restore(out);
}
