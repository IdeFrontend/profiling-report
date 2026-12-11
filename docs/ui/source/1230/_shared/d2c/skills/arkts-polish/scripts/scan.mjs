#!/usr/bin/env node
// 润色前后对照扫描。
//   node scan.mjs <原文件.ets>                       只列残留
//   node scan.mjs <原文件.ets> <新文件.ets>           先核对契约，再列新文件的残留
//   node scan.mjs <原> <新> --allow 7_26175,text:08:08  允许这些资源引用/可见文字消失（删掉的系统 UI：手势条、状态栏）
//   node scan.mjs <原> <新> --allow-add res:title_icon,text:08:08  允许这些资源引用/可见文字新增（用户裁定的恢复项，如页面内状态栏）
//   node scan.mjs <原> <新> --allow-state isTimedOn  允许这些 @State 字段新增（开关行绑定/扩展模式登记）
//   node scan.mjs <原> <新> --allow-geometry "立即开启"  允许配对区块内背景容器展开 '100%'（登记后的有意改写放行）
//   node scan.mjs <原> <新> --allow-drop 2_449340:合成底图折平转写#19FFFFFF+blur30  允许材料转写删除普通图片（条目 图片名:理由，理由必须携带真实转写色 #AARRGGBB；业务内容图片禁止走此通道；系统组件融合模板噪声 @State 走 state.字段名:理由 条目）
//   node scan.mjs <原> <新> --allow-titlebar-float 6_519722:装饰贴纸用户裁定保留  允许标题带内悬浮图片保留（首选改法：收编进系统组件 imageItem 等插槽）
//   node scan.mjs <原> <新> --allow-translucent "采样确认无底层,设计即透纱"  允许低 alpha 填充不带 .backdropBlur 保留（毛玻璃折平产物必须逐层重建）
//   node scan.mjs <原> <新> --allow-shape-bar "业务进度条"  允许无 Image 的细长圆角胶囊条保留（默认按系统手势条阻断）
//   node scan.mjs <原> <新> --allow-page-bg "有意改用系统白底"  允许页面背景背离设计全画布 bg 节点色（默认须转写等效色或保留全屏背景图）
//   node scan.mjs <原> <新> --allow-negmargin "角标叠放"  允许负 margin 保留（仅限设计稿明确的视觉重叠；坐标补偿禁止登记）
//   node scan.mjs <原> <新> --allow-template "拍摄页确用系统分享栏"  允许 D2C 系统组件融合模板保留（模板默认值 ohos_ic_public_share / ToolBar 与视觉行双重转写；默认按模板噪声阻断）
//   node scan.mjs <原> <新> --resource-map resource-map.json  验证图片重命名和哈希
//   node scan.mjs --plan-check <image-name-plan.json> <原文件.ets>  计划完整性：原稿引用必须全部改名登记或声明 dropped
// 契约/几何不一致、系统栏时间文字、width('100%')+水平margin、width('100%')挂不定宽父级、负margin、系统组件模板（默认值/双重转写）、标题带悬浮图、近透明填充缺毛玻璃、形状手势条、设计背景落空、
// 转写色校验失败（--allow-drop 材料转写未声明真实色 / 与 assets PNG 采样真值不符 / 声明色未写入新稿）（均未登记），或引号边界损坏，退出码为 1。
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { inflateSync } from 'node:zlib';
import { assertNoResourceCapture, loadResourceMap, resourceReferences } from './lib/image-names.mjs';

const args = process.argv.slice(2);
const files = [];
let allow = '', allowState = '', allowAdd = '', allowGeometry = '', allowDrop = '', allowMargin = '', allowNegMargin = '', allowTitlebarFloat = '', allowTranslucent = '', allowShapeBar = '', allowPageBg = '', allowTemplate = '', resourceMapPath, planCheckPath, dslPath;
for (let i = 0; i < args.length; i += 1) {
  if (['--allow', '--allow-state', '--allow-add', '--allow-geometry', '--allow-drop', '--allow-margin', '--allow-negmargin', '--allow-titlebar-float', '--allow-translucent', '--allow-shape-bar', '--allow-page-bg', '--allow-template', '--resource-map', '--plan-check', '--dsl'].includes(args[i])) {
    const key = args[i], value = args[++i];
    if (!value || value.startsWith('--')) { console.error(`${key} 缺少值`); process.exit(2); }
    if (key === '--allow') allow = value;
    else if (key === '--allow-state') allowState = value;
    else if (key === '--allow-add') allowAdd = value;
    else if (key === '--allow-geometry') allowGeometry = value;
    else if (key === '--allow-drop') allowDrop = value;
    else if (key === '--allow-margin') allowMargin = value;
    else if (key === '--allow-negmargin') allowNegMargin = value;
    else if (key === '--allow-titlebar-float') allowTitlebarFloat = value;
    else if (key === '--allow-translucent') allowTranslucent = value;
    else if (key === '--allow-shape-bar') allowShapeBar = value;
    else if (key === '--allow-page-bg') allowPageBg = value;
    else if (key === '--allow-template') allowTemplate = value;
    else if (key === '--plan-check') planCheckPath = value;
    else if (key === '--dsl') dslPath = value;
    else resourceMapPath = value;
  } else if (args[i].startsWith('--')) { console.error(`未知参数：${args[i]}`); process.exit(2); }
  else files.push(args[i]);
}
const allowedResources = new Set(), allowedTexts = new Set(), allowedStates = new Set();
for (const item of allow.split(',').filter(Boolean)) {
  if (item.startsWith('text:')) allowedTexts.add(item.slice(5)); else allowedResources.add(`app.media.${item}`);
}
for (const s of allowState.split(',').filter(Boolean)) allowedStates.add(s);
const allowedAddedResources = new Set(), allowedAddedTexts = new Set();
for (const item of allowAdd.split(',').filter(Boolean)) {
  if (item.startsWith('text:')) allowedAddedTexts.add(item.slice(5));
  else if (item.startsWith('res:')) { const r = item.slice(4); allowedAddedResources.add(r.startsWith('app.media.') ? r : `app.media.${r}`); }
  else { console.error(`--allow-add 条目须带 res:/text: 前缀：${item}`); process.exit(2); }
}
// 材料转写删除登记：条目形如 图片名:理由（合成底图改写为 backgroundColor、装饰图被等价样式替换等）；
// sys.* 令牌（如 sys.color.* 系统色被折平为字面量）与 state.字段名（D2C 组件融合模板的噪声 @State，如 toolbarList）
// 按原样登记，不给它加 app.media. 前缀。
const allowedDropped = new Map();
for (const item of allowDrop.split(',').filter(Boolean)) {
  const at = item.indexOf(':');
  if (at <= 0) { console.error(`--allow-drop 条目须为 图片名:删除理由 形式：${item}`); process.exit(2); }
  const dropName = item.slice(0, at);
  allowedDropped.set(dropName.startsWith('sys.') || dropName.startsWith('state.') ? dropName : `app.media.${dropName}`, item.slice(at + 1));
}
// 标题带悬浮图片保留登记：条目形如 图片名:理由。首选改法是收编进系统组件插槽，此通道仅限用户裁定的装饰叠放。
const allowedTitlebarFloat = new Map();
for (const item of allowTitlebarFloat.split(',').filter(Boolean)) {
  const at = item.indexOf(':');
  if (at <= 0) { console.error(`--allow-titlebar-float 条目须为 图片名:理由 形式：${item}`); process.exit(2); }
  allowedTitlebarFloat.set(`app.media.${item.slice(0, at)}`, item.slice(at + 1));
}
const [beforePath, afterPath] = files;
if (!beforePath || files.length > 2 || (resourceMapPath && !afterPath) || (planCheckPath && afterPath)) {
  console.error('用法: node scan.mjs <原文件.ets> [新文件.ets] [--resource-map resource-map.json] [--allow 图片名,text:文字] [--allow-state 字段名] [--allow-add res:图片名,text:文字] [--allow-geometry "文字"] [--allow-drop 图片名:删除理由] [--allow-margin "例外理由"] [--allow-titlebar-float 图片名:理由] [--allow-translucent "理由"] [--allow-shape-bar "理由"] [--allow-page-bg "理由"] [--dsl dsl.json] | --plan-check <计划.json> <原文件.ets>');
  process.exit(2);
}
const before = readFileSync(beforePath, 'utf8');
const after = afterPath ? readFileSync(afterPath, 'utf8') : null;
let resourceNames = new Map();
if (resourceMapPath) {
  try {
    const map = await loadResourceMap(resourceMapPath);
    if (!map.codeFiles.includes(resolve(afterPath))) throw new Error('映射表不包含本次输出代码');
    assertNoResourceCapture(resourceReferences(before), map.names);
    resourceNames = map.names;
  } catch (error) { console.error(`图片映射无效：${error.message}`); process.exit(1); }
}

