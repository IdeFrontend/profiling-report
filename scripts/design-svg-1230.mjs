#!/usr/bin/env node
// Deterministic standalone SVG synthesizer for 1230 PNG assets.
// Parses one wrong-default-html-export node subtree (absolute DOM + CSS) and
// returns { svg, reason }. Unsupported input returns svg: null with a reason.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { decodeHTML } from 'entities';
import sharp from 'sharp';

// 4009605770af.png (MemoryLoadAnalysisOptimization 963_114886) is a rasterized
// copy of the real archive vector 890_230.svg (245x185). Layout box stays 244x184.
export const ARCHIVE_PNG_SVG_ALIASES = {
  '4009605770af': {
    archivePath: 'LightTheme_Baseline/wrong-default-html-export/assets/890_230.svg',
    layoutWidth: 244,
    layoutHeight: 184,
  },
};

// Trace archive geometry when wrong-default CSS cannot represent the visible node.
export const TRACE_FALLBACK_PNG_HASHES = new Set([
  '08c831ad891e', '0fe2e314f700', '1260ff6caff5', '1dbeef060a64',
  '2240e319c3cb', '2532e9b4ba43', '2a2fb8564b98', '39fc5f1152c4',
  '4c357e636078', '4e51822180bd', '59187b8b14b9', '6cc1e0e6e626',
  '72bd4f16df4b', '81a924c98395', 'abd3ea8ef6d7', 'bba61aa97b44',
  'ca119e2a963d', 'db54f1cbb4ed', 'dd71c35ea5ae', 'ede87d87831c',
  'f9a4784fd323', 'fc5c0e66c4b9', '7650dff80be7',
]);

const ALLOWED_PROPS = new Set([
  'position', 'left', 'top', 'width', 'height', 'background-color', 'background-image',
  'background-size', 'border-radius', 'border-top', 'border-right', 'border-bottom',
  'background-repeat', 'background-position', 'backdrop-filter',
  'border-left', 'opacity', 'transform', 'filter', 'box-shadow',
  'color', 'font-size', 'font-weight', 'font-family', 'line-height', 'text-align',
]);

const num = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
};

const fmt = (value) => {
  const n = num(value);
  if (n === null) return '0';
  return String(n);
};

const px = (value) => {
  if (typeof value !== 'string') return null;
  const m = /^(-?[\d.]+(?:e[-+]?\d+)?)px$/i.exec(value.trim());
  return m ? num(m[1]) : null;
};

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function xmlEscapeText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\]\]>/g, ']]&gt;');
}

export function parseColor(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value || value === 'unset' || value === 'initial' || value === 'transparent' || value === 'none') {
    return null;
  }
  if (value === 'white') return { r: 255, g: 255, b: 255, a: 1 };
  if (value === 'black') return { r: 0, g: 0, b: 0, a: 1 };
  const hex = /^#([0-9a-f]{3,8})$/.exec(value);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }
  const fn = /^rgba?\(([^)]*)\)$/.exec(value);
  if (!fn) return null;
  const parts = fn[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) return null;
  const a = parts.length >= 4 && Number.isFinite(parts[3]) ? Math.min(1, Math.max(0, parts[3])) : 1;
  return {
    r: Math.min(255, Math.max(0, parts[0])),
    g: Math.min(255, Math.max(0, parts[1])),
    b: Math.min(255, Math.max(0, parts[2])),
    a,
  };
}

function colorAttr(color, prop) {
  if (!color) return '';
  const opacityProp = prop === 'stop-color' ? 'stop-opacity' : `${prop}-opacity`;
  return ` ${prop}="rgb(${fmt(color.r)} ${fmt(color.g)} ${fmt(color.b)})"${color.a < 1 ? ` ${opacityProp}="${fmt(color.a)}"` : ''}`;
}

function parseGradientStops(raw) {
  const stops = [];
  for (const part of raw.split(/,(?![^(]*\))/)) {
    const m = /^\s*(rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}|white|black)\s*(?:([-\d.]+)%)?\s*$/.exec(part);
    if (!m) return null;
    const color = parseColor(m[1]);
    if (!color) return null;
    stops.push({ color, offset: m[2] == null ? null : Number(m[2]) });
  }
  if (stops.length < 2) return null;
  // CSS: first omitted offset is 0%, last omitted is 100%, middle omitted interpolate.
  if (stops[0].offset == null) stops[0].offset = 0;
  if (stops.at(-1).offset == null) stops.at(-1).offset = 100;
  for (let i = 0; i < stops.length; i++) {
    if (stops[i].offset != null) continue;
    const prev = i - 1;
    let next = i + 1;
    while (next < stops.length && stops[next].offset == null) next++;
    const span = next - prev;
    stops[i].offset = stops[prev].offset + ((stops[next].offset - stops[prev].offset) * (i - prev)) / span;
  }
  return stops.map((s) => ({ color: s.color, offset: Math.min(100, Math.max(0, s.offset)) }));
}

function parseShadowList(raw) {
  const list = [];
  for (const part of String(raw).split(/,(?![^(]*\))/)) {
    const text = part.trim();
    if (!text) continue;
    const inset = /\binset\b/.test(text);
    const clean = text.replace(/\binset\b/g, '').trim();
    const colorMatch = /(rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}|white|black)/.exec(clean);
    if (!colorMatch) return null;
    const color = parseColor(colorMatch[1]);
    if (!color) return null;
    const rest = clean.replace(colorMatch[0], '').trim().split(/\s+/);
    const nums = rest.map(px);
    if (nums.length < 2 || nums.length > 4 || nums.some((n) => n === null)) return null;
    const [offsetX, offsetY, blur = 0, spread = 0] = nums;
    list.push({ inset, offsetX, offsetY, blur, spread, color });
  }
  return list;
}

function parseBorder(raw) {
  if (!raw) return null;
  const m = /^\s*([\d.]+)px\s+(solid|dashed|dotted|none)\s+(.+?)\s*$/.exec(raw);
  if (!m) return null;
  const width = Number(m[1]);
  const style = m[2];
  const color = parseColor(m[3]);
  if (!Number.isFinite(width) || (style !== 'none' && !color)) return null;
  return { width, style: style === 'none' ? 'solid' : style, color };
}

function parseRadius(raw) {
  if (!raw) return [0, 0, 0, 0];
  const parts = raw.trim().split(/\s+/);
  if (parts.some((p) => p.includes('%'))) return null;
  const nums = parts.map(px);
  if (nums.some((n) => n === null) || nums.length < 1 || nums.length > 4) return null;
  if (nums.length === 1) return [nums[0], nums[0], nums[0], nums[0]];
  if (nums.length === 2) return [nums[0], nums[1], nums[0], nums[1]];
  if (nums.length === 3) return [nums[0], nums[1], nums[2], nums[1]];
  return nums;
}

function indexDslStyles(dsl) {
  const styles = new Map();
  const walk = (value) => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (typeof value.key === 'string' && value.style) styles.set(value.key, value.style);
    for (const item of Object.values(value)) walk(item);
  };
  walk(dsl);
  return styles;
}

function dslNodeKey(className) {
  const match = /^node-(\d+)-(\d+)$/.exec(String(className));
  return match ? `${match[1]}:${match[2]}` : null;
}

function dslColor(raw, opacity = 1) {
  if (!raw || raw.type !== 'color') return null;
  const r = Number(raw.red);
  const g = Number(raw.green);
  const b = Number(raw.blue);
  const alpha = raw.alpha == null ? 1 : Number(raw.alpha);
  if (![r, g, b, alpha].every(Number.isFinite)) return null;
  return {
    r: Math.min(255, Math.max(0, r)),
    g: Math.min(255, Math.max(0, g)),
    b: Math.min(255, Math.max(0, b)),
    a: Math.min(1, Math.max(0, alpha * opacity)),
  };
}

function dslGradientStops(background) {
  if (!Array.isArray(background?.gradient_range) || background.gradient_range.length < 2) return null;
  const opacity = background.opacity == null ? 1 : Number(background.opacity);
  if (!Number.isFinite(opacity)) return null;
  const ranges = [...background.gradient_range].sort((a, b) => Number(a?.ratio ?? 0) - Number(b?.ratio ?? 0));
  const stops = [];
  for (const range of ranges) {
    const color = dslColor(range?.color, opacity);
    const ratio = Number(range?.ratio);
    if (!color || !Number.isFinite(ratio)) return null;
    stops.push({ color, offset: Math.min(100, Math.max(0, ratio * 100)) });
  }
  return stops;
}

function dslPoint(value) {
  if (!Array.isArray(value) || value.length < 2) return null;
  const x = Number(value[0]);
  const y = Number(value[1]);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

export function parseCssRules(css) {
  const rules = new Map();
  const text = String(css).replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /\.(node-[A-Za-z0-9_-]+)\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(text))) {
    const props = rules.get(m[1]) ?? {};
    for (const decl of m[2].split(';')) {
      const idx = decl.indexOf(':');
      if (idx < 0) continue;
      const key = decl.slice(0, idx).trim().toLowerCase();
      const value = decl.slice(idx + 1).trim();
      if (key) props[key] = value;
    }
    rules.set(m[1], props);
  }
  return rules;
}

function tagEnd(html, start) {
  let quote = null;
  for (let i = start + 1; i < html.length; i++) {
    const c = html[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      return i;
    }
  }
  return -1;
}

function classTokens(openTag) {
  const m = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(openTag);
  return m ? (m[1] ?? m[2] ?? '').split(/\s+/).filter(Boolean) : [];
}

