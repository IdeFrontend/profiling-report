// Rewrite asset references in shipped design files.
//
// index.html keeps the stock export's quoting: single-quoted url() values are
// entity-escaped (`url(&#39;assets/x.png&#39;)`), while arkUIDSL.json stores plain
// JSON strings. The HTML parser accepts extra whitespace, mixed case, and
// entity-encoded quotes, so match attribute syntax rather than literal spellings.
import { decodeHTML } from 'entities';

const URL_ATTRS = 'src|href|poster|data|xlink:href|background|action|formaction';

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
  const s = String(text);
  let out = '';
  let last = 0;
  const re = /(?:-webkit-|-moz-)?(?:image-set|image)\s*\(/gi;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index;
    if (start > 0 && /[\w-]/.test(s[start - 1])) continue;
    const open = start + m[0].length - 1;
    const end = findCssFunctionEnd(s, open);
    if (end < 0) break;
    const body = s.slice(open + 1, end);
    let bodyOut = '';
    let i = 0;
    while (i < body.length) {
      const q = findNextQuoteToken(body, i);
      if (!q) {
        bodyOut += body.slice(i);
        break;
      }
      bodyOut += body.slice(i, q.index);
      const close = findClosingQuoteToken(body, q.end, q.quote);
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
  let out = '';
  let last = 0;
  const re = /@import\b/gi;
  let m;
  while ((m = re.exec(text))) {
    const valueStart = skipCssTrivia(text, m.index + m[0].length);
    const quoted = readQuotedValue(text, valueStart);
    if (!quoted || !refMatches(quoted.value, source)) continue;
    out += text.slice(last, valueStart) + quoted.openToken + target + quoted.closeToken;
    last = quoted.end;
    re.lastIndex = quoted.end;
  }
  out += text.slice(last);
  return out;
}

function rewriteCssUrlRefs(text, source, target) {
  const s = String(text);
  let out = '';
  let last = 0;
  const re = /url\s*\(/gi;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index;
    if (start > 0 && /[\w-]/.test(s[start - 1])) continue;
    const open = start + m[0].length - 1;
    const end = findCssFunctionEnd(s, open);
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

export function rewriteAssetRefs(text, name, target) {
  const source = `assets/${name}`;
  let out = String(text);

  out = rewriteCssUrlRefs(out, source, target);

  out = rewriteImportRefs(out, source, target);

  const attrPattern = new RegExp(
    `(\\b(?:${URL_ATTRS})\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|(&#39;|&#x27;|&quot;|&#34;)([\\s\\S]*?)\\4|([^\\s>]+))`,
    'gi',
  );
  out = out.replace(attrPattern, (full, prefix, dq, sq, eq, eqValue, unquoted) => {
    const raw = dq ?? sq ?? eqValue ?? unquoted ?? '';
    if (!refMatches(raw, source)) return full;
    if (dq != null) return `${prefix}"${target}"`;
    if (sq != null) return `${prefix}'${target}'`;
    if (eq != null) return `${prefix}${eq}${target}${eq}`;
    return `${prefix}${target}`;
  });

  out = out.replace(
    /("(?:src|href|poster|data|xlink:href|background|action|formaction)"\s*:\s*)("([^"]*)")/gi,
    (full, prefix, raw, value) => (refMatches(value, source) ? `${prefix}"${target}"` : full),
  );

  out = out.replace(/\b(srcset|imagesrcset)\s*=\s*(["'])([\s\S]*?)\2/gi,
    (full, attr, quote, value) => {
      const next = value.replace(/(^|,|&#(?:0*44|x0*2c);|&comma;)(\s*)([^\s,]+)/gi,
        (match, sep, space, token) => (
          refMatches(token, source) ? `${sep}${space}${target}` : match
        ));
      return next === value ? full : `${attr}=${quote}${next}${quote}`;
    });
  out = rewriteCssImageSetRefs(out, source, target);
  return out;
}