// ---- 计划完整性：原稿引用必须全部改名登记（mappings）或声明有意删除（dropped）----
if (planCheckPath) {
  const bare = (r) => r.replace(/^app\.media\./, '');
  let plan;
  try { plan = JSON.parse(readFileSync(planCheckPath, 'utf8')); }
  catch (error) { console.error(`计划文件无法解析：${error.message}`); process.exit(1); }
  if (plan.version !== 1 || !Array.isArray(plan.mappings)) { console.error('不支持的计划格式：需要 version 1 和 mappings 数组'); process.exit(1); }
  const mapped = new Set(plan.mappings.map((m) => bare(m.oldReference ?? '')));
  // dropped 兼容两种形态：legacy 字符串、结构化 { name|oldReference, reason, replacedBy? }。结构化条目缺 name/reason 直接判无效。
  const dropped = new Set(); const droppedEntries = []; let droppedBad = 0, droppedLegacy = 0;
  for (const d of plan.dropped ?? []) {
    if (typeof d === 'string') { dropped.add(d); droppedLegacy += 1; }
    else if (d && typeof d === 'object' && !Array.isArray(d)) {
      const name = bare(d.oldReference ?? d.name ?? d.reference ?? '');
      if (!name || !d.reason) droppedBad += 1;
      else { dropped.add(name); droppedEntries.push({ name, reason: d.reason, replacedBy: d.replacedBy ?? '' }); }
    } else droppedBad += 1;
  }
  const refs = [...new Set(resourceReferences(before).filter((r) => r.startsWith('app.media.')).map(bare))];
  const missing = refs.filter((r) => !mapped.has(r) && !dropped.has(r));
  const stale = [...dropped].filter((d) => !refs.includes(d));
  console.log('## 计划完整性（改名登记 ∪ dropped 须覆盖原稿全部媒体引用）\n');
  console.log(`- 原稿引用 ${refs.length} 项；改名登记 ${mapped.size}；dropped ${dropped.size}（结构化 ${droppedEntries.length}${droppedLegacy ? `；legacy 字符串 ${droppedLegacy}，建议升级为 { "name": 图片名, "reason": 理由, "replacedBy": "转写去向" } 结构` : ''}）`);
  if (droppedBad) console.log(`- 结构缺陷：${droppedBad} 个 dropped 条目无效（结构化条目必须 { "name": 图片名, "reason": 必填理由, "replacedBy": "转写去向，可选" }）`);
  if (droppedEntries.length) {
    console.log('- 材料转写登记：');
    for (const d of droppedEntries) console.log(`    ${d.name}：${d.reason}${d.replacedBy ? `；转写去向 ${d.replacedBy}` : ''}`);
  }
  if (missing.length) {
    console.log(`- 缺口：${missing.length}（补进 mappings 换语义名，或进 dropped 声明有意删除，再走 --allow 登记）`);
    for (const r of missing) console.log(`    ${r}`);
  } else {
    console.log('- 一致  全部引用已覆盖');
  }
  if (stale.length) console.log(`- 提示  dropped 声明了原稿不存在的引用：${stale.join('、')}`);
  process.exit(missing.length || droppedBad ? 1 : 0);
}

// codegen 给区域起名用的固定词表。
const CODEGEN_NAMES = ['BackgroundLayer', 'StatusBar', 'CardArea', 'ContentArea', 'BottomBar', 'HomeIndicator', 'IconItem'];

const uniq = (xs) => [...new Set(xs)].sort();
const all = (text, re) => [...text.matchAll(re)].map((m) => m[1]);