export function extractNodeTree(html, nodeId) {
  const rootClass = `node-${String(nodeId).replace('_', '-')}`;
  const raw = String(html);
  let start = -1;
  let bodyStart = -1;
  for (let i = raw.indexOf('<'); i >= 0; i = raw.indexOf('<', i + 1)) {
    if (raw.startsWith('<!--', i)) {
      const end = raw.indexOf('-->', i + 4);
      if (end < 0) break;
      i = end + 2;
      continue;
    }
    if (raw[i + 1] === '/' || raw[i + 1] === '!' || raw[i + 1] === '?') continue;
    const end = tagEnd(raw, i);
    if (end < 0) break;
    const tag = raw.slice(i, end + 1);
    if (!classTokens(tag).includes(rootClass)) {
      i = end;
      continue;
    }
    if (/^<p\b/i.test(tag)) {
      const close = /<\/p\s*>/i.exec(raw.slice(end + 1));
      if (!close) return { error: 'unclosed text node' };
      const content = raw.slice(end + 1, end + 1 + close.index);
      if (/<[^>]+>/.test(content.replace(/<br\s*\/?>/gi, ''))) {
        return { error: 'unsupported markup in text node' };
      }
      const text = decodeHTML(content.replace(/<br\s*\/?>/gi, ' ')).replace(/\s+/g, ' ').trim();
      return { tree: { className: rootClass, kind: 'text', text, children: [] } };
    }
    if (!/^<div\b/i.test(tag)) {
      return { error: `root tag is not div: ${tag.slice(0, 40)}` };
    }
    start = i;
    bodyStart = end + 1;
    break;
  }
  if (start < 0) return { error: 'missing node' };

  const root = { className: rootClass, kind: 'div', children: [] };
  const stack = [root];
  let i = bodyStart;
  const textBetween = (from, to) => raw.slice(from, to).trim();
  while (i < raw.length && stack.length) {
    const lt = raw.indexOf('<', i);
    if (lt < 0) break;
    if (textBetween(i, lt)) return { error: 'subtree contains text' };
    if (raw.startsWith('<!--', lt)) {
      const end = raw.indexOf('-->', lt + 4);
      if (end < 0) return { error: 'unterminated comment' };
      i = end + 3;
      continue;
    }
    const end = tagEnd(raw, lt);
    if (end < 0) return { error: 'unterminated tag' };
    const tagText = raw.slice(lt, end + 1);
    if (tagText.startsWith('</')) {
      const closeName = /^<\/([A-Za-z][\w:-]*)/.exec(tagText)?.[1]?.toLowerCase();
      if (closeName !== 'div') return { error: `unsupported closing tag: ${closeName ?? tagText.slice(0, 20)}` };
      stack.pop();
      i = end + 1;
      continue;
    }
    const name = /^<([A-Za-z][\w:-]*)/.exec(tagText)?.[1]?.toLowerCase();
    if (!name) {
      i = end + 1;
      continue;
    }
    if (name === 'br') {
      i = end + 1;
      continue;
    }
    if (name === 'p') {
      const classes = classTokens(tagText);
      const nodeClass = classes.find((c) => /^node-[A-Za-z0-9_-]+$/.test(c));
      if (!nodeClass) return { error: 'p without node class' };
      if (/\/>$/.test(tagText)) {
        stack[stack.length - 1].children.push({ className: nodeClass, kind: 'text', text: '', children: [] });
        i = end + 1;
        continue;
      }
      const close = /<\/p\s*>/i.exec(raw.slice(end + 1));
      if (!close) return { error: 'unclosed text node' };
      const contentStart = end + 1;
      const contentEnd = contentStart + close.index;
      const content = raw.slice(contentStart, contentEnd);
      if (/<[^>]+>/.test(content.replace(/<br\s*\/?>/gi, ''))) {
        return { error: 'unsupported markup in text node' };
      }
      const text = decodeHTML(content.replace(/<br\s*\/?>/gi, ' ')).replace(/\s+/g, ' ').trim();
      stack[stack.length - 1].children.push({ className: nodeClass, kind: 'text', text, children: [] });
      i = contentEnd + close[0].length;
      continue;
    }
    if (name !== 'div') {
      return { error: `unsupported tag: ${name}` };
    }
    const classes = classTokens(tagText);
    const nodeClass = classes.find((c) => /^node-[A-Za-z0-9_-]+$/.test(c));
    if (!nodeClass) return { error: 'div without node class' };
    const selfClosing = /\/>$/.test(tagText);
    const node = { className: nodeClass, kind: 'div', children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
    i = end + 1;
  }
  if (stack.length) return { error: 'unclosed node subtree' };
  return { tree: root };
}

function parseNodeProps(node, rules, dslStyles) {
  const props = rules.get(node.className);
  if (!props) return { error: `missing CSS rule for ${node.className}` };
  for (const key of Object.keys(props)) {
    if (!ALLOWED_PROPS.has(key)) return { error: `unsupported CSS property: ${key}` };
  }
  if (props.position && props.position !== 'absolute') {
    return { error: `unsupported position: ${props.position}` };
  }
  const left = px(props.left);
  const top = px(props.top);
  const width = px(props.width);
  const height = px(props.height);
  if (left === null || top === null || width === null || height === null) {
    return { error: 'non-px box geometry' };
  }
  if (width < 0 || height < 0) return { error: 'negative box size' };
  const radius = parseRadius(props['border-radius']);
  if (!radius) return { error: `unsupported border-radius: ${props['border-radius']}` };
  let opacity = 1;
  if (props.opacity != null) {
    opacity = Number(props.opacity);
    if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
      return { error: `unsupported opacity: ${props.opacity}` };
    }
  }
  let rotate = null;
  if (props.transform != null) {
    const m = /^rotate\((-?[\d.]+)deg\)$/.exec(props.transform.trim());
    if (!m) return { error: `unsupported transform: ${props.transform}` };
    rotate = num(m[1]);
  }
  let blur = null;
  if (props.filter != null) {
    const m = /^blur\(([\d.]+)px\)$/.exec(props.filter.trim());
    if (!m) return { error: `unsupported filter: ${props.filter}` };
    blur = num(m[1]);
  }
  let shadows = [];
  if (props['box-shadow'] != null) {
    shadows = parseShadowList(props['box-shadow']);
    if (!shadows) return { error: `unsupported box-shadow: ${props['box-shadow']}` };
  }
  const borderRaw = {};
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const value = props[`border-${side}`];
    if (value == null) {
      borderRaw[side] = { width: 0, style: 'solid', color: null };
      continue;
    }
    const border = parseBorder(value);
    if (!border) return { error: `unsupported border-${side}: ${value}` };
    if (border.style === 'dotted') return { error: 'unsupported border style: dotted' };
    borderRaw[side] = border;
  }
  const background = parseColor(props['background-color']);
  const bgImage = props['background-image'] ?? null;
  let image = null;
  if (bgImage && bgImage !== 'none') {
    if (/^url\(/.test(bgImage)) {
      const m = /^url\(\s*(['"]?)([^'")]+)\1\s*\)$/.exec(bgImage);
      if (!m) return { error: `unsupported background-image: ${bgImage}` };
      const size = (props['background-size'] ?? '').trim();
      if (size !== 'cover') return { error: `unsupported background-size: ${size || 'default'}` };
      if (props['background-repeat'] && props['background-repeat'] !== 'no-repeat') {
        return { error: `unsupported background-repeat: ${props['background-repeat']}` };
      }
      if (props['background-position'] && !['center', 'center center'].includes(props['background-position'])) {
        return { error: `unsupported background-position: ${props['background-position']}` };
      }
      image = { kind: 'url', path: m[2] };
    } else if (/^linear-gradient\(/.test(bgImage) || /^radial-gradient\(/.test(bgImage)) {
      if (props['background-size'] && props['background-size'] !== 'cover') {
        return { error: `unsupported background-size: ${props['background-size']}` };
      }
      image = { kind: 'gradient', raw: bgImage };
    } else {
      return { error: `unsupported background-image: ${bgImage}` };
    }
  }
  let textStyle = null;
  if (node.kind === 'text') {
    const fontSize = px(props['font-size']);
    if (fontSize === null || fontSize <= 0) return { error: 'unsupported font-size' };
    let fontWeight = 400;
    if (props['font-weight'] != null) {
      const fw = props['font-weight'].trim().toLowerCase();
      if (fw === 'normal') fontWeight = 400;
      else if (fw === 'bold') fontWeight = 700;
      else if (/^[1-9]00$/.test(fw)) fontWeight = Number(fw);
      else return { error: `unsupported font-weight: ${props['font-weight']}` };
    }
    const fontFamily = String(props['font-family'] ?? 'sans-serif').replace(/["']/g, '').trim() || 'sans-serif';
    if (/[<>]/.test(fontFamily)) return { error: 'unsupported font-family' };
    const lineHeightRaw = props['line-height'];
    let lineHeight = fontSize * 1.2;
    if (lineHeightRaw != null && lineHeightRaw.trim() !== 'normal') {
      lineHeight = px(lineHeightRaw);
      if (lineHeight === null) return { error: `unsupported line-height: ${lineHeightRaw}` };
    }
    const alignRaw = String(props['text-align'] ?? 'left').trim().toLowerCase();
    const alignMap = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right' };
    if (!(alignRaw in alignMap)) return { error: `unsupported text-align: ${alignRaw}` };
    const textColor = parseColor(props.color) ?? { r: 0, g: 0, b: 0, a: 1 };
    if (props.color != null && !parseColor(props.color) && !['unset', 'initial', 'transparent', 'none'].includes(props.color.trim().toLowerCase())) {
      return { error: `unsupported color: ${props.color}` };
    }
    textStyle = {
      fontSize, fontWeight, fontFamily, lineHeight, textAlign: alignMap[alignRaw], textColor,
    };
  }
  const dslStyle = dslStyles?.get(dslNodeKey(node.className)) ?? null;
  return {
    props: {
      node,
      left, top, width, height, radius, opacity, rotate, blur, shadows,
      borders: borderRaw, background, image, dslStyle, textStyle,
    },
  };
}

function roundedRectPath(x, y, w, h, radii) {
  const max = Math.min(w, h) / 2;
  const [tl0, tr0, br0, bl0] = radii.map((r) => Math.min(Math.max(0, r), max));
  let [tl, tr, br, bl] = [tl0, tr0, br0, bl0];
  // CSS radius scaling when adjacent radii exceed a side length.
  const scaleFor = (sum, limit) => (sum > limit && sum > 0 ? limit / sum : 1);
  const sx = Math.min(scaleFor(tl + tr, w), scaleFor(bl + br, w));
  const sy = Math.min(scaleFor(tl + bl, h), scaleFor(tr + br, h));
  const s = Math.min(sx, sy);
  tl *= s; tr *= s; br *= s; bl *= s;
  const p = [`M${fmt(x + tl)} ${fmt(y)}`];
  p.push(`H${fmt(x + w - tr)}`);
  if (tr) p.push(`A${fmt(tr)} ${fmt(tr)} 0 0 1 ${fmt(x + w)} ${fmt(y + tr)}`);
  p.push(`V${fmt(y + h - br)}`);
  if (br) p.push(`A${fmt(br)} ${fmt(br)} 0 0 1 ${fmt(x + w - br)} ${fmt(y + h)}`);
  p.push(`H${fmt(x + bl)}`);
  if (bl) p.push(`A${fmt(bl)} ${fmt(bl)} 0 0 1 ${fmt(x)} ${fmt(y + h - bl)}`);
  p.push(`V${fmt(y + tl)}`);
  if (tl) p.push(`A${fmt(tl)} ${fmt(tl)} 0 0 1 ${fmt(x + tl)} ${fmt(y)}`);
  p.push('Z');
  return p.join(' ');
}

function parseLinearGradient(raw) {
  const inner = raw.slice('linear-gradient('.length, -1);
  const parts = inner.split(/,(?![^(]*\))/);
  if (!parts.length) return null;
  let angle = 180;
  let stopStart = 0;
  const first = parts[0].trim();
  const angleMatch = /^(-?[\d.]+)deg$/.exec(first);
  if (angleMatch) {
    angle = Number(angleMatch[1]);
    stopStart = 1;
  } else if (first.startsWith('to ')) {
    const dirs = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270 };
    if (!(first in dirs)) return null;
    angle = dirs[first];
    stopStart = 1;
  }
  const stops = parseGradientStops(parts.slice(stopStart).join(','));
  if (!stops) return null;
  return { angle, stops };
}

function parseRadialGradient(raw) {
  const inner = raw.slice('radial-gradient('.length, -1);
  const m = /^\s*ellipse\s+([\d.]+)%\s+([\d.]+)%\s+at\s+([\d.]+)%\s+([\d.]+)%\s*,([\s\S]+)$/.exec(inner);
  if (!m) return null;
  const stops = parseGradientStops(m[5]);
  if (!stops) return null;
  return {
    rxPct: Number(m[1]), ryPct: Number(m[2]),
    cxPct: Number(m[3]), cyPct: Number(m[4]), stops,
  };
}

function findXmlTagEndIn(text, start) {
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

function skipXmlCommentOrCdata(text, index) {
  if (text.startsWith('<!--', index)) {
    const end = text.indexOf('-->', index + 4);
    return end < 0 ? -1 : end + 3;
  }
  if (text.startsWith('<![CDATA[', index)) {
    const end = text.indexOf(']]>', index + 9);
    return end < 0 ? -1 : end + 3;
  }
  return index;
}

function localXmlName(name) {
  const value = String(name);
  const colon = value.lastIndexOf(':');
  return (colon >= 0 ? value.slice(colon + 1) : value).toLowerCase();
}

function findClosingXmlTag(text, from, qualifiedName) {
  let i = from;
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) return -1;
    const skipped = skipXmlCommentOrCdata(text, lt);
    if (skipped !== lt) {
      if (skipped < 0) return -1;
      i = skipped;
      continue;
    }
    if (text[lt + 1] === '?' || text[lt + 1] === '!') {
      const end = findXmlTagEndIn(text, lt);
      if (end < 0) return -1;
      i = end + 1;
      continue;
    }
    const end = findXmlTagEndIn(text, lt);
    if (end < 0) return -1;
    if (text[lt + 1] === '/') {
      const close = /^<\/([^\s/>="']+)\s*>$/.exec(text.slice(lt, end + 1));
      if (close && close[1] === qualifiedName) return end + 1;
    }
    i = end + 1;
  }
  return -1;
}

export const KNOWN_XML_NAMESPACES = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xlink',
  'https://www.w3.org/1999/xlink',
  'http://www.w3.org/XML/1998/namespace',
  'http://www.w3.org/1999/XSL/Transform',
  'http://www.w3.org/1999/xhtml',
]);

export const SVG_ALLOWED_TAGS = new Set([
  'svg', 'g', 'defs', 'desc', 'title', 'symbol', 'use', 'switch', 'a', 'view',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'textpath', 'tref', 'image', 'style', 'clipPath', 'mask',
  'pattern', 'lineargradient', 'radialgradient', 'stop', 'marker', 'mpath',
  'filter', 'feblend', 'fecolormatrix', 'fecomponenttransfer', 'fecomposite',
  'feconvolvematrix', 'fediffuselighting', 'fedisplacementmap', 'fedistantlight',
  'fedropshadow', 'feflood', 'fefunca', 'fefuncb', 'fefuncg', 'fefuncr',
  'fegaussianblur', 'feimage', 'femerge', 'femergenode', 'femorphology',
  'feoffset', 'fepointlight', 'fespecularlighting', 'fespotlight', 'fetile',
  'feturbulence',
].map((name) => name.toLowerCase()));

export const SVG_ALLOWED_ATTRS = new Set([
  'id', 'class', 'style', 'lang', 'tabindex', 'role', 'focusable', 'pointer-events', 'title', 'desc',
  'cursor', 'display', 'visibility', 'overflow', 'opacity', 'color',
  'xml:space', 'xml:lang', 'xmlns', 'xlink:href', 'href', 'version',
  'width', 'height', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'fx', 'fy', 'dx', 'dy', 'd', 'points', 'pathlength', 'transform', 'viewbox',
  'preserveaspectratio', 'fill', 'fill-opacity', 'fill-rule', 'stroke',
  'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'clip-path', 'clip-rule',
  'mask', 'maskunits', 'filter', 'filterunits', 'clippathunits', 'gradientunits',
  'gradienttransform', 'spreadmethod', 'patternunits', 'patterncontentunits',
  'patterntransform', 'marker-start', 'marker-mid', 'marker-end', 'markerwidth',
  'markerheight', 'refx', 'refy', 'orient', 'stop-color', 'stop-opacity', 'offset',
  'flood-color', 'flood-opacity', 'lighting-color', 'color-interpolation-filters',
  'color-interpolation', 'color-rendering', 'shape-rendering', 'text-rendering',
  'image-rendering', 'font-family', 'font-size', 'font-style', 'font-weight',
  'font-variant', 'text-anchor', 'dominant-baseline', 'alignment-baseline',
  'baseline-shift', 'letter-spacing', 'word-spacing', 'text-decoration',
  'writing-mode', 'direction', 'unicode-bidi', 'textlength', 'lengthadjust',
  'startoffset', 'method', 'spacing', 'side', 'in', 'in2', 'result', 'mode',
  'type', 'values', 'operator', 'k1', 'k2', 'k3', 'k4', 'tablevalues', 'slope',
  'intercept', 'amplitude', 'exponent', 'stddeviation', 'edgemode', 'kernelmatrix',
  'kernelunitlength', 'order', 'divisor', 'bias', 'targetx', 'targety', 'radius',
  'surfacescale', 'diffuseconstant', 'specularconstant', 'specularexponent',
  'limitingconeangle', 'pointsatx', 'pointsaty', 'pointsatz', 'preservealpha',
  'xchannelselector', 'ychannelselector', 'scale', 'stitchtiles', 'basefrequency',
  'numoctaves', 'seed', 'tile', 'azimuth', 'elevation', 'z', 'saturation',
  'enable-background', 'vector-effect', 'paint-order', 'mix-blend-mode', 'isolation',
  'customeffect', 'customframe', 'effecttype', 'image-fill-type',
]);

export function isAllowedSvgTag(name) {
  const value = String(name);
  if (value.includes(':')) return false;
  return SVG_ALLOWED_TAGS.has(value.toLowerCase());
}

export function isAllowedSvgAttr(name) {
  const value = String(name).toLowerCase();
  if (/^data-/.test(value) || /^aria-/.test(value)) return true;
  if (/^xmlns(?::|$)/.test(value)) return true;
  if (/^on/.test(value) || value === 'srcdoc') return false;
  return SVG_ALLOWED_ATTRS.has(value);
}

const SVG_ENTITY_SCAN = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':',
  tab: '\t', newline: '\n',
};

function decodeSvgForScan(raw, passes = 3) {
  let value = String(raw);
  for (let pass = 0; pass < passes; pass++) {
    const next = value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      if (entity[0] === '#') {
        const code = entity[1].toLowerCase() === 'x'
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
        return String.fromCodePoint(code);
      }
      return SVG_ENTITY_SCAN[entity.toLowerCase()] ?? match;
    });
    if (next === value) break;
    value = next;
  }
  return value;
}

function hasNonFragmentSvgUrl(value) {
  let unsafe = false;
  String(value).replace(/url\s*\(([^)]*)\)/gi, (_match, rawTarget) => {
    let target = decodeSvgForScan(rawTarget).trim();
    if (target.length >= 2 && (target[0] === '"' || target[0] === "'") && target.at(-1) === target[0]) {
      target = target.slice(1, -1).trim();
    }
    if (!target.startsWith('#')) unsafe = true;
    return '';
  });
  return unsafe;
}

function hasActiveSvgCss(raw) {
  const decoded = decodeSvgForScan(raw);
  if (decoded.includes('\\')) return true;
  const compact = decoded.replace(/\/\*[\s\S]*?\*\//g, ' ').toLowerCase();
  if (/@import|expression\s*\(|behavior\s*:|-moz-binding\s*:|(?:javascript|vbscript|data)\s*:|(?:https?|ftp)\s*:|^\/\/|(?:-webkit-|-moz-)?image(?:-set)?\s*\(/.test(compact)) {
    return true;
  }
  return hasNonFragmentSvgUrl(decoded);
}

function hasUnsafeSvgAttrValue(name, rawValue) {
  const attr = String(name).toLowerCase();
  const decoded = decodeSvgForScan(rawValue);
  if (/^xmlns(?::|$)/.test(attr)) return !KNOWN_XML_NAMESPACES.has(decoded.trim());
  if (decoded.includes('\\')) return true;
  const compact = [...decoded].filter((ch) => {
    const code = ch.charCodeAt(0);
    return code > 0x20 && code !== 0x7f;
  }).join('').toLowerCase();
  if (attr === 'href' || attr === 'xlink:href') {
    if (!compact.startsWith('#')) return true;
  }
  if (/(?:javascript|vbscript|data)\s*:/.test(compact)) return true;
  if (/(?:https?|ftp):\/\/|^\/\//.test(compact)) return true;
  if (/(?:-webkit-|-moz-)?image(?:-set)?\(/.test(compact)) return true;
  if (attr === 'mask') {
    const trimmed = decoded.trim();
    if (trimmed && !/^(?:#|url\(\s*(['"]?)#[^)'"]+\1\s*\)$)/i.test(trimmed)) return true;
  }
  if (attr === 'style' && hasActiveSvgCss(decoded)) return true;
  return hasNonFragmentSvgUrl(decoded);
}

const XML_QNAME_RE = /^[\p{L}_][\p{L}\p{N}\p{M}_.\u00b7-]*(?::[\p{L}_][\p{L}\p{N}\p{M}_.\u00b7-]*)?$/u;
const XML_ENTITY_REF_RE = /^&(?:amp|lt|gt|quot|apos);/;
const XML_CHAR_REF_RE = /^&#(?:(\d+)|x([0-9a-fA-F]+));/;

function hasInvalidXmlAmpersands(value) {
  for (let i = value.indexOf('&'); i >= 0; i = value.indexOf('&', i + 1)) {
    const rest = value.slice(i);
    if (XML_ENTITY_REF_RE.test(rest)) continue;
    const match = XML_CHAR_REF_RE.exec(rest);
    if (!match) return true;
    const code = Number.parseInt(match[1] ?? match[2], match[1] ? 10 : 16);
    if (!Number.isInteger(code) || code === 0 || code > 0x10ffff
      || (code >= 0xd800 && code <= 0xdfff)
      || (code < 0x20 && code !== 0x9 && code !== 0xa && code !== 0xd)
      || code === 0xfffe || code === 0xffff) return true;
  }
  return false;
}

function hasInvalidXmlComment(text, index) {
  if (!text.startsWith('<!--', index)) return false;
  const end = text.indexOf('-->', index + 4);
  if (end < 0) return true;
  const body = text.slice(index + 4, end);
  return body.includes('--') || body.endsWith('-');
}

function hasInvalidXmlChars(value) {
  for (const ch of String(value)) {
    const code = ch.codePointAt(0);
    if (code === 0x9 || code === 0xa || code === 0xd) continue;
    if (code < 0x20 || (code >= 0xd800 && code <= 0xdfff)
      || code === 0xfffe || code === 0xffff) return true;
  }
  return false;
}

function hasInvalidXmlText(value) {
  return value.includes(']]>') || hasInvalidXmlChars(value) || hasInvalidXmlAmpersands(value);
}

function parseSvgTagAttributes(rawTag, start) {
  const attrs = [];
  const seenNames = new Set();
  let i = start;
  while (i < rawTag.length) {
    while (i < rawTag.length && /\s/.test(rawTag[i])) i++;
    if (i >= rawTag.length || rawTag[i] === '>' || rawTag[i] === '/') break;
    const nameStart = i;
    while (i < rawTag.length && !/[\s=/>]/.test(rawTag[i])) i++;
    if (i === nameStart) return null;
    const name = rawTag.slice(nameStart, i);
    if (!XML_QNAME_RE.test(name)) return null;
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) return null;
    seenNames.add(nameKey);
    while (i < rawTag.length && /\s/.test(rawTag[i])) i++;
    if (rawTag[i] !== '=') return null;
    i++;
    while (i < rawTag.length && /\s/.test(rawTag[i])) i++;
    const quote = rawTag[i];
    if (quote !== '"' && quote !== "'") return null;
    const end = rawTag.indexOf(quote, i + 1);
    if (end < 0) return null;
    const value = rawTag.slice(i + 1, end);
    if (value.includes('<') || hasInvalidXmlChars(value) || hasInvalidXmlAmpersands(value)) return null;
    i = end + 1;
    attrs.push({ name, value });
  }
  if (!/^\s*\/?\s*>$/.test(rawTag.slice(i))) return null;
  return attrs;
}

function hasForbiddenChildSvgMarkup(svg) {
  const s = String(svg);
  if (hasInvalidXmlChars(s)) return true;
  const stack = [];
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      if (hasInvalidXmlText(s.slice(i))) return true;
      break;
    }
    if (hasInvalidXmlText(s.slice(i, lt))) return true;
    if (hasInvalidXmlComment(s, lt)) return true;
    const skipped = skipXmlCommentOrCdata(s, lt);
    if (skipped !== lt) {
      if (skipped < 0) return true;
      i = skipped;
      continue;
    }
    if (s[lt + 1] === '?') {
      const end = findXmlTagEndIn(s, lt);
      if (end < 0) return true;
      if (lt !== 0 || !/^<\?\s*xml(?:\s|\?>)/i.test(s.slice(lt, end + 1))) return true;
      i = end + 1;
      continue;
    }
    if (s[lt + 1] === '!') return true;
    const end = findXmlTagEndIn(s, lt);
    if (end < 0) return true;
    if (s[lt + 1] === '/') {
      const closeMatch = /^<\/([^\s/>="']+)\s*>$/.exec(s.slice(lt, end + 1));
      if (!closeMatch) return true;
      if (!stack.length || stack[stack.length - 1] !== closeMatch[1]) return true;
      stack.pop();
      i = end + 1;
      continue;
    }
    const nameMatch = /^<([^\s/>="']+)/.exec(s.slice(lt));
    if (!nameMatch) return true;
    const qualified = nameMatch[1];
    const local = localXmlName(qualified);
    if (local === 'image' || local === 'foreignobject' || local === 'script') return true;
    if (!isAllowedSvgTag(qualified)) return true;
    const rawTag = s.slice(lt, end + 1);
    const attrs = parseSvgTagAttributes(rawTag, nameMatch[0].length);
    if (!attrs) return true;
    for (const attr of attrs) {
      if (attr.value == null || !isAllowedSvgAttr(attr.name)) return true;
      if (hasUnsafeSvgAttrValue(attr.name, attr.value)) return true;
    }
    i = end + 1;
    if (local === 'style' && !/\/\s*>$/.test(rawTag)) {
      const close = findClosingXmlTag(s, i, qualified);
      if (close < 0) return true;
      const closeStart = s.lastIndexOf('<', close - 1);
      if (closeStart < i) return true;
      const body = s.slice(i, closeStart);
      if (body.includes('<') || hasInvalidXmlText(body)) return true;
      const decodedBody = decodeSvgForScan(body, 1);
      if (decodedBody.includes('<') || hasActiveSvgCss(decodedBody)) return true;
      i = close;
      continue;
    }
    if (!/\/\s*>$/.test(rawTag)) stack.push(qualified);
  }
  return stack.length > 0;
}

function collectChildSvgIds(svg) {
  const s = String(svg);
  const ids = new Set();
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    const skipped = skipXmlCommentOrCdata(s, lt);
    if (skipped !== lt) {
      if (skipped < 0) break;
      i = skipped;
      continue;
    }
    const end = findXmlTagEndIn(s, lt);
    if (end < 0) break;
    if (s[lt + 1] === '?' || s[lt + 1] === '!' || s[lt + 1] === '/') {
      i = end + 1;
      continue;
    }
    const rawTag = s.slice(lt, end + 1);
    const nameMatch = /^<([^\s/>="']+)/.exec(rawTag);
    if (!nameMatch) {
      i = end + 1;
      continue;
    }
    const qualified = nameMatch[1];
    const local = localXmlName(qualified);
    const attrs = parseSvgTagAttributes(rawTag, nameMatch[0].length);
    if (attrs) {
      for (const attr of attrs) {
        if (attr.name.toLowerCase() === 'id' && attr.value) ids.add(decodeSvgForScan(attr.value));
      }
    }
    const selfClosing = /\/\s*>$/.test(rawTag);
    i = end + 1;
    if (local === 'style' && !selfClosing) {
      const close = findClosingXmlTag(s, i, qualified);
      if (close < 0) break;
      i = close;
    }
  }
  return ids;
}

function rewriteSvgAttrValue(name, value, prefix) {
  let out = decodeSvgForScan(value);
  if (name.toLowerCase() === 'href' || name.toLowerCase() === 'xlink:href') {
    const trimmed = out.trim();
    if (trimmed.startsWith('#') && trimmed.length > 1) out = `#${prefix}${trimmed.slice(1)}`;
  }
  return out.replace(/(url\s*\(\s*(['"]?)\s*#)([^)'"]+)(\2\s*\))/gi, (_m, open, _quote, id, close) => `${open}${prefix}${id}${close}`);
}

function rewriteSvgStartTag(rawTag, nameLength, prefix) {
  let out = rawTag.slice(0, nameLength);
  let i = nameLength;
  let last = nameLength;
  while (i < rawTag.length) {
    const wsStart = i;
    while (i < rawTag.length && /\s/.test(rawTag[i])) i++;
    if (i >= rawTag.length || rawTag[i] === '>' || rawTag[i] === '/') break;
    const attrStart = wsStart;
    const nameStart = i;
    while (i < rawTag.length && !/[\s=/>]/.test(rawTag[i])) i++;
    if (i === nameStart) break;
    const name = rawTag.slice(nameStart, i);
    while (i < rawTag.length && /\s/.test(rawTag[i])) i++;
    let value = null;
    let valueStart = -1;
    let valueEnd = -1;
    if (rawTag[i] === '=') {
      i++;
      while (i < rawTag.length && /\s/.test(rawTag[i])) i++;
      if (rawTag[i] === '"' || rawTag[i] === "'") {
        const quote = rawTag[i];
        valueStart = i + 1;
        const end = rawTag.indexOf(quote, valueStart);
        if (end < 0) return rawTag;
        value = rawTag.slice(valueStart, end);
        valueEnd = end;
        i = end + 1;
      } else {
        valueStart = i;
        while (i < rawTag.length && !/[\s>]/.test(rawTag[i])) i++;
        valueEnd = i;
        value = rawTag.slice(valueStart, valueEnd);
      }
    }
    const attrEnd = i;
    const lower = name.toLowerCase();
    if (lower === 'customframe') {
      out += rawTag.slice(last, attrStart);
      last = attrEnd;
      continue;
    }
    if (value == null) continue;
    const decodedValue = decodeSvgForScan(value);
    const nextValue = lower === 'id' ? `${prefix}${decodedValue}` : rewriteSvgAttrValue(name, decodedValue, prefix);
    if (nextValue !== decodedValue) {
      out += rawTag.slice(last, valueStart) + xmlEscape(nextValue);
      last = valueEnd;
    }
  }
  return out + rawTag.slice(last);
}

function rewriteStyleSelectors(css, prefix, selectorIdPattern) {
  if (!selectorIdPattern) return css;
  let out = '';
  let i = 0;
  while (i < css.length) {
    if (css.startsWith('/*', i)) {
      const end = css.indexOf('*/', i + 2);
      const stop = end < 0 ? css.length : end + 2;
      out += css.slice(i, stop);
      i = stop;
      continue;
    }
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < css.length) {
        if (css[j] === '\\') {
          j += 2;
          continue;
        }
        if (css[j] === ch) {
          j++;
          break;
        }
        j++;
      }
      out += css.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '#') {
      const match = selectorIdPattern.exec(css.slice(i));
      if (match) {
        out += `#${prefix}${match[0].slice(1)}`;
        i += match[0].length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function rewriteAtRulePrelude(prelude, atName, prefix, selectorIdPattern) {
  if (atName === 'supports' || atName === 'scope') {
    return rewriteStyleSelectors(prelude, prefix, selectorIdPattern);
  }
  return prelude;
}

function rewriteStyleCss(css, prefix, knownIds) {
  const ids = [...knownIds].sort((a, b) => b.length - a.length);
  const escaped = ids.map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const selectorIdPattern = escaped.length ? new RegExp(`^#(?:${escaped.join('|')})(?![\\w-])`) : null;
  const groupingAtRules = new Set(['media', 'supports', 'layer', 'container', 'scope', 'document', 'starting-style']);
  const s = String(css);
  let out = '';
  let i = 0;
  let mode = 'rules';
  let prelude = '';
  const stack = [];
  while (i < s.length) {
    if (s.startsWith('/*', i)) {
      const end = s.indexOf('*/', i + 2);
      const stop = end < 0 ? s.length : end + 2;
      prelude += s.slice(i, stop);
      i = stop;
      continue;
    }
    const ch = s[i];
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === '\\') {
          j += 2;
          continue;
        }
        if (s[j] === ch) {
          j++;
          break;
        }
        j++;
      }
      prelude += s.slice(i, j);
      i = j;
      continue;
    }
    if (mode === 'rules' || mode === 'keyframes') {
      if (ch === '{') {
        const trimmed = prelude.trimStart();
        if (mode === 'rules' && trimmed.startsWith('@')) {
          const atName = (/^@([a-z-]+)/i.exec(trimmed)?.[1] ?? '').toLowerCase();
          out += rewriteAtRulePrelude(prelude, atName, prefix, selectorIdPattern) + '{';
          stack.push(mode);
          mode = atName === 'keyframes' ? 'keyframes' : (groupingAtRules.has(atName) ? 'rules' : 'decls');
        } else {
          out += (mode === 'rules' ? rewriteStyleSelectors(prelude, prefix, selectorIdPattern) : prelude) + '{';
          stack.push(mode);
          mode = 'decls';
        }
        prelude = '';
        i++;
        continue;
      }
      if (ch === '}') {
        out += prelude + '}';
        prelude = '';
        if (stack.length) mode = stack.pop();
        i++;
        continue;
      }
      if (ch === ';' && mode === 'rules' && prelude.trimStart().startsWith('@')) {
        out += prelude + ';';
        prelude = '';
        i++;
        continue;
      }
      prelude += ch;
      i++;
      continue;
    }
    if (ch === '{') {
      const trimmed = prelude.trimStart();
      if (trimmed.startsWith('@')) {
        const atName = (/^@([a-z-]+)/i.exec(trimmed)?.[1] ?? '').toLowerCase();
        out += rewriteAtRulePrelude(prelude, atName, prefix, selectorIdPattern) + '{';
        stack.push(mode);
        mode = atName === 'keyframes' ? 'keyframes' : 'decls';
      } else {
        out += rewriteStyleSelectors(prelude, prefix, selectorIdPattern) + '{';
        stack.push(mode);
        mode = 'decls';
      }
      prelude = '';
      i++;
      continue;
    }
    if (ch === '}') {
      out += prelude + '}';
      prelude = '';
      if (stack.length) mode = stack.pop();
      i++;
      continue;
    }
    if (ch === ';') {
      out += prelude + ';';
      prelude = '';
      i++;
      continue;
    }
    if ((ch === 'u' || ch === 'U') && (i === 0 || !/[a-zA-Z0-9_-]/.test(s[i - 1]))) {
      const urlMatch = /^url\s*\(\s*(['"]?)\s*#([^)'"]+)\1\s*\)/i.exec(s.slice(i));
      if (urlMatch) {
        prelude += `url(${urlMatch[1]}#${prefix}${urlMatch[2]}${urlMatch[1]})`;
        i += urlMatch[0].length;
        continue;
      }
    }
    prelude += ch;
    i++;
  }
  return out + prelude;
}

function namespaceChildSvg(text, prefix) {
  const s = String(text);
  if (hasForbiddenChildSvgMarkup(s)) return null;
  const knownIds = collectChildSvgIds(s);
  let out = '';
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      out += s.slice(i);
      break;
    }
    out += s.slice(i, lt);
    const skipped = skipXmlCommentOrCdata(s, lt);
    if (skipped !== lt) {
      if (skipped < 0) return null;
      out += s.slice(lt, skipped);
      i = skipped;
      continue;
    }
    const end = findXmlTagEndIn(s, lt);
    if (end < 0) return null;
    if (s[lt + 1] === '?') {
      if (lt === 0) {
        i = end + 1;
        continue;
      }
      out += s.slice(lt, end + 1);
      i = end + 1;
      continue;
    }
    if (s[lt + 1] === '/') {
      out += s.slice(lt, end + 1);
      i = end + 1;
      continue;
    }
    const rawTag = s.slice(lt, end + 1);
    const nameMatch = /^<([^\s/>="']+)/.exec(rawTag);
    if (!nameMatch) {
      out += rawTag;
      i = end + 1;
      continue;
    }
    const qualified = nameMatch[1];
    const local = localXmlName(qualified);
    const selfClosing = /\/\s*>$/.test(rawTag);
    out += rewriteSvgStartTag(rawTag, nameMatch[0].length, prefix);
    i = end + 1;
    if (local === 'style' && !selfClosing) {
      const close = findClosingXmlTag(s, i, qualified);
      if (close < 0) return null;
      const closeStart = s.lastIndexOf('<', close - 1);
      if (closeStart < i) return null;
      const rawCss = s.slice(i, closeStart);
      const decodedCss = decodeSvgForScan(rawCss, 1);
      out += xmlEscapeText(rewriteStyleCss(decodedCss, prefix, knownIds));
      out += s.slice(closeStart, close);
      i = close;
    }
  }
  return out;
}

const traceChannel = (value, step) => Math.min(Math.round(value / step), Math.ceil(255 / step));
const MAX_TRACE_PIXELS = 1_000_000;
const MAX_TRACE_EDGE_ENTRIES = 250_000;
const MAX_TRACE_SVG_BYTES = 1_000_000;

export async function tracePngToSvg(pngData) {
  const metadata = await sharp(pngData).metadata();
  const metaWidth = metadata.width;
  const metaHeight = metadata.height;
  if (!Number.isInteger(metaWidth) || !Number.isInteger(metaHeight)
    || metaWidth <= 0 || metaHeight <= 0) {
    throw new Error('trace image has invalid dimensions');
  }
  if (metaWidth * metaHeight > MAX_TRACE_PIXELS) {
    throw new Error(`trace image exceeds ${MAX_TRACE_PIXELS} pixels`);
  }
  const { data, info } = await sharp(pngData, { limitInputPixels: MAX_TRACE_PIXELS })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  if (channels !== 4) throw new Error(`expected RGBA pixels, got ${channels} channels`);
  const labels = new Uint16Array(width * height);
  const palette = [null];
  const labelByColor = new Map();
  for (let i = 0; i < labels.length; i++) {
    const offset = i * 4;
    const alpha = traceChannel(data[offset + 3], 64);
    if (!alpha) continue;
    const r = traceChannel(data[offset], 32);
    const g = traceChannel(data[offset + 1], 32);
    const b = traceChannel(data[offset + 2], 32);
    const key = ((r * 9 + g) * 9 + b) * 5 + alpha;
    let label = labelByColor.get(key);
    if (!label) {
      label = palette.length;
      labelByColor.set(key, label);
      palette.push({
        r: Math.min(255, r * 32),
        g: Math.min(255, g * 32),
        b: Math.min(255, b * 32),
        a: Math.min(255, alpha * 64) / 255,
      });
    }
    labels[i] = label;
  }

  const stride = width + 1;
  const edges = new Array(palette.length);
  let edgeEntries = 0;
  const addEdge = (label, vertex, direction) => {
    let map = edges[label];
    if (!map) edges[label] = map = new Map();
    const isNew = !map.has(vertex);
    map.set(vertex, (map.get(vertex) ?? 0) | (1 << direction));
    if (isNew) {
      edgeEntries++;
      if (edgeEntries > MAX_TRACE_EDGE_ENTRIES) {
        throw new Error(`trace edge map exceeds ${MAX_TRACE_EDGE_ENTRIES} entries`);
      }
    }
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const label = labels[i];
      if (!label) continue;
      if (y === 0 || labels[i - width] !== label) addEdge(label, y * stride + x, 0);
      if (x + 1 === width || labels[i + 1] !== label) addEdge(label, y * stride + x + 1, 1);
      if (y + 1 === height || labels[i + width] !== label) addEdge(label, (y + 1) * stride + x + 1, 2);
      if (x === 0 || labels[i - 1] !== label) addEdge(label, (y + 1) * stride + x, 3);
    }
  }

  let pathCount = 0;
  let svgBytes = 0;
  const shapes = [];
  const dx = [1, 0, -1, 0];
  const dy = [0, 1, 0, -1];
  const line = (direction, length) => direction % 2 === 0
    ? `h${direction === 0 ? length : -length}`
    : `v${direction === 1 ? length : -length}`;
  for (let label = 1; label < palette.length; label++) {
    const map = edges[label];
    if (!map) continue;
    const contours = [];
    for (const [origin, initialMask] of map) {
      for (let first = 0; first < 4; first++) {
        if (!(initialMask & (1 << first)) || !(map.get(origin) & (1 << first))) continue;
        const x = origin % stride;
        const y = Math.floor(origin / stride);
        const parts = [`M${x} ${y}`];
        let vertex = origin;
        let direction = first;
        let runDirection = direction;
        let runLength = 0;
        let closed = false;
        for (let guard = 0; guard < width * height * 4 + 1; guard++) {
          const mask = map.get(vertex) ?? 0;
          if (!(mask & (1 << direction))) break;
          map.set(vertex, mask & ~(1 << direction));
          runLength++;
          const next = vertex + dx[direction] + dy[direction] * stride;
          if (next === origin) {
            closed = true;
            break;
          }
          const nextMask = map.get(next) ?? 0;
          const nextDirection = [
            (direction + 1) % 4, direction, (direction + 3) % 4, (direction + 2) % 4,
          ].find((candidate) => nextMask & (1 << candidate));
          if (nextDirection == null) break;
          if (nextDirection !== runDirection) {
            parts.push(line(runDirection, runLength));
            runDirection = nextDirection;
            runLength = 0;
          }
          vertex = next;
          direction = nextDirection;
        }
        if (!closed) throw new Error(`open contour at pixel vertex ${origin}`);
        parts.push(line(runDirection, runLength), 'Z');
        contours.push(parts.join(''));
      }
    }
    if (contours.length) {
      const shape = `<path${colorAttr(palette[label], 'fill')} fill-rule="evenodd" d="${contours.join('')}"/>`;
      svgBytes += shape.length;
      if (svgBytes > MAX_TRACE_SVG_BYTES) {
        throw new Error(`traced SVG exceeds ${MAX_TRACE_SVG_BYTES} bytes`);
      }
      shapes.push(shape);
      pathCount++;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${shapes.join('')}</svg>\n`;
  return { svg, width, height, pathCount };
}

const MAX_EMBEDDED_RASTER_IMAGES = 32;
const MAX_VECTORIZED_SVG_BYTES = 2_000_000;
const EMBEDDED_IMAGE_COPY_ATTRS = [
  'clip-path', 'mask', 'filter', 'style', 'class', 'visibility', 'display',
  'mix-blend-mode', 'transform-origin', 'transform-box',
];
const EMBEDDED_IMAGE_ATTRS = new Set([
  'id', 'href', 'xlink:href', 'width', 'height', 'x', 'y', 'preserveaspectratio',
  'opacity', 'transform', ...EMBEDDED_IMAGE_COPY_ATTRS,
]);
const EMBEDDED_IMAGE_IGNORED_ATTRS = new Set([
  'role', 'focusable', 'tabindex', 'crossorigin', 'loading', 'decoding',
]);
const EMBEDDED_IMAGE_ALIGN = {
  xminymin: [0, 0], xmidymin: [0.5, 0], xmaxymin: [1, 0],
  xminymid: [0, 0.5], xmidymid: [0.5, 0.5], xmaxymid: [1, 0.5],
  xminymax: [0, 1], xmidymax: [0.5, 1], xmaxymax: [1, 1],
};

function parseEmbeddedImageAttrs(tag) {
  const attrs = new Map();
  const nameEnd = /^<[^\s/>]+/.exec(tag)?.[0].length ?? 1;
  let i = nameEnd;
  while (i < tag.length) {
    while (i < tag.length && /\s/.test(tag[i])) i++;
    if (i >= tag.length || tag[i] === '>' || tag[i] === '/') break;
    const nameStart = i;
    while (i < tag.length && !/[\s=/>]/.test(tag[i])) i++;
    const name = tag.slice(nameStart, i).toLowerCase();
    while (i < tag.length && /\s/.test(tag[i])) i++;
    if (tag[i] !== '=') {
      attrs.set(name, null);
      continue;
    }
    i++;
    while (i < tag.length && /\s/.test(tag[i])) i++;
    const quote = tag[i];
    if (quote === '"' || quote === "'") {
      i++;
      const valueStart = i;
      while (i < tag.length && tag[i] !== quote) i++;
      attrs.set(name, decodeSvgForScan(tag.slice(valueStart, i), 1));
      if (i < tag.length) i++;
    } else {
      const valueStart = i;
      while (i < tag.length && !/[\s>]/.test(tag[i]) && tag[i] !== '/') i++;
      attrs.set(name, decodeSvgForScan(tag.slice(valueStart, i), 1));
    }
  }
  return attrs;
}

function parseEmbeddedImageAspectRatio(raw) {
  const tokens = String(raw ?? 'xMidYMid meet').trim().split(/\s+/).filter(Boolean);
  if (tokens[0] === 'defer') tokens.shift();
  const align = tokens.shift()?.toLowerCase();
  const meetOrSlice = (tokens.shift() ?? 'meet').toLowerCase();
  if (!align || tokens.length) return null;
  if (align === 'none') return meetOrSlice === 'meet' ? { stretch: true } : null;
  const vector = Object.hasOwn(EMBEDDED_IMAGE_ALIGN, align) ? EMBEDDED_IMAGE_ALIGN[align] : null;
  if (!vector || meetOrSlice !== 'meet') return null;
  return { stretch: false, align: vector };
}

function collectEmbeddedImageTags(source) {
  const tags = [];
  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt < 0) break;
    const skipped = skipXmlCommentOrCdata(source, lt);
    if (skipped !== lt) {
      if (skipped < 0) break;
      i = skipped;
      continue;
    }
    if (source[lt + 1] === '?' || source[lt + 1] === '!') {
      const end = findXmlTagEndIn(source, lt);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    const end = findXmlTagEndIn(source, lt);
    if (end < 0) break;
    if (source[lt + 1] === '/') {
      i = end + 1;
      continue;
    }
    const nameMatch = /^<([^\s/>="']+)/.exec(source.slice(lt));
    if (!nameMatch) {
      i = end + 1;
      continue;
    }
    const qualified = nameMatch[1];
    const local = localXmlName(qualified);
    const rawTag = source.slice(lt, end + 1);
    i = end + 1;
    if (local === 'image') {
      let tagEnd = end + 1;
      if (!/\/\s*>$/.test(rawTag)) {
        tagEnd = findClosingXmlTag(source, end + 1, qualified);
        if (tagEnd < 0) continue;
      }
      if (tags.length >= MAX_EMBEDDED_RASTER_IMAGES) return null;
      tags.push({ start: lt, end: tagEnd });
      i = tagEnd;
      continue;
    }
    if (local === 'style' && !/\/\s*>$/.test(rawTag)) {
      const close = findClosingXmlTag(source, i, qualified);
      i = close < 0 ? source.length : close;
    }
  }
  return tags;
}

export async function vectorizeEmbeddedRasterImages(svg) {
  const source = String(svg);
  const imageTags = collectEmbeddedImageTags(source);
  if (!imageTags) return null;
  if (!imageTags.length) return { svg: source, pathCount: 0 };
  let out = '';
  let outBytes = 0;
  const append = (piece) => {
    const bytes = Buffer.byteLength(piece);
    if (outBytes + bytes > MAX_VECTORIZED_SVG_BYTES) return false;
    out += piece;
    outBytes += bytes;
    return true;
  };
  let cursor = 0;
  let pathCount = 0;
  for (const match of imageTags) {
    const tag = source.slice(match.start, match.end);
    const attrs = parseEmbeddedImageAttrs(tag);
    for (const name of attrs.keys()) {
      if (EMBEDDED_IMAGE_ATTRS.has(name) || EMBEDDED_IMAGE_IGNORED_ATTRS.has(name)
        || name.startsWith('data-') || name.startsWith('aria-')
        || name === 'xmlns' || name.startsWith('xmlns:')) continue;
      return null;
    }
    const attr = (name) => attrs.get(name) ?? null;
    const href = attr('xlink:href') ?? attr('href');
    const imageId = attr('id');
    const imageWidth = Number(attr('width'));
    const imageHeight = Number(attr('height'));
    const x = Number(attr('x') ?? 0);
    const y = Number(attr('y') ?? 0);
    const aspect = parseEmbeddedImageAspectRatio(attr('preserveaspectratio'));
    const data = /^data:image\/(?:png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/i.exec(href ?? '');
    if (!data || !imageId || !aspect || !Number.isFinite(imageWidth) || !Number.isFinite(imageHeight)
      || imageWidth <= 0 || imageHeight <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
      return null;
    }
    let traced;
    try {
      traced = await tracePngToSvg(Buffer.from(data[1], 'base64'));
    } catch {
      return null;
    }
    const body = /^<svg\b[^>]*>([\s\S]*)<\/svg>\s*$/.exec(traced.svg)?.[1];
    if (body == null) return null;
    const scaleX = imageWidth / traced.width;
    const scaleY = imageHeight / traced.height;
    let placeScaleX = scaleX;
    let placeScaleY = scaleY;
    let offsetX = 0;
    let offsetY = 0;
    if (!aspect.stretch) {
      const scale = Math.min(scaleX, scaleY);
      placeScaleX = scale;
      placeScaleY = scale;
      offsetX = (imageWidth - traced.width * scale) * aspect.align[0];
      offsetY = (imageHeight - traced.height * scale) * aspect.align[1];
    }
    const transform = [];
    const originalTransform = attr('transform')?.trim();
    if (originalTransform && originalTransform.toLowerCase() !== 'none') transform.push(originalTransform);
    transform.push(`translate(${fmt(x + offsetX)} ${fmt(y + offsetY)}) scale(${fmt(placeScaleX)} ${fmt(placeScaleY)})`);
    const extraAttrs = EMBEDDED_IMAGE_COPY_ATTRS
      .filter((name) => attrs.get(name) != null)
      .map((name) => ` ${name}="${xmlEscape(attrs.get(name))}"`);
    const opacity = attr('opacity');
    if (opacity != null) extraAttrs.push(` opacity="${xmlEscape(opacity)}"`);
    const replacement = `<g id="${xmlEscape(imageId)}" transform="${xmlEscape(transform.join(' '))}"${extraAttrs.join('')}>${body}</g>`;
    if (!append(source.slice(cursor, match.start)) || !append(replacement)) return null;
    cursor = match.end;
    pathCount += traced.pathCount;
  }
  if (!append(source.slice(cursor))) return null;
  return { svg: out, pathCount };
}

export async function synthesizeSvg({
  html, css, nodeId, assetsDir, loadAsset, dsl = null, layoutWidth = null, layoutHeight = null,
} = {}) {
  const rules = parseCssRules(css ?? '');
  const dslStyles = dsl ? indexDslStyles(dsl) : new Map();
  const extracted = extractNodeTree(html ?? '', nodeId);
  if (extracted.error) return { svg: null, reason: extracted.error };
  const root = extracted.tree;
  const parsed = new Map();
  const defs = [];
  let idCounter = 0;
  let childCounter = 0;
  let painted = false;

  const fail = { error: null };
  const walkParse = (node) => {
    const res = parseNodeProps(node, rules, dslStyles);
    if (res.error) {
      fail.error = res.error;
      return;
    }
    parsed.set(node, res.props);
    for (const child of node.children) walkParse(child);
  };
  walkParse(root);
  if (fail.error) return { svg: null, reason: fail.error };

  const resolveAsset = (path) => {
    if (loadAsset) return loadAsset(path);
    if (!assetsDir) return null;
    const clean = normalize(String(path).replace(/^\.\//, '').replace(/^assets\//, ''));
    if (clean.startsWith('..') || clean.startsWith('/')) return null;
    const full = join(assetsDir, clean);
    if (!existsSync(full)) return null;
    return readFileSync(full, 'utf8');
  };

  const nextId = (kind) => `${kind}${++idCounter}`;

  const paintNode = async (node, isRoot) => {
    const p = parsed.get(node);
    const { width: w, height: h, radius, background, borders, shadows, image, opacity, rotate, blur, dslStyle } = p;
    const local = [];
    const shadowPaths = [];
    const borderLocal = [];
    let hasPaint = false;

    const shape = (rx0, ry0, rw, rh, r) => roundedRectPath(rx0, ry0, rw, rh, r);

    // CSS clips outer shadows to the exterior of the element border box.
    const outerShadows = shadows.filter((s) => !s.inset && s.color.a > 0);
    const insetShadows = shadows.filter((s) => s.inset && s.color.a > 0);
    for (const shadow of outerShadows) {
      const expandR = radius.map((r) => Math.max(0, r + shadow.spread));
      const x = shadow.offsetX - shadow.spread;
      const y = shadow.offsetY - shadow.spread;
      const sw = w + shadow.spread * 2;
      const sh = h + shadow.spread * 2;
      if (sw <= 0 || sh <= 0) continue;
      let filterAttr = '';
      if (shadow.blur > 0) {
        const fid = nextId('sh');
        defs.push(`<filter id="${fid}" x="-200%" y="-200%" width="500%" height="500%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${fmt(shadow.blur / 2)}"/></filter>`);
        filterAttr = ` filter="url(#${fid})"`;
      }
      shadowPaths.push(`<path d="${shape(x, y, sw, sh, expandR)}"${colorAttr(shadow.color, 'fill')}${filterAttr}/>`);
      hasPaint = true;
    }

    if (background && background.a > 0) {
      local.push(`<path d="${shape(0, 0, w, h, radius)}"${colorAttr(background, 'fill')}/>`);
      hasPaint = true;
    }

    if (image?.kind === 'gradient') {
      const gid = nextId('g');
      const dslBg = dslStyle?.background_color;
      const dslStops = dslBg && (dslBg.type === 'linear' || dslBg.type === 'radial')
        ? dslGradientStops(dslBg)
        : null;
      const stopSvg = (stops) => stops.map((s) => `<stop offset="${fmt(s.offset)}%"${colorAttr(s.color, 'stop-color')}/>`).join('');
      if (image.raw.startsWith('linear-gradient(')) {
        const center = dslPoint(dslBg?.center_point);
        const end = dslPoint(dslBg?.long_axis_point);
        if (dslStops && dslBg.type === 'linear' && center && end) {
          defs.push(`<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${fmt(center[0])}" y1="${fmt(center[1])}" x2="${fmt(end[0])}" y2="${fmt(end[1])}">${stopSvg(dslStops)}</linearGradient>`);
        } else {
          const g = parseLinearGradient(image.raw);
          if (!g) {
            fail.error = `unsupported linear-gradient: ${image.raw}`;
            return '';
          }
          const a = (g.angle * Math.PI) / 180;
          const dx = Math.sin(a);
          const dy = -Math.cos(a);
          const length = Math.abs(w * dx) + Math.abs(h * dy);
          const x1 = w / 2 - (dx * length) / 2;
          const y1 = h / 2 - (dy * length) / 2;
          const x2 = w / 2 + (dx * length) / 2;
          const y2 = h / 2 + (dy * length) / 2;
          defs.push(`<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}">${stopSvg(g.stops)}</linearGradient>`);
        }
      } else {
        const center = dslPoint(dslBg?.center_point);
        const axisA = dslPoint(dslBg?.long_axis_point);
        const axisB = dslPoint(dslBg?.minor_axis_point);
        if (dslStops && dslBg.type === 'radial' && center && axisA && axisB) {
          // DSL stores two conjugate radius points; CSS loses the ellipse rotation.
          const matrix = [
            axisA[0] - center[0], axisA[1] - center[1],
            axisB[0] - center[0], axisB[1] - center[1],
            center[0], center[1],
          ].map(fmt).join(' ');
          defs.push(`<radialGradient id="${gid}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="matrix(${matrix})">${stopSvg(dslStops)}</radialGradient>`);
        } else {
          const g = parseRadialGradient(image.raw);
          if (!g) {
            fail.error = `unsupported radial-gradient: ${image.raw}`;
            return '';
          }
          const rx = (g.rxPct / 100) * w;
          const ry = (g.ryPct / 100) * h;
          const cx = (g.cxPct / 100) * w;
          const cy = (g.cyPct / 100) * h;
          defs.push(`<radialGradient id="${gid}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(${fmt(cx)} ${fmt(cy)}) scale(${fmt(rx)} ${fmt(ry)})">${stopSvg(g.stops)}</radialGradient>`);
        }
      }
      local.push(`<path d="${shape(0, 0, w, h, radius)}" fill="url(#${gid})"/>`);
      hasPaint = true;
    } else if (image?.kind === 'url') {
      const rawSvg = resolveAsset(image.path);
      if (!rawSvg) {
        fail.error = `missing child svg: ${image.path}`;
        return '';
      }
      const vectorized = await vectorizeEmbeddedRasterImages(rawSvg);
      if (!vectorized) {
        fail.error = `unsupported raster child svg: ${image.path}`;
        return '';
      }
      const open = /^\s*<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/i.exec(vectorized.svg);
      if (!open) {
        fail.error = `invalid child svg: ${image.path}`;
        return '';
      }
      const rootAttrs = parseSvgTagAttributes(`${open[1]}>`, 0);
      if (!rootAttrs) {
        fail.error = `raster or active child svg: ${image.path}`;
        return '';
      }
      const rootAttrValues = new Map();
      for (const attr of rootAttrs) {
        const lower = attr.name.toLowerCase();
        if (!rootAttrValues.has(lower)) rootAttrValues.set(lower, attr.value == null ? null : decodeSvgForScan(attr.value));
      }
      const viewBoxValue = rootAttrValues.get('viewbox') ?? null;
      let vb = viewBoxValue;
      if (vb == null) {
        const parseDimension = (value) => {
          if (typeof value !== 'string') return null;
          const match = /^\s*(\d+(?:\.\d+)?|\.\d+)(?:px)?\s*$/i.exec(value);
          if (!match) return null;
          const number = Number(match[1]);
          return Number.isFinite(number) && number > 0 ? String(number) : null;
        };
        const widthNumber = parseDimension(rootAttrValues.get('width'));
        const heightNumber = parseDimension(rootAttrValues.get('height'));
        if (widthNumber == null || heightNumber == null) {
          fail.error = `raster or active child svg: ${image.path}`;
          return '';
        }
        vb = `0 0 ${widthNumber} ${heightNumber}`;
      }
      const prefix = `c${++childCounter}-`;
      const wrapperAttrs = [];
      let preserveAspectRatio = 'xMidYMid slice';
      for (const attr of rootAttrs) {
        const lower = attr.name.toLowerCase();
        if (attr.value == null
          || !isAllowedSvgAttr(attr.name)
          || hasUnsafeSvgAttrValue(attr.name, attr.value)) {
          fail.error = `raster or active child svg: ${image.path}`;
          return '';
        }
        if (lower === 'width' || lower === 'height' || lower === 'viewbox' || lower === 'x' || lower === 'y') continue;
        if (lower === 'xmlns' || lower.startsWith('xmlns:')) continue;
        const decoded = decodeSvgForScan(attr.value);
        const nextValue = lower === 'id' ? `${prefix}${decoded}` : rewriteSvgAttrValue(attr.name, decoded, prefix);
        if (lower === 'preserveaspectratio') {
          preserveAspectRatio = nextValue;
          continue;
        }
        wrapperAttrs.push(` ${attr.name}="${xmlEscape(nextValue)}"`);
      }
      const inner = namespaceChildSvg(open[2], prefix);
      if (inner == null) {
        fail.error = `raster or active child svg: ${image.path}`;
        return '';
      }
      local.push(`<svg x="0" y="0" width="${fmt(w)}" height="${fmt(h)}" viewBox="${xmlEscape(vb)}" preserveAspectRatio="${xmlEscape(preserveAspectRatio)}"${wrapperAttrs.join('')}>${inner}</svg>`);
      hasPaint = true;
    }

    if (node.kind === 'text' && p.textStyle) {
      const ts = p.textStyle;
      const anchor = ts.textAlign === 'center' ? 'middle' : ts.textAlign === 'right' ? 'end' : 'start';
      const x = anchor === 'middle' ? w / 2 : anchor === 'end' ? w : 0;
      const lineTop = Math.max(0, (h - ts.lineHeight) / 2);
      const baseline = lineTop + ts.lineHeight / 2 + ts.fontSize * 0.35;
      const weightAttr = ts.fontWeight !== 400 ? ` font-weight="${fmt(ts.fontWeight)}"` : '';
      local.push(`<text x="${fmt(x)}" y="${fmt(baseline)}"${colorAttr(ts.textColor, 'fill')} font-family="${xmlEscape(ts.fontFamily)}" font-size="${fmt(ts.fontSize)}"${weightAttr} text-anchor="${anchor}">${xmlEscapeText(node.text)}</text>`);
      hasPaint = true;
    }

    const side = ['top', 'right', 'bottom', 'left'].map((s) => borders[s]);
    if (side.some((b) => b.width > 0 && b.color && b.color.a > 0)) {
      const widths = side.map((b) => b.width);
      const uniform = widths.every((v) => v === widths[0]) && side.every((b) => b.style === side[0].style)
        && side.every((b) => (b.color?.a ?? 0) === (side[0].color?.a ?? 0))
        && side.every((b) => (b.color?.r ?? 0) === (side[0].color?.r ?? 0)
          && (b.color?.g ?? 0) === (side[0].color?.g ?? 0) && (b.color?.b ?? 0) === (side[0].color?.b ?? 0));
      if (uniform && widths[0] > 0) {
        const bw = widths[0];
        const inset = bw / 2;
        const innerR = radius.map((r) => Math.max(0, r - inset));
        const dash = side[0].style === 'dashed'
          ? ` stroke-dasharray="${fmt(Math.max(1, bw * 3))} ${fmt(Math.max(1, bw * 3))}"`
          : '';
        borderLocal.push(`<path d="${shape(inset, inset, Math.max(0, w - bw), Math.max(0, h - bw), innerR)}" fill="none"${colorAttr(side[0].color, 'stroke')} stroke-width="${fmt(bw)}"${dash}/>`);
      } else {
        if (side.some((b) => b.style === 'dashed')) {
          fail.error = 'unsupported dashed non-uniform borders';
          return '';
        }
        const [bt, br, bb, bl] = side;
        if (bt.width > 0 && bt.color?.a > 0) {
          borderLocal.push(`<rect x="0" y="0" width="${fmt(w)}" height="${fmt(bt.width)}"${colorAttr(bt.color, 'fill')}/>`);
        }
        if (bb.width > 0 && bb.color?.a > 0) {
          borderLocal.push(`<rect x="0" y="${fmt(h - bb.width)}" width="${fmt(w)}" height="${fmt(bb.width)}"${colorAttr(bb.color, 'fill')}/>`);
        }
        if (bl.width > 0 && bl.color?.a > 0) {
          borderLocal.push(`<rect x="0" y="0" width="${fmt(bl.width)}" height="${fmt(h)}"${colorAttr(bl.color, 'fill')}/>`);
        }
        if (br.width > 0 && br.color?.a > 0) {
          borderLocal.push(`<rect x="${fmt(w - br.width)}" y="0" width="${fmt(br.width)}" height="${fmt(h)}"${colorAttr(br.color, 'fill')}/>`);
        }
      }
      hasPaint = true;
    }

    for (const shadow of insetShadows) {
      const inset = Math.max(1, shadow.blur * 0.5);
      const innerR = radius.map((r) => Math.max(0, r - inset));
      const fid = shadow.blur > 0 ? nextId('sh') : null;
      if (fid) {
        defs.push(`<filter id="${fid}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${fmt(shadow.blur / 2)}"/></filter>`);
      }
      const filterAttr = fid ? ` filter="url(#${fid})"` : '';
      local.push(`<path d="${shape(inset / 2, inset / 2, Math.max(0, w - inset), Math.max(0, h - inset), innerR)}" fill="none"${colorAttr(shadow.color, 'stroke')} stroke-width="${fmt(inset)}"${filterAttr}/>`);
      hasPaint = true;
    }

    let shadowSvg = '';
    if (shadowPaths.length) {
      const outsideId = nextId('o');
      defs.push(`<clipPath id="${outsideId}"><path clip-rule="evenodd" d="M-100000 -100000 H100000 V100000 H-100000 Z ${shape(0, 0, w, h, radius)}"/></clipPath>`);
      shadowSvg = `<g clip-path="url(#${outsideId})">${shadowPaths.join('')}</g>`;
    }

    const childPaints = [];
    for (const child of node.children) {
      if (fail.error) break;
      const childSvg = await paintNode(child, false);
      if (childSvg) childPaints.push(childSvg);
    }
    const childrenSvg = childPaints.join('');
    if (!hasPaint && !childrenSvg) return '';

    const transformParts = [];
    if (!isRoot) {
      transformParts.push(`translate(${fmt(p.left)} ${fmt(p.top)})`);
    }
    if (rotate != null && rotate !== 0) {
      if (isRoot) {
        // The PNG asset is the rotated node bounding box, so rotate the local box into the output canvas.
        transformParts.push(
          `translate(${fmt(outW / 2)} ${fmt(outH / 2)})`,
          `rotate(${fmt(rotate)})`,
          `translate(${fmt(-w / 2)} ${fmt(-h / 2)})`,
        );
      } else {
        transformParts.push(`rotate(${fmt(rotate)} ${fmt(w / 2)} ${fmt(h / 2)})`);
      }
    }
    const transformAttr = transformParts.length ? ` transform="${transformParts.join(' ')}"` : '';
    const opacityAttr = opacity < 1 ? ` opacity="${fmt(opacity)}"` : '';
    let filterAttr = '';
    if (blur != null && blur > 0) {
      const fid = nextId('f');
      defs.push(`<filter id="${fid}" x="-200%" y="-200%" width="500%" height="500%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${fmt(blur)}"/></filter>`);
      filterAttr = ` filter="url(#${fid})"`;
    }

    const clipId = nextId('c');
    defs.push(`<clipPath id="${clipId}"><path d="${shape(0, 0, w, h, radius)}"/></clipPath>`);
    const borderMax = Math.max(...['top', 'right', 'bottom', 'left'].map((s) => borders[s].width || 0));
    const clipBorder = Math.min(w, h) >= borderMax;
    const clipped = `<g clip-path="url(#${clipId})">${local.join('')}${clipBorder ? borderLocal.join('') : ''}${childrenSvg}</g>`;
    const body = `${shadowSvg}${clipped}${clipBorder ? '' : borderLocal.join('')}`;
    painted = painted || hasPaint;
    return `<g${transformAttr}${opacityAttr}${filterAttr}>${body}</g>`;
  };

  const rp = parsed.get(root);
  const w = rp.width;
  const h = rp.height;
  const rotatedRoot = rp.rotate != null && rp.rotate !== 0;
  const quarterTurn = rotatedRoot && Math.abs(Math.round(rp.rotate / 90) * 90) % 180 === 90;
  const outW = Number.isFinite(layoutWidth) && layoutWidth > 0
    ? layoutWidth
    : (Math.ceil(quarterTurn ? h : w) || 1);
  const outH = Number.isFinite(layoutHeight) && layoutHeight > 0
    ? layoutHeight
    : (Math.ceil(quarterTurn ? w : h) || 1);

  const content = await paintNode(root, true);
  if (fail.error) return { svg: null, reason: fail.error };
  if (!painted || !content) return { svg: null, reason: 'no visual paint' };
  const viewBox = rotatedRoot ? `0 0 ${fmt(outW)} ${fmt(outH)}` : `0 0 ${fmt(w)} ${fmt(h)}`;
  const stretch = !rotatedRoot && (fmt(outW) !== fmt(w) || fmt(outH) !== fmt(h))
    ? ' preserveAspectRatio="none"'
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${fmt(outW)}" height="${fmt(outH)}" viewBox="${viewBox}"${stretch}><defs>${defs.join('')}</defs>${content}</svg>\n`;
  return { svg, reason: null };
}

export async function prepareArchiveNodeSvg({
  screenSrc, nodeId, pngData = null, layoutWidth = null, layoutHeight = null,
}) {
  const pngHash = pngData ? createHash('sha1').update(pngData).digest('hex').slice(0, 12) : null;
  const safeTrace = async (data) => {
    try {
      return { traced: await tracePngToSvg(data), error: null };
    } catch (error) {
      return { traced: null, error: error?.message ?? String(error) };
    }
  };
  if (pngHash && TRACE_FALLBACK_PNG_HASHES.has(pngHash)) {
    const { traced, error } = await safeTrace(pngData);
    if (traced) return { ...traced, reason: null, traced: true, pngHash };
    return { svg: null, reason: `trace failed: ${error}`, pngHash };
  }
  const wrongDir = join(screenSrc, 'wrong-default-html-export');
  const htmlPath = join(wrongDir, 'index.html');
  const cssPath = join(wrongDir, 'styles.css');
  let synthesized;
  if (!existsSync(htmlPath) || !existsSync(cssPath)) {
    synthesized = { svg: null, reason: 'missing wrong-default export' };
  } else {
    const dslPath = join(screenSrc, 'dsl.json');
    try {
      const dsl = existsSync(dslPath) ? JSON.parse(readFileSync(dslPath, 'utf8')) : null;
      synthesized = await synthesizeSvg({
        html: readFileSync(htmlPath, 'utf8'),
        css: readFileSync(cssPath, 'utf8'),
        nodeId,
        assetsDir: join(wrongDir, 'assets'),
        dsl,
        layoutWidth,
        layoutHeight,
      });
    } catch (error) {
      synthesized = { svg: null, reason: `synthesis failed: ${error?.message ?? String(error)}` };
    }
  }
  if (synthesized.svg) return { ...synthesized, traced: false, pngHash };
  if (!pngData) return synthesized;
  const { traced, error } = await safeTrace(pngData);
  if (!traced) {
    return {
      svg: null, reason: `trace failed: ${error}`, traceReason: synthesized.reason, pngHash,
    };
  }
  return { ...traced, reason: null, traceReason: synthesized.reason, traced: true, pngHash };
}

export function aliasArchiveSvg({ archiveDir, pngData }) {
  if (!pngData) return null;
  const hash = createHash('sha1').update(pngData).digest('hex').slice(0, 12);
  const alias = ARCHIVE_PNG_SVG_ALIASES[hash];
  if (!alias) return null;
  const file = join(archiveDir, ...alias.archivePath.split('/'));
  if (!existsSync(file)) return null;
  let svg = readFileSync(file, 'utf8');
  // Keep the layout box (PNG size) while reusing the archive vector viewBox.
  if (alias.layoutWidth && alias.layoutHeight) {
    const start = svg.search(/<svg\b/);
    if (start >= 0) {
      let end = -1;
      let quote = null;
      for (let i = start + 4; i < svg.length; i++) {
        const ch = svg[i];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          end = i;
          break;
        }
      }
      if (end >= 0) {
        const attrsText = svg.slice(start + 4, end);
        const targets = new Map([
          ['width', String(alias.layoutWidth)],
          ['height', String(alias.layoutHeight)],
          ['preserveAspectRatio', 'none'],
        ]);
        const present = new Set();
        const edits = [];
        let i = 0;
        while (i < attrsText.length) {
          while (i < attrsText.length && /\s/.test(attrsText[i])) i++;
          if (i >= attrsText.length) break;
          const nameStart = i;
          while (i < attrsText.length && !/[\s=/>]/.test(attrsText[i])) i++;
          const name = attrsText.slice(nameStart, i);
          if (!name) {
            i++;
            continue;
          }
          let j = i;
          while (j < attrsText.length && /\s/.test(attrsText[j])) j++;
          if (attrsText[j] !== '=') {
            i = j;
            continue;
          }
          j++;
          while (j < attrsText.length && /\s/.test(attrsText[j])) j++;
          const attrQuote = attrsText[j];
          if (attrQuote === '"' || attrQuote === "'") {
            const valueStart = j + 1;
            const close = attrsText.indexOf(attrQuote, valueStart);
            if (close < 0) break;
            if (targets.has(name)) {
              present.add(name);
              edits.push({ start: valueStart, end: close, value: targets.get(name) });
            }
            i = close + 1;
          } else {
            const valueStart = j;
            while (j < attrsText.length && !/[\s>]/.test(attrsText[j])) j++;
            if (targets.has(name)) {
              present.add(name);
              edits.push({ start: valueStart, end: j, value: targets.get(name) });
            }
            i = j;
          }
        }
        for (const [name, value] of targets) {
          if (!present.has(name)) {
            edits.push({ start: attrsText.length, end: attrsText.length, value: `${attrsText.length ? ' ' : ''}${name}="${value}"` });
          }
        }
        let nextAttrs = attrsText;
        for (const edit of edits.sort((a, b) => b.start - a.start)) {
          nextAttrs = nextAttrs.slice(0, edit.start) + edit.value + nextAttrs.slice(edit.end);
        }
        svg = svg.slice(0, start) + `<svg${nextAttrs}>` + svg.slice(end + 1);
      }
    }
  }
  return { svg, reason: null };
}