function contracts(text) {
  return {
    资源引用: resourceReferences(text),
    可见文字: uniq(all(text, /\bText\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g)),
    '@node 锚点': uniq(all(text, /\/\/\s*@node\s+(\S+)/g)),
    '@region 边界': all(text, /^\s*\/\/ @region (region_[a-f0-9]{12} (?:begin|end))\s*$/gm),
    '@State 字段': uniq(all(text, /@State\s+(\w+)/g)),
    'onClick 数量': (text.match(/\.onClick\(/g) || []).length,
    '状态分支数': (text.match(/\bif\s*\(\s*this\./g) || []).length,
  };
}

// 从组件声明行开始，取它的 Modifier 链：带 { } 的先跳过块体。
function chainAt(lines, i) {
  let depth = 0;
  let j = i;
  for (;; j += 1) {
    for (const ch of lines[j] ?? '') {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
    }
    if (depth <= 0 || j >= lines.length - 1) break;
  }
  const chain = [];
  for (let k = j + 1; k < lines.length && lines[k].trim().startsWith('.'); k += 1) chain.push(lines[k].trim());
  return chain;
}

// ---- 几何断言（文本配对 · 卡片零缩放）----
// @Builder 区块：名字 + 括号平衡体。字符串里的花括号按普通字符处理（与全文件其余检查同一健壮级别）。
function builderBlocks(text) {
  const out = [];
  const re = /@Builder\s*\r?\n\s*(\w+)\s*\(\s*\)\s*\{/g;
  for (const m of text.matchAll(re)) {
    let depth = 1, k = m.index + m[0].length;
    while (k < text.length && depth > 0) {
      if (text[k] === '{') depth += 1;
      else if (text[k] === '}') depth -= 1;
      k += 1;
    }
    out.push({ name: m[1], body: text.slice(m.index, k) });
  }
  return out;
}

const builderTextSet = (body) => uniq(all(body, /\bText\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g));

// 设计画布宽：build() 后第一个数字 width（codegen 根 Stack 的画布值）。
function canvasWidth(text) {
  const m = /build\(\)\s*\{[\s\S]*?\.width\(\s*([\d.]+)\s*\)/.exec(text);
  return m ? Number(m[1]) : 360;
}

// 背景（width × height × backgroundColor）三元组：视觉卡片的机器指纹。
function bgTriples(body) {
  const lines = body.split('\n');
  const arg = (c) => c.slice(c.indexOf('(') + 1, c.lastIndexOf(')')).trim().replace(/^['"]|['"]$/g, '');
  const out = [];
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!/^(Stack|Column|Row|Flex)\(/.test(t)) return;
    const chain = chainAt(lines, i);
    const w = chain.find((c) => /^\.width\(/.test(c));
    const h = chain.find((c) => /^\.height\(/.test(c));
    const bg = chain.find((c) => /^\.backgroundColor\(/.test(c));
    if (w && h && bg) out.push({ w: arg(w), h: arg(h), c: arg(bg) });
  });
  return out;
}

// 色值归一：Color.White 与 '#FFFFFF'、'#FFF' 视为同一颜色，避免改写字面量打断指纹配对。
const normColor = (c) => {
  const s = c.trim().replace(/['"]/g, '').toUpperCase();
  const named = { 'COLOR.WHITE': '#FFFFFF', 'COLOR.BLACK': '#000000', 'COLOR.TRANSPARENT': '#00000000' };
  if (named[s]) return named[s];
  if (/^#[0-9A-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return s;
};

// 新稿背景指纹：width + backgroundColor 即可配对；.height 允许缺省（内容自适应是正确改写，不得因此漏检）。
function bgPairs(body) {
  const lines = body.split('\n');
  const arg = (c) => c.slice(c.indexOf('(') + 1, c.lastIndexOf(')')).trim().replace(/^['"]|['"]$/g, '');
  const out = [];
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!/^(Stack|Column|Row|Flex)\(/.test(t)) return;
    const chain = chainAt(lines, i);
    const w = chain.find((c) => /^\.width\(/.test(c));
    const bg = chain.find((c) => /^\.backgroundColor\(/.test(c));
    if (!w || !bg) return;
    const h = chain.find((c) => /^\.height\(/.test(c));
    out.push({ w: arg(w), h: h ? arg(h) : undefined, c: arg(bg) });
  });
  return out;
}

// 原稿与新稿按可见文字集一一配对的 Builder 里，不能出现“小卡背景 → '100%' 展开”。
function geometryFindings(before, after, allowedTexts) {
  const canvas = canvasWidth(before);
  const threshold = canvas * 0.9;
  const bBy = new Map(), aBy = new Map(), bCount = new Map(), aCount = new Map();
  for (const b of builderBlocks(before)) {
    const key = JSON.stringify(builderTextSet(b.body));
    if (key === '[]') continue;
    bBy.set(b.name, key); bCount.set(key, (bCount.get(key) ?? 0) + 1);
  }
  for (const a of builderBlocks(after)) {
    const key = JSON.stringify(builderTextSet(a.body));
    if (key === '[]') continue;
    aBy.set(a.name, key); aCount.set(key, (aCount.get(key) ?? 0) + 1);
  }
  const textsOf = (body) => builderTextSet(body);
  const findings = [];
  for (const [aName, key] of aBy) {
    if (aCount.get(key) !== 1 || bCount.get(key) !== 1) continue;
    const bName = [...bBy].find(([, k]) => k === key)?.[0];
    if (!bName) continue;
    const bBody = builderBlocks(before).find((b) => b.name === bName)?.body;
    const aBody = builderBlocks(after).find((b) => b.name === aName)?.body;
    if (!bBody || !aBody) continue;
    const texts = textsOf(aBody);
    if (texts.some((t) => allowedTexts.has(t))) continue; // 已登记的有意展开
    for (const o of bgTriples(bBody)) {
      const oW = Number(o.w), oH = Number(o.h);
      if (!Number.isFinite(oW) || !Number.isFinite(oH) || oW >= threshold) continue; // 原宽近整幅的容器不在此例
      for (const n of bgPairs(aBody)) {
        if (normColor(n.c) !== normColor(o.c)) continue;
        const expanded = n.w === '100%' || n.h === '100%';
        if (!expanded) continue;
        const other = (v, o0) => v === undefined || v.includes('100%') || (Number.isFinite(Number(v)) && Math.abs(Number(v) - o0) <= 2);
        if (other(n.w, oW) && other(n.h, oH)) {
          findings.push({ text: texts[0] ?? aName, from: `${o.w}×${o.h} ${o.c}`, to: `宽 ${n.w} 高 ${n.h}`, builder: `${bName}→${aName}` });
        }
      }
    }
  }
  return findings;
}

// ---- 系统栏硬门（对照模式）：顶部状态栏时间文字必须消失；用户裁定保留须 --allow-add text: 登记 ----
function statusBarBlockers(text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    const m = /\bText\(\s*(['"])(\d{1,2}:\d{2}(?::\d{2})?)\1\s*\)/.exec(line);
    if (m) out.push({ 位置: `L${i + 1}`, 内容: m[2], kept: allowedAddedTexts.has(m[2]) });
  });
  return out;
}

// ---- 布局反模式硬门：width('100%') 与水平 margin 写在同一修饰链 ----
// Center 对齐轴会把水平 margin 折进居中计算：x = (W − (w+mL+mR))/2 + mL，w='100%' 时 x=0，
// 两侧边距被吞、卡片贴满全宽。两侧留白只能用父级 padding 或 .constraintSize({ maxWidth }) 表达。
function marginAntiPatterns(text) {
  const lines = text.split('\n');
  const out = [];
  lines.forEach((line, i) => {
    if (!/^\s*\.margin\(\s*\{/.test(line)) return;
    const values = [...line.matchAll(/\b(left|right)\s*:\s*([-\d.]+)/g)].map((m) => Number(m[2]));
    if (!values.some((v) => Number.isFinite(v) && v !== 0)) return;
    for (let k = i - 1; k >= 0 && i - k <= 40; k -= 1) {
      const t = lines[k].trim();
      if (t === '') continue;
      if (!t.startsWith('.')) break; // 修饰链被组件行截断，width 不在本链
      if (/^\.width\(\s*['"]100%['"]\s*\)/.test(t)) {
        out.push({ 位置: `L${i + 1}`, 内容: line.trim() });
        break;
      }
    }
  });
  return out;
}

// ---- 标题带悬浮图硬门：系统标题组件存在时，顶部区域不得再用绝对坐标悬浮 Image ----
// codegen 已知缺陷：设计稿把头像叠加在 EditableTitleBar 上，生成"系统组件 + 独立悬浮 Image"，
// 运行时系统组件的文字照常渲染在原位，与悬浮头像同带重叠。正确改法是传入插槽
// （如 EditableTitleBar 的 imageItem 左侧头像）或整组改手工分组后走锚定改写。
function titleBarFloatBlockers(text) {
  if (!/\b(EditableTitleBar|EditableTitleBarV2|ComposeTitleBar)\s*\(/.test(text)) return [];
  const lines = text.split('\n');
  const out = [];
  lines.forEach((line, i) => {
    const m = /Image\(\s*\$r\(\s*'app\.media\.([\w.]+)'\s*\)\s*\)/.exec(line);
    if (!m) return;
    for (let k = i + 1; k < lines.length && k - i <= 12; k += 1) {
      const t = lines[k].trim();
      if (t === '') continue;
      if (!t.startsWith('.')) break;
      const tops = [...t.matchAll(/\b(top|y)\s*:\s*([-\d.]+)/g)].map((x) => Number(x[2]));
      if (/^\.position\(\s*\{/.test(t) && tops.length) {
        if (Math.min(...tops) <= 160) out.push({ 位置: `L${i + 1}`, 名字: `app.media.${m[1]}`, 内容: `${t}（源自 Image L${i + 1}）` });
        break;
      }
    }
  });
  return out;
}

// ---- 近透明填充硬门：低 alpha 背景色必须搭配 .backdropBlur（毛玻璃折平产物守卫）----
// 复合组拍平会把"backdrop blur dock + 低 alpha 填充纱"折成孤立的近透明 backgroundColor，
// 灰底上不可见。修复按 references/arkui-patterns.md：对照 dsl.json 逐层重建
// .backdropBlur(N) + 填充纱（alpha 分支须采样拍平 PNG 判定）；确无底层的设计实底须改实色。
const LOW_ALPHA_MAX = 0x33; // 8 位 ARGB 且 alpha≤0x33（约 20%）视为近透明
function lowAlphaFillBlockers(text) {
  const lines = text.split('\n');
  const out = [];
  lines.forEach((line, i) => {
    const m = /\.backgroundColor\(\s*["']#([0-9A-Fa-f]{8})["']\s*\)/.exec(line);
    if (!m || parseInt(m[1].slice(0, 2), 16) > LOW_ALPHA_MAX) return;
    let hasBlur = false;
    for (let k = i - 1; k >= 0 && i - k <= 40; k -= 1) {
      const t = lines[k].trim();
      if (t === '') continue;
      if (!t.startsWith('.')) break;
      if (/^\.backdropBlur\(/.test(t)) hasBlur = true;
    }
    for (let k = i + 1; k < lines.length && k - i <= 15 && !hasBlur; k += 1) {
      const t = lines[k].trim();
      if (t === '') continue;
      if (!t.startsWith('.')) break;
      if (/^\.backdropBlur\(/.test(t)) hasBlur = true;
    }
    if (!hasBlur) out.push({ 位置: `L${i + 1}`, 内容: `${line.trim()}（alpha 0x${m[1].slice(0, 2).toUpperCase()}）` });
  });
  return out;
}

// ---- 形状手势条硬门：无 Image 的细长圆角胶囊默认按系统手势条阻断 ----
// 旧手势条分类器只认 Image 形（底边进入底部 50vp 的整宽/居中图片）；codegen 也会产出
// Stack/Row + backgroundColor 的形状绘制版本，漏检即被润色保留。删除后响应登记；业务控件走例外。
const SHAPE_BAR_W_MIN = 40, SHAPE_BAR_W_MAX = 280, SHAPE_BAR_H_MAX = 8;
function shapeGestureBlockers(text) {
  const lines = text.split('\n');
  const out = [];
  lines.forEach((line, i) => {
    if (!/^\s*(Stack|Column|Row)\(\s*\{?\s*$/.test(line)) return;
    let w = 0, h = 0, hasBg = false, hasRadius = false;
    for (let k = i + 1; k < lines.length && k - i <= 15; k += 1) {
      const t = lines[k].trim();
      if (t === '') continue;
      if (!t.startsWith('.')) break;
      const wm = /^\.width\(\s*([\d.]+)\s*\)/.exec(t);
      if (wm) w = Number(wm[1]);
      const hm = /^\.height\(\s*([\d.]+)\s*\)/.exec(t);
      if (hm) h = Number(hm[1]);
      if (/^\.backgroundColor\(/.test(t)) hasBg = true;
      if (/^\.borderRadius\(/.test(t)) hasRadius = true;
    }
    if (w >= SHAPE_BAR_W_MIN && w <= SHAPE_BAR_W_MAX && h > 0 && h <= SHAPE_BAR_H_MAX && hasBg && hasRadius) {
      out.push({ 位置: `L${i + 1}`, 内容: `${line.trim()} … ${w}×${h} 圆角胶囊` });
    }
  });
  return out;
}

// ---- 百分比宽硬门：width('100%') 必须挂在有定宽父级（链上 .width/.layoutWeight）的容器上 ----
// 11.1 翻车形态：聊天气泡壳容器贴内容、无宽度、仅 constraintSize({ minWidth: 设计气泡宽 }) 保底，
// 子级 Text 再写 .width('100%')——百分比在不定宽（贴内容）父级上解析失真：短文案撑不出设计宽、
// 长文案压不回，气泡宽度整体失控。文字壳的正确口径见 relative-layout.md「文字壳容器」：
// 去 width 让文字自然撑大，封顶换行用 .constraintSize({ maxWidth: 可用宽 })。
// 该组合是错误写法本体，与引号边界同类，无登记豁免。
function pctOnHugParentBlockers(text) {
  const lines = text.split('\n');
  const out = [];
  const CONTAINERS = new Set(['Row', 'Column', 'Stack', 'Flex', 'List', 'Grid', 'RelativeContainer']);
  const openerOf = (s) => /^\s*[A-Za-z_]\w*\s*\(.*\{\s*$/.test(s);
  lines.forEach((line, i) => {
    if (!/^\s*\.width\(\s*['"]100%['"]\s*\)/.test(line)) return;
    const w = line.match(/^\s*/)[0].length;
    // 1) 沿本节点修饰链向上：点行跳过；第一条非点行是内容闭合 }（带孩子的容器）或调用收口（叶）。
    let k = i - 1, seenClose = false, closeIndent = 0, openerIdx = -1, leafTop = -1, leafIndent = 0;
    while (k >= 0 && i - k <= 400) {
      const t = lines[k], tr = t.trim();
      if (tr === '' || tr.startsWith('//')) { k -= 1; continue; }
      const ind = t.match(/^\s*/)[0].length;
      if (!seenClose) {
        if (ind === w && tr.startsWith('.')) { k -= 1; continue; }
        if (tr === '}') { seenClose = true; closeIndent = ind; k -= 1; continue; } // 本节点带孩子的块已闭合（闭括号缩进=调用行缩进，两种链缩进惯例下都成立）
        leafTop = k; leafIndent = ind; break; // 叶：Text("…") 或多行调用的 }) 行
      }
      if (openerOf(t) && ind === closeIndent) { openerIdx = k; break; } // 本节点调用行
      k -= 1;
    }
    if (seenClose && openerIdx < 0) return;
    const nodeIndent = seenClose ? closeIndent : leafIndent;
    const nodeTop = seenClose ? openerIdx : leafTop;
    if (nodeTop < 0) return;
    // 2) 从节点顶向上找最近的低缩进容器开块行 = 直接父级（中间行全是更深缩进，不会误中兄弟）。
    let parentIdx = -1, parentName = '', parentIndent = 0;
    for (let q = nodeTop - 1; q >= 0 && nodeTop - q <= 400; q -= 1) {
      const t = lines[q], tr = t.trim();
      if (tr === '' || tr.startsWith('//') || /=>\s*\{\s*$/.test(tr)) continue;
      const ind = t.match(/^\s*/)[0].length;
      if (ind < nodeIndent && openerOf(t)) {
        const nm = /^\s*([A-Za-z_]\w*)\s*\(/.exec(t)?.[1] ?? '';
        if (!CONTAINERS.has(nm)) return; // build()/滚动视口/自定义组件等，静态判不了宽度，保守跳过
        parentIdx = q; parentName = nm; parentIndent = ind; break;
      }
    }
    if (parentIdx < 0) return;
    // 3) 找父级闭合 } 之后缩进相同的连续点行 = 父级修饰链；有 .width/.layoutWeight 即定宽，百分比合法。
    let closeIdx = -1;
    for (let q = parentIdx + 1; q < lines.length && q - parentIdx <= 600; q += 1) {
      const t = lines[q], tr = t.trim();
      if (tr === '' || tr.startsWith('//')) continue;
      const ind = t.match(/^\s*/)[0].length;
      if (ind === parentIndent && tr === '}') { closeIdx = q; break; }
      if (ind <= parentIndent) break;
    }
    if (closeIdx < 0) return;
    const chain = [];
    for (let q = closeIdx + 1; q < lines.length && q - closeIdx <= 40; q += 1) {
      const t = lines[q], tr = t.trim();
      if (tr === '' || tr.startsWith('//')) continue;
      const ind = t.match(/^\s*/)[0].length;
      if (ind >= parentIndent && ind <= parentIndent + 2 && tr.startsWith('.')) chain.push(tr); else break; // 兼容链对齐/链+2 两种缩进惯例
    }
    if (chain.some((c) => /^\.width\(/.test(c) || /^\.layoutWeight\(/.test(c))) return; // 父级已显式定宽，百分比合法
    const minFloor = chain.find((c) => /^\.constraintSize\(/.test(c) && /minWidth/.test(c));
    out.push({
      位置: `L${i + 1}`,
      内容: `${line.trim()} —— 直接父级 ${parentName} 链上无 .width/.layoutWeight（不定宽/贴内容父级，百分比解析失真：短文案撑不出、长文案压不回）${minFloor ? `；${minFloor} 保底即典型翻车形态（文字壳去 width 自然撑大，封顶换行用 .constraintSize({ maxWidth: 可用宽 })）` : '（文字自然撑大；需封顶换行用 .constraintSize({ maxWidth })，需满宽给父级显式 width/layoutWeight）'}`,
    });
  });
  return out;
}

// ---- 负边距硬门：margin 负值不得用于坐标补偿 ----
// position→流式迁移的翻车形态：把画布绝对坐标"掰"成负 margin（如 margin({ top: -16, left: 40 })
// 硬凑气泡位），依赖父级对齐默认值与测量顺序，基准宽度与其他宽度下位置漂移。空间关系用结构表达
// （Row(头像, Column(名字, 气泡))）；负 margin 仅限设计稿明确的视觉重叠（角标/徽标叠放）且须
// --allow-negmargin "理由" 登记，坐标补偿禁止登记。
function negMarginBlockers(text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    if (!/^\s*\.margin\(\s*\{/.test(line)) return;
    if (/\b(top|left|right|bottom)\s*:\s*-\d/.test(line)) out.push({ 位置: `L${i + 1}`, 内容: line.trim() });
  });
  return out;
}

// ---- 系统组件融合模板硬门：D2C 组件识别阶段注入的演示模板默认值与同区双重转写 ----
// 证据形态（arkUIDSL 融合产物）：ToolBar(activateIndex:0, toolBarList=@State 4×ohos_ic_public_share)、
// menuItems 默认 circle_dashed、演示 Button('toast of the TOPMOST type') 等。同区双重转写指同一
// 容器内系统组件模板层与 DSL 视觉转写行并存（双层同位渲染，悬浮/遮挡缺陷）。处置二选一：语义不匹配
// 整层删除模板（组件+@State+import，视觉行保留）；语义匹配则用真实 DSL 内容逐项替换默认值。确属设计
// 内容须 --allow-template "理由" 登记。
function templateDefaultBlockers(text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    if (/ohos_ic_public_share/.test(line)) out.push({ 位置: `L${i + 1}`, 内容: `${line.trim().slice(0, 72)} —— 系统组件融合模板默认 share 图标（非设计内容）` });
  });
  return out;
}

function toolBarDoubleBlockers(text) {
  const lines = text.split('\n');
  const out = [];
  const visual = /(Text\("[^"]+"\)|Image\(\$r\(|Button\('[^']+'\))/;
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(\s*)ToolBar\(/.exec(lines[i]);
    if (!m) continue;
    const w = m[1].length;
    // 从 ToolBar 节点向后作结构近邻扫描：遇缩进小于 ToolBar 行即出本层容器（限 60 行防泄漏到下一 Builder）。
    let hit = null;
    for (let j = i + 1; j < lines.length && j - i <= 60; j += 1) {
      const t = lines[j], tr = t.trim();
      if (tr === '' || tr.startsWith('//')) continue;
      const ind = t.match(/^\s*/)[0].length;
      if (ind < w) break;
      if (/^(@Builder|\s*@Builder)/.test(t)) break;
      if (visual.test(tr)) { hit = `${tr.slice(0, 56)}（L${j + 1}）`; break; }
    }
    if (hit) out.push({ 位置: `L${i + 1}`, 内容: `ToolBar 与视觉转写行同容器并存 —— 双重转写（可见证据 ${hit}）` });
  }
  return out;
}

// ---- 设计背景硬门：删全屏背景图须把设计底色转写到页面级背景 ----
// D2C 把整页底色（dsl 全画布 bg 节点，常见浅灰 #F1F3F5）出成 BackgroundLayer 全屏 Image；
// 润色删图折平时若沿用白底兜底，白卡落白底全部隐形（历史漏检缺陷）。本门要求新稿以等效
// 背景色或保留的全屏背景 Image 承接；有意背离设计须 --allow-page-bg "理由" 登记。
function designBg(dslFile) {
  let dsl;
  try { dsl = JSON.parse(readFileSync(dslFile, 'utf8')); }
  catch (error) { return { error: `dsl.json 无法解析：${error.message}` }; }
  const frames = [], bgNodes = [];
  const walk = (node) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node && typeof node === 'object') {
      if (node.type === 'FRAME' && node.box) frames.push(node);
      const bc = node.style?.background_color;
      if (bc && typeof bc.red === 'number' && typeof bc.green === 'number' && typeof bc.blue === 'number' && node.box) bgNodes.push(node);
      if (node.children) walk(node.children);
    }
  };
  walk(dsl.content);
  if (!bgNodes.length) return { color: null };
  const canvas = frames.sort((x, y) => (y.box.width ?? 0) * (y.box.height ?? 0) - (x.box.width ?? 0) * (x.box.height ?? 0))[0]?.box;
  const area = (b) => (b?.width ?? 0) * (b?.height ?? 0);
  const full = bgNodes.filter((n) => (n.box.x ?? 0) <= 1 && (n.box.y ?? 0) <= 1 && (!area(canvas) || area(n.box) / area(canvas) >= 0.95));
  const pick = full.find((n) => n.name === 'bg') ?? full.sort((x, y) => area(y.box) - area(x.box))[0] ?? bgNodes[0];
  const bc = pick.style.background_color;
  const hex2 = (v) => Math.round(v).toString(16).toUpperCase().padStart(2, '0');
  const rgb = `${hex2(bc.red)}${hex2(bc.green)}${hex2(bc.blue)}`;
  const alpha = typeof bc.alpha === 'number' ? bc.alpha : 1;
  return { color: alpha >= 0.999 ? `#${rgb}` : `#${hex2(alpha * 255)}${rgb}`, node: pick.key ?? pick.name ?? 'bg', name: pick.name ?? '' };
}
// 新稿里出现过的背景色字面量（归一后）。`$r(...)` 资源令牌不算色值。
function bgColorLiterals(text) {
  return [...uniq(all(text, /\.backgroundColor\(\s*['"]([^'"]+)['"]\s*\)/g).map(normColor)),
    ...uniq(all(text, /\.backgroundColor\(\s*(Color\.\w+)\s*\)/g).map(normColor))];
}
// 原稿中的全屏背景 Image 引用（≥300×≥400 数字宽高，即 BackgroundLayer 模式）。
function fullCanvasImages(text) {
  const lines = text.split('\n');
  const out = [];
  lines.forEach((line, i) => {
    if (!/^Image\(\s*\$r\('app\.media\.[^']+'\)\s*\)/.test(line.trim())) return;
    const chain = chainAt(lines, i);
    const num = (prop) => Number(chain.map((c) => new RegExp(`^\\.${prop}\\(\\s*([\\d.]+)\\s*\\)`).exec(c)).find(Boolean)?.[1] ?? 0);
    if (num('width') >= 300 && num('height') >= 400) out.push(/app\.media\.([^']+)'/.exec(line.trim())[1]);
  });
  return out;
}

// ---- PNG 采样（转写色校验用）：8 位深、非隔行、colorType 0/2/3/4/6 ----
function decodePng(file) {
  const buf = readFileSync(file);
  if (buf.length < 16 || buf.readUInt32BE(0) !== 0x89504E47) return { error: '非 PNG 文件' };
  let pos = 8, width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  const idat = [];
  let plte = Buffer.alloc(0), trns = null;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; colorType = data[9]; interlace = data[12]; }
    else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += len + 12;
  }
  if (depth !== 8 || interlace !== 0) return { error: `暂不支持 bit=${depth}/interlace=${interlace}` };
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) return { error: `暂不支持 colorType=${colorType}` };
  let raw;
  try { raw = inflateSync(Buffer.concat(idat)); } catch { return { error: 'zlib 解压失败' }; }
  const stride = width * channels;
  const out = Buffer.allocUnsafe(height * stride);
  let src = 0;
  for (let y = 0; y < height; y += 1) {
    if (src + stride + 1 > raw.length) return { error: '像素数据截断' };
    const filter = raw[src];
    const row = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? out[row + x - channels] : 0;
      const b = y > 0 ? out[row - stride + x] : 0;
      const c = (x >= channels && y > 0) ? out[row - stride + x - channels] : 0;
      let v = raw[src + 1 + x];
      if (filter === 1) v = (v + a) & 0xFF;
      else if (filter === 2) v = (v + b) & 0xFF;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 0xFF;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xFF;
      }
      out[row + x] = v;
    }
    src += stride + 1;
  }
  const pixel = (x, y) => {
    const o = y * stride + x * channels;
    if (colorType === 6) return [out[o], out[o + 1], out[o + 2], out[o + 3]];
    if (colorType === 2) return [out[o], out[o + 1], out[o + 2], 255];
    if (colorType === 4) return [out[o], out[o], out[o], out[o + 1]];
    if (colorType === 3) { const i = out[o] * 3; return [plte[i] ?? 0, plte[i + 1] ?? 0, plte[i + 2] ?? 0, trns ? (trns[out[o]] ?? 255) : 255]; }
    return [out[o], out[o], out[o], 255];
  };
  return { width, height, pixel };
}

// 内部 5×5 网格采样（避开圆角与边缘阴影），返回中位色与逐通道极差。
function sampleInterior(file) {
  const img = decodePng(file);
  if (img.error) return img;
  const xs = [], ys = [];
  for (let i = 0; i < 5; i += 1) {
    xs.push(Math.min(img.width - 1, Math.round(img.width * (0.2 + 0.15 * i))));
    ys.push(Math.min(img.height - 1, Math.round(img.height * (0.2 + 0.15 * i))));
  }
  const pts = [];
  for (const y of ys) for (const x of xs) pts.push(img.pixel(x, y));
  const pick = (i) => { const v = pts.map((p) => p[i]).sort((m, n) => m - n); return v[(v.length - 1) >> 1]; };
  const spread = (i) => Math.max(...pts.map((p) => p[i])) - Math.min(...pts.map((p) => p[i]));
  return { color: [0, 1, 2, 3].map(pick), spread: [0, 1, 2, 3].map(spread) };
}

function residuals(text, timeTextAsResidual) {
  const lines = text.split('\n');
  const out = [];

  // 根容器仍锁在设计画布上：build() 里第一个非 Scroll 容器带数字宽高。
  const buildAt = lines.findIndex((l) => /^\s*build\(\)\s*\{/.test(l));
  for (let i = buildAt + 1; buildAt >= 0 && i < lines.length; i += 1) {
    const m = /^\s*(Stack|Column|Row|RelativeContainer|Flex)\(/.exec(lines[i]);
    if (!m) continue;
    const chain = chainAt(lines, i);
    const w = chain.find((c) => /^\.width\(\s*[\d.]+\s*\)/.test(c));
    const h = chain.find((c) => /^\.height\(\s*[\d.]+\s*\)/.test(c));
    if (w && h) out.push({ 项: '根容器是固定画布', 位置: `L${i + 1}`, 内容: `${m[1]} ${w} ${h}` });
    break;
  }

  lines.forEach((line, i) => {
    for (const n of line.match(/-?\d+\.\d{6,}/g) ?? []) out.push({ 项: '浮点噪声', 位置: `L${i + 1}`, 内容: n });
  });

  const builders = [];
  lines.forEach((line, i) => {
    if (/^\s*@Builder\s*$/.test(line)) {
      const m = /^\s*(\w+)\s*\(/.exec(lines[i + 1] ?? '');
      if (m) builders.push({ name: m[1], line: i + 2 });
    }
  });
  for (const b of builders) {
    if (/_\d+$/.test(b.name)) out.push({ 项: '编号后缀的 Builder 名', 位置: `L${b.line}`, 内容: b.name });
    else if (CODEGEN_NAMES.includes(b.name)) out.push({ 项: '沿用 codegen 词表的名字（核对是否属实）', 位置: `L${b.line}`, 内容: b.name });
  }

  const regions = all(text, /\/\/\s*#region\s+(.+)/g).map((s) => s.trim());
  for (const r of uniq(regions)) {
    const n = regions.filter((x) => x === r).length;
    if (n > 1) out.push({ 项: '重复的 #region', 位置: '-', 内容: `${r} ×${n}` });
  }

  // flex 父容器里带固定宽度的单行文字：宽度是从设计稿量的，换字体或语言会截断。
  const stack = [];
  lines.forEach((line, i) => {
    const t = line.trim();
    const open = /^(Row|Column|Flex|Stack|Scroll|RelativeContainer|List|Grid)\b.*\{\s*$/.exec(t);
    if (open) stack.push(open[1]);
    if (/^Text\(/.test(t)) {
      const chain = chainAt(lines, i);
      const w = chain.find((c) => /^\.width\(\s*[\d.]+\s*\)/.test(c));
      const parent = stack[stack.length - 1];
      if (w && (parent === 'Row' || parent === 'Column' || parent === 'Flex')) {
        out.push({ 项: 'flex 容器里文字宽度写死', 位置: `L${i + 1}`, 内容: `${t} ${w}` });
      }
    }
    if (t.startsWith('}') && stack.length) {
      const closes = (t.match(/}/g) || []).length - (t.match(/{/g) || []).length;
      for (let k = 0; k < closes; k += 1) stack.pop();
    }
  });

  // 单文件模式的提示性检查；对照模式下时间文字是硬门（见「系统栏」节），不再重复列残留。
  if (timeTextAsResidual) {
    // 顶部系统状态栏的时间文字（如 "08:08"/'9:41'）：状态栏默认由系统呈现；
    // 用户裁定在页面内恢复状态栏时，须用 --allow-add text:xx 逐条登记放行。
    lines.forEach((line, i) => {
      const t = /\bText\(\s*(['"])(\d{1,2}:\d{2}(?::\d{2})?)\1\s*\)/.exec(line);
      if (t && !allowedAddedTexts.has(t[2])) out.push({ 项: '疑似状态栏时间文字（须删，或 --allow-add text: 登记）', 位置: `L${i + 1}`, 内容: t[2] });
    });
  }

  // 设计稿里画的系统手势条：不超过 8vp 高、40vp 以上宽的图片。只是疑似，按 codegen-output.md 核对。
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!/^Image\(\s*\$r\('app\.media\.[^']+'\)\s*\)/.test(t)) return;
    const chain = chainAt(lines, i);
    const num = (prop) => Number(chain.map((c) => new RegExp(`^\\.${prop}\\(\\s*([\\d.]+)\\s*\\)`).exec(c)).find(Boolean)?.[1] ?? 0);
    const w = num('width'), h = num('height');
    if (h > 0 && h <= 8 && w >= 40) out.push({ 项: '疑似系统手势条（核对）', 位置: `L${i + 1}`, 内容: `${t} ${w}×${h}` });
  });

  // 疑似近整宽背景装饰图：大面积 + 固定数字宽高 + 绝对定位，通常是漏掉的铺满改写。
  // 只做提示：内容照片出血构图也会命中，按 relative-layout.md 铺满规则逐个核对。
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!/^Image\(\s*\$r\('app\.media\.[^']+'\)\s*\)/.test(t)) return;
    const chain = chainAt(lines, i);
    const num = (prop) => Number(chain.map((c) => new RegExp(`^\\.${prop}\\(\\s*([\\d.]+)\\s*\\)`).exec(c)).find(Boolean)?.[1] ?? 0);
    const w = num('width'), h = num('height');
    const pos = chain.find((c) => c.startsWith('.position('));
    if (w >= 300 && h >= 400 && pos) out.push({ 项: '疑似近整宽背景图（按铺满规则核对）', 位置: `L${i + 1}`, 内容: `${t} ${w}×${h} ${pos}` });
  });

  // 坐标是整屏坐标，页面要整屏布局；宿主 EntryAbility 已经设了整屏时可以忽略这一条。
  if (!/setWindowLayoutFullScreen\(\s*true\s*\)/.test(text)) {
    out.push({ 项: '页面没有整屏布局（宿主已设整屏时忽略）', 位置: '-', 内容: '未找到 setWindowLayoutFullScreen(true)' });
  }

  return out;
}

// 引号边界：`'…"`（单开双闭）的字符串会吞掉后续代码，契约数字随之全部失真。
function quoteDefects(text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    const m = /'[^'\r\n]*"[),;]/.exec(line);
    if (m) out.push(`L${i + 1}  ${m[0]}`);
  });
  return out;
}

let broken = false;
for (const [label, text] of after ? [['原文件', before], ['新文件', after]] : [['原文件', before]]) {
  const defects = quoteDefects(text);
  console.log(`## 文件完整性（${label}）\n`);
  if (!defects.length) console.log('- 无引号边界缺陷');
  for (const d of defects) {
    broken = true;
    console.log(`- ${d}（单引号串以双引号收尾，会吞掉后续代码，先修复再谈契约）`);
  }
  console.log('');
}

if (after) {
  const a = contracts(before);
  const b = contracts(after);
  console.log('## 契约（必须一致）\n');
  for (const key of Object.keys(a)) {
    if (key === '@region 边界') {
      const ok = a[key].length === b[key].length && a[key].every((marker, index) => marker === b[key][index]);
      if (!ok) broken = true;
      console.log(`- ${ok ? '一致' : '不一致'}  ${key}（${a[key].length} → ${b[key].length}，顺序与次数必须一致）`);
      continue;
    }
    if (key === 'onClick 数量') {
      // 允许按 interaction.md 新增示意交互，禁止减少原稿已有的点击逻辑。
      const ok = b[key] >= a[key];
      if (!ok) broken = true;
      console.log(`- ${ok ? '一致' : '不一致'}  ${key}（${a[key]} → ${b[key]}，允许新增，禁止减少）`);
      continue;
    }
    if (key === '@State 字段') {
      // 允许开关行绑定/选中态扩展模式登记新增 @State（--allow-state），禁止删除原稿已有状态；
      // D2C 组件融合模板的噪声 @State（如 toolbarList）经 --allow-drop state.字段名:理由 登记删除。
      const stateDropped = (x) => allowedDropped.has(`state.${x}`);
      const lost = a[key].filter((x) => !b[key].includes(x));
      const lostOk = lost.filter(stateDropped);
      const lostBad = lost.filter((x) => !stateDropped(x));
      const added = b[key].filter((x) => !a[key].includes(x));
      const addedOk = added.filter((x) => allowedStates.has(x));
      const addedBad = added.filter((x) => !allowedStates.has(x));
      const ok = lostBad.length === 0 && addedBad.length === 0;
      if (!ok) broken = true;
      console.log(`- ${ok ? '一致' : '不一致'}  ${key}（${a[key].length} → ${b[key].length}，新增须 --allow-state 登记；模板噪声 @State 删除走 --allow-drop state.字段名 登记，业务状态禁止删除）`);
      if (lostOk.length) console.log(`    已允许删除（--allow-drop state.* 模板噪声登记）：${lostOk.map((x) => `${x}（${allowedDropped.get(`state.${x}`) ?? ''}）`).join('、')}`);
      if (lostBad.length) console.log(`    丢失：${lostBad.join('、')}`);
      if (addedBad.length) console.log(`    未登记新增：${addedBad.join('、')}（开关行绑定/扩展模式的新增 @State 须在 --allow-state 登记放行）`);
      if (addedOk.length) console.log(`    已允许新增（--allow-state 登记）：${addedOk.join('、')}`);
      continue;
    }
    if (typeof a[key] === 'number') {
      const ok = a[key] === b[key];
      if (!ok) broken = true;
      console.log(`- ${ok ? '一致' : '不一致'}  ${key}（${a[key]} → ${b[key]}）`);
      continue;
    }
    const expected = key === '资源引用' ? a[key].map((ref) => resourceNames.get(ref) ?? ref) : a[key];
    const allowedLost = key === '资源引用' ? new Set([...allowedResources, ...allowedDropped.keys()]) : key === '可见文字' ? allowedTexts : new Set();
    const allowedMore = key === '资源引用' ? allowedAddedResources : key === '可见文字' ? allowedAddedTexts : new Set();
    const lost = a[key].filter((x, i) => !b[key].includes(expected[i]) && !allowedLost.has(x));
    const added = b[key].filter((x) => !expected.includes(x));
    const addedOk = added.filter((x) => allowedMore.has(x));
    const addedBad = added.filter((x) => !allowedMore.has(x));
    const ok = lost.length === 0 && addedBad.length === 0;
    if (!ok) broken = true;
    console.log(`- ${ok ? '一致' : '不一致'}  ${key}（${a[key].length} → ${b[key].length}）`);
    if (lost.length) console.log(`    丢失：${lost.slice(0, 10).join('、')}${lost.length > 10 ? ' …' : ''}${key === '资源引用' ? '（重命名已被 --resource-map 抵消仍丢失时，多为文件受损，先看「文件完整性」）' : ''}`);
    if (addedBad.length) console.log(`    新增：${addedBad.slice(0, 10).join('、')}${addedBad.length > 10 ? ' …' : ''}（恢复类新增须在 --allow-add 登记）`);
    if (addedOk.length) console.log(`    已允许新增（--allow-add 登记）：${addedOk.join('、')}`);
    const removedOk = a[key].filter((x, i) => (allowedResources.has(x) || allowedDropped.has(x)) && !b[key].includes(expected[i]));
    if (removedOk.length) {
      const uiPart = removedOk.filter((x) => allowedResources.has(x));
      const dropPart = removedOk.filter((x) => allowedDropped.has(x));
      if (uiPart.length) console.log(`    已允许删除（系统 UI）：${uiPart.join('、')}`);
      for (const x of dropPart) console.log(`    已允许删除（材料转写 --allow-drop）：${x}（${allowedDropped.get(x) ?? ''}）`);
    }
  }

  // ---- 转写色校验硬门：--allow-drop 材料转写登记必须携带真实转写色，写入新稿，并与 assets PNG 采样真值一致 ----
  // AGENTS.md 规则4 的机器口径：折平转写先采样后转写。assets 下有同名 .png 的登记材料，
  // 内部均匀时声明色必须与采样中位一致；非均匀（渐变/纹理）或近全透明降为提示（人工核对）；
  // sys.* 令牌无材料真值，校验"声明色已写入新稿"。占位色（如 #C4C4C4）与真值的偏差在此被机器拦死。
  console.log('## 转写色校验（硬门：登记材料转写须与采样真值一致）\n');
  if (!allowedDropped.size) console.log('- 无登记');
  for (const [droppedRef, dropReason] of allowedDropped) {
    const claim = /#([0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})/.exec(dropReason);
    const isSys = droppedRef.startsWith('sys.');
    const bare = droppedRef.replace(/^app\.media\./, '');
    const asset = resolve(dirname(beforePath), 'assets', `${bare}.png`);
    const hx = (v) => Math.round(v).toString(16).toUpperCase().padStart(2, '0');
    const note = (msg) => console.log(`- 提示  ${droppedRef}：${msg}`);
    if (!isSys && !existsSync(asset)) {
      console.log(`- 跳过  ${droppedRef}：assets 无 ${bare}.png（SVG/无材料），无采样真值`);
      continue;
    }
    if (!claim) {
      if (isSys) { note('理由未带折平色（令牌无材料真值，按登记纪律人工核对）'); continue; }
      const s = sampleInterior(asset);
      if (s.error) { note(`${s.error}，无采样真值`); continue; }
      if (Math.max(...s.spread) > 12) { note(`内部非均匀（spread R${s.spread[0]} G${s.spread[1]} B${s.spread[2]} A${s.spread[3]}），无法机器比色，须人工采样核对`); continue; }
      if (s.color[3] < 8) { note('材料近全透明，无实色可校验'); continue; }
      broken = true;
      console.log(`- 阻断  ${droppedRef}：理由未声明真实转写色；采样真值 #${hx(s.color[3])}${hx(s.color[0])}${hx(s.color[1])}${hx(s.color[2])}，请把真实色写进理由并按此转写（AGENTS.md 规则4）`);
      continue;
    }
    const claimLow = `#${claim[1].toLowerCase()}`;
    const written = after.toLowerCase().includes(claimLow) || (claim[1].length === 6 && after.toLowerCase().includes(`#ff${claim[1].toLowerCase()}`));
    if (!written) {
      broken = true;
      console.log(`- 阻断  ${droppedRef}：声明转写色 #${claim[1].toUpperCase()} 未出现在新稿（转写缺失或写错色）`);
      continue;
    }
    if (isSys) { console.log(`- 通过  ${droppedRef}：折平色 #${claim[1].toUpperCase()} 已登记并写入新稿（令牌无材料真值，登记即口径）`); continue; }
    const s = sampleInterior(asset);
    if (s.error) { note(`${s.error}；声明与写入校验已过，色等效靠登记纪律`); continue; }
    if (Math.max(...s.spread) > 12) { note(`内部非均匀（spread R${s.spread[0]} G${s.spread[1]} B${s.spread[2]} A${s.spread[3]}），无法机器比色，须人工采样核对`); continue; }
    if (s.color[3] < 8) { note('材料近全透明，无实色可校验'); continue; }
    const truth = `#${hx(s.color[3])}${hx(s.color[0])}${hx(s.color[1])}${hx(s.color[2])}`;
    const hex8 = claim[1].length === 8 ? claim[1].toUpperCase() : `FF${claim[1].toUpperCase()}`;
    const dv = (target, i) => Math.abs(parseInt(hex8.slice(i, i + 2), 16) - target);
    const ok = dv(s.color[0], 2) <= 8 && dv(s.color[1], 4) <= 8 && dv(s.color[2], 6) <= 8 && dv(s.color[3], 0) <= 3;
    if (ok) console.log(`- 通过  ${droppedRef}：声明 #${claim[1].toUpperCase()} ≈ 采样真值 ${truth}（内部 5×5 中位）`);
    else { broken = true; console.log(`- 阻断  ${droppedRef}：声明 #${claim[1].toUpperCase()} ≠ 采样真值 ${truth}（须按采样真实色含 alpha 转写，AGENTS.md 规则4）`); }
  }
  console.log('');

  const allowedGeometrySet = new Set(allowGeometry.split(',').filter(Boolean));
  const geo = geometryFindings(before, after, allowedGeometrySet);
  console.log('## 几何（文本配对 · 卡片零缩放）\n');
  if (!geo.length) console.log('- 无背景容器展开突变');
  for (const g of geo) {
    broken = true;
    console.log(`- 突变  “${g.text}”配对区块（${g.builder}）背景容器 ${g.from} → ${g.to}（零缩放口径禁小卡展开；有意改写须 --allow-geometry 登记）`);
  }
  console.log('');

  const sb = statusBarBlockers(after);
  console.log('## 系统栏（硬门：时间文字须删，或 --allow-add text: 用户裁定）\n');
  if (!sb.length) console.log('- 无时间文字残留');
  for (const s of sb) {
    if (s.kept) console.log(`- 已允许保留（--allow-add text: 登记）  ${s.位置}  ${s.内容}`);
    else {
      broken = true;
      console.log(`- 阻断  ${s.位置}  Text("${s.内容}")（顶部状态栏由系统呈现，没有保留豁免；确证删除后 --allow text:${s.内容} 登记放行，用户裁定保留须 --allow-add text:${s.内容}）`);
    }
  }
  console.log('');

  const margins = marginAntiPatterns(after);
  console.log(`## 布局反模式（硬门：width('100%') 与水平 margin 不得同链）\n`);
  if (!margins.length) console.log('- 无命中');
  for (const m of margins) console.log(`- 命中  ${m.位置}  ${m.内容}`);
  if (margins.length && allowMargin) console.log(`- 已放行（--allow-margin 理由）：${allowMargin}`);
  if (margins.length && !allowMargin) {
    broken = true;
    console.log('- 未登记放行（水平边距会被布局/居中计算吞掉，两侧留白改父级 padding 或 .constraintSize({ maxWidth })；用户裁定例外须 --allow-margin "理由" 登记）');
  }
  console.log('');

  const floats = titleBarFloatBlockers(after);
  console.log('## 标题带悬浮图（硬门：系统标题组件存在时不得叠悬浮 Image）\n');
  if (!floats.length) console.log('- 无命中');
  for (const f of floats) {
    if (allowedTitlebarFloat.has(f.名字)) console.log(`- 已放行（--allow-titlebar-float 登记）  ${f.位置}  ${f.名字}（${allowedTitlebarFloat.get(f.名字)}）`);
    else {
      broken = true;
      console.log(`- 阻断  ${f.位置}  ${f.名字}  ${f.内容}（应传入系统组件插槽（如 EditableTitleBar 的 imageItem 左侧头像）或整组改手工分组，禁止绝对坐标悬浮；用户裁定装饰叠放须 --allow-titlebar-float 图片名:理由 登记）`);
    }
  }
  console.log('');

  const trans = lowAlphaFillBlockers(after);
  console.log('## 近透明填充（硬门：低 alpha 背景须搭配 .backdropBlur 或登记）\n');
  if (!trans.length) console.log('- 无命中');
  for (const t of trans) console.log(`- 命中  ${t.位置}  ${t.内容}`);
  if (trans.length && allowTranslucent) console.log(`- 已放行（--allow-translucent 理由）：${allowTranslucent}`);
  if (trans.length && !allowTranslucent) {
    broken = true;
    console.log('- 未登记放行（毛玻璃折平产物只剩近透明纱、灰底上不可见；对照 dsl.json 按 arkui-patterns.md 逐层重建 .backdropBlur + 填充纱，或采样实底后改实色；确无底层须 --allow-translucent "理由" 登记）');
  }
  console.log('');

  const shapes = shapeGestureBlockers(after);
  console.log('## 形状手势条（硬门：无 Image 的细长圆角胶囊默认按系统手势条阻断）\n');
  if (!shapes.length) console.log('- 无命中');
  for (const s of shapes) console.log(`- 命中  ${s.位置}  ${s.内容}`);
  if (shapes.length && allowShapeBar) console.log(`- 已放行（--allow-shape-bar 理由）：${allowShapeBar}`);
  if (shapes.length && !allowShapeBar) {
    broken = true;
    console.log('- 未登记放行（系统手势条无保留豁免，删除该节点后随删资源走 --allow 登记；确证为业务控件（进度条/指示点）须 --allow-shape-bar "理由" 登记）');
  }
  console.log('');

  const pctHug = pctOnHugParentBlockers(after);
  console.log(`## 百分比宽（硬门：width('100%') 须挂在定宽父级上，写法错误无登记豁免）\n`);
  if (!pctHug.length) console.log('- 无命中');
  for (const p of pctHug) {
    broken = true;
    console.log(`- 阻断  ${p.位置}  ${p.内容}`);
  }
  console.log('');

  const negs = negMarginBlockers(after);
  console.log('## 负边距（硬门：margin 负值不得用于坐标补偿）\n');
  if (!negs.length) console.log('- 无命中');
  for (const n of negs) console.log(`- 命中  ${n.位置}  ${n.内容}`);
  if (negs.length && allowNegMargin) console.log(`- 已放行（--allow-negmargin 理由）：${allowNegMargin}`);
  if (negs.length && !allowNegMargin) {
    broken = true;
    console.log('- 未登记放行（坐标补偿改用容器结构表达（Row(头像, Column(名字, 气泡))）后自然通过；负 margin 仅限设计稿明确的视觉重叠（角标/徽标叠放），须 --allow-negmargin "理由" 登记）');
  }
  console.log('');

  const tpls = templateDefaultBlockers(after);
  const tbDups = toolBarDoubleBlockers(after);
  console.log('## 系统组件模板（硬门：D2C 组件识别融合的默认值与双重转写）\n');
  if (!tpls.length && !tbDups.length) console.log('- 无命中');
  for (const p of tpls) console.log(`- 命中  ${p.位置}  ${p.内容}`);
  for (const p of tbDups) console.log(`- 命中  ${p.位置}  ${p.内容}`);
  if ((tpls.length || tbDups.length) && allowTemplate) console.log(`- 已放行（--allow-template 理由）：${allowTemplate}`);
  if ((tpls.length || tbDups.length) && !allowTemplate) {
    broken = true;
    console.log('- 未登记放行（二选一：语义不匹配套路整层删除模板（组件节点+@State+import，DSL 视觉行保留）；语义匹配则用真实 DSL 图标/文案逐项替换默认值。确属设计内容须 --allow-template "理由" 登记，见 interaction.md「系统组件融合」）');
  }
  console.log('');

  // ---- 设计背景硬门：页面级背景须承接设计全画布 bg 节点色 ----
  console.log('## 设计背景（硬门：删全屏背景图须转写等效背景色）\n');
  const dslFile = dslPath ?? resolve(dirname(beforePath), 'dsl.json');
  if (!existsSync(dslFile)) console.log(`- 跳过  未找到 ${dslFile}（--dsl 可显式指定；无设计真值时不阻断）`);
  else {
    const design = designBg(dslFile);
    if (design.error) console.log(`- 跳过  ${design.error}`);
    else if (!design.color) console.log('- 通过  设计稿无全画布背景色节点（画布透明/由系统底色呈现，无页面底色契约）');
    else {
      const beforeBg = fullCanvasImages(before);
      const afterRefs = new Set(resourceReferences(after));
      const kept = beforeBg.map((n) => `app.media.${n}`).filter((r) => afterRefs.has(resourceNames.get(r) ?? r));
      const colors = new Set(bgColorLiterals(after));
      if (kept.length) console.log(`- 一致  设计背景 ${design.color}（${design.node}）由保留的全屏背景图承接：${kept.join('、')}`);
      else if (colors.has(design.color)) console.log(`- 一致  设计背景 ${design.color}（${design.node}）已转写为新稿等效背景色`);
      else if (allowPageBg) console.log(`- 已放行（--allow-page-bg 理由）：${allowPageBg}`);
      else {
        broken = true;
        console.log(`- 阻断  设计背景 ${design.color}（${design.node}）落空：原稿全屏背景图 ${beforeBg.length ? beforeBg.join('、') : '（原稿即未接线）'}未保留，新稿 backgroundColor 色 集 {${[...colors].slice(0, 8).join('、') || '无'}} 无等效色值（删图转写须落根容器 .backgroundColor('${design.color}')——色值取自 dsl background_color 或 PNG 采样；有意背离设计须 --allow-page-bg "理由" 登记）`);
      }
    }
  }
  console.log('');
}

const target = after ?? before;
const rest = residuals(target, !after);
console.log(`## 残留（${after ? '新文件' : '原文件'}，${rest.length} 条，逐条处理或说明保留原因）\n`);
const groups = new Map();
for (const r of rest) groups.set(r.项, [...(groups.get(r.项) ?? []), r]);
for (const [name, items] of groups) {
  console.log(`- ${name}：${items.length}`);
  for (const it of items.slice(0, 8)) console.log(`    ${it.位置}  ${it.内容}`);
  if (items.length > 8) console.log(`    … 另有 ${items.length - 8} 条`);
}
if (!rest.length) console.log('- 无');

process.exit(broken ? 1 : 0);
