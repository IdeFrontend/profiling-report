import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const extensions = new Set(['.png', '.svg', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const oldPattern = /^app\.media\.([A-Za-z0-9_]+)$/;
const newPattern = /^app\.media\.([a-z][a-z0-9_]*)$/;
const digest = (data) => createHash('sha256').update(data).digest('hex');
const slash = (path) => path.replaceAll('\\', '/');
const info = async (path) => lstat(path).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
const placeholderFile = fileURLToPath(new URL('../../assets/missing_image.png', import.meta.url));

async function regularFile(path) {
  const found = await info(path);
  if (!found?.isFile() || found.isSymbolicLink()) throw new Error(`资源或代码不是普通文件：${path}`);
  return readFile(path);
}

// Only literal $r(...) calls are rewritten. Comments, quoted text and template
// strings are skipped so visible content cannot change through a text replace.
export function resourceCalls(text) {
  const calls = [];
  const quotedEnd = (at) => {
    const quote = text[at++];
    while (at < text.length) {
      if (text[at] === '\\') { at += 2; continue; }
      if (text[at++] === quote) break;
    }
    return at;
  };
  const trivia = (at) => {
    for (;;) {
      if (/\s/.test(text[at] ?? '') && at < text.length) at += 1;
      else if (text.startsWith('//', at)) { const end = text.indexOf('\n', at + 2); at = end < 0 ? text.length : end + 1; }
      else if (text.startsWith('/*', at)) { const end = text.indexOf('*/', at + 2); at = end < 0 ? text.length : end + 2; }
      else return at;
    }
  };
  for (let at = 0; at < text.length;) {
    const next = trivia(at);
    if (next !== at) { at = next; continue; }
    if (['"', "'", '`'].includes(text[at])) { at = quotedEnd(at); continue; }
    if (text.startsWith('$r', at) && !/[\w$.]/.test(text[at - 1] ?? '') && !/[\w$]/.test(text[at + 2] ?? '')) {
      let start = trivia(at + 2);
      if (text[start] === '(') {
        start = trivia(start + 1);
        if (text[start] === '"' || text[start] === "'") {
          const end = quotedEnd(start), content = text.slice(start + 1, end - 1);
          if (!content.includes('\\') && text[trivia(end)] === ')') calls.push({ reference: content, start: start + 1, end: end - 1 });
          at = end; continue;
        }
      }
    }
    at += 1;
  }
  return calls;
}

export const resourceReferences = (text) => [...new Set(resourceCalls(text).map((call) => call.reference))].sort();

export function replaceResourceReferences(text, names) {
  for (const call of resourceCalls(text).reverse()) {
    if (names.has(call.reference)) text = text.slice(0, call.start) + names.get(call.reference) + text.slice(call.end);
  }
  return text;
}

export function assertNoResourceCapture(references, names) {
  for (const [oldReference, newReference] of names) {
    if (oldReference !== newReference && references.includes(oldReference) && references.includes(newReference)) {
      throw new Error(`新资源名已被原代码使用：${newReference}，请增加页面、状态或用途前缀`);
    }
  }
}

async function mappingsAt(items, base, verifyTargets) {
  if (!Array.isArray(items)) throw new Error('mappings 必须是数组');
  const names = new Map(), owners = new Map(), targets = new Set(), mappings = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') throw new Error('图片映射必须是对象');
    if (item.placeholder !== undefined && typeof item.placeholder !== 'boolean') throw new Error('placeholder 必须是布尔值');
    const oldName = oldPattern.exec(item.oldReference)?.[1], newName = newPattern.exec(item.newReference)?.[1];
    if (!oldName || !newName || !item.source || !item.target || typeof item.reason !== 'string' || !item.reason.trim()) {
      throw new Error('映射需要 oldReference、合法的小写 newReference、source、target 和命名依据 reason');
    }
    if (names.has(item.oldReference) && names.get(item.oldReference) !== item.newReference) throw new Error(`同一原资源映射到多个新名字：${item.oldReference}`);
    if (owners.has(item.newReference) && owners.get(item.newReference) !== item.oldReference) throw new Error(`不同原资源不能共用新名字：${item.newReference}`);
    names.set(item.oldReference, item.newReference); owners.set(item.newReference, item.oldReference);
    const source = resolve(base, item.source), target = resolve(base, item.target);
    const sourceExt = extname(source).toLowerCase(), targetExt = extname(target).toLowerCase();
    if (!extensions.has(sourceExt) || sourceExt !== targetExt || basename(target, extname(target)) !== newName) throw new Error(`文件名必须对应新资源名，且保留图片格式：${target}`);
    if (!item.placeholder && basename(source, extname(source)) !== oldName) throw new Error(`源文件名与原资源引用不对应：${source}`);
    if (targets.has(target)) throw new Error(`目标文件重复：${target}`);
    targets.add(target);
    const data = await regularFile(source), sha256 = digest(data);
    if (item.placeholder && sha256 !== digest(await regularFile(placeholderFile))) throw new Error('占位映射必须使用本 skill 内置的 PNG');
    if (verifyTargets && (item.sha256 !== sha256 || digest(await regularFile(target)) !== sha256)) throw new Error(`图片映射哈希不一致：${target}`);
    mappings.push({ ...item, oldName, newName, originalFile: item.placeholder ? null : basename(source), newFile: basename(target), source, target, sha256 });
  }
  for (const [oldReference, newReference] of names) {
    if (oldReference !== newReference && names.has(newReference)) throw new Error('同一批重命名不能形成资源名链或循环，请选择独立的新名字');
  }
  return { mappings, names };
}

export async function loadResourceMap(path) {
  path = resolve(path);
  const map = JSON.parse(await readFile(path, 'utf8'));
  if (map.version !== 1 || !Array.isArray(map.codeFiles)) throw new Error('不支持的 resource-map.json 格式');
  const result = await mappingsAt(map.mappings, dirname(path), true);
  return { ...result, codeFiles: map.codeFiles.map((file) => resolve(dirname(path), file)) };
}

async function atomicWrite(path, data) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, data); await rename(temporary, path); }
  finally { await rm(temporary, { force: true }); }
}

// 工程资源目录固定为 entry/src/main/resources/base/media：从输出位置向上找
// 含 build-profile.json5 的工程根；找不到工程根或该目录时不同步（返回 null）。
async function detectProjectMedia(from) {
  for (let dir = resolve(from), hops = 0; hops < 10; dir = dirname(dir), hops += 1) {
    if (await info(resolve(dir, 'build-profile.json5'))) {
      const media = resolve(dir, 'entry', 'src', 'main', 'resources', 'base', 'media');
      return (await info(media))?.isDirectory() ? media : null;
    }
  }
  return null;
}

export async function renameImages(planFile) {
  planFile = resolve(planFile);
  const base = dirname(planFile), plan = JSON.parse(await readFile(planFile, 'utf8'));
  if (plan.version !== 1 || !Array.isArray(plan.codeFiles) || !plan.codeFiles.length) throw new Error('计划需要 version: 1 和 codeFiles 数组');
  const codeFiles = [...new Set(plan.codeFiles.map((file) => resolve(base, file)))].sort();
  const outputMap = resolve(base, plan.outputMap ?? 'resource-map.json');
  if (!/(^|[._-])resource-map\.json$/.test(basename(outputMap))) throw new Error('映射表文件名必须以 resource-map.json 结尾，不能覆盖初始稿或清单');
  if (outputMap === planFile || codeFiles.includes(outputMap)) throw new Error('映射表不能覆盖计划或代码');
  const explicitMedia = plan.projectMedia ? resolve(base, plan.projectMedia) : null;
  if (explicitMedia) {
    const st = await info(explicitMedia);
    if (!st?.isDirectory()) throw new Error(`projectMedia 不是已有目录：${explicitMedia}`);
  }
  const projectMedia = explicitMedia ?? await detectProjectMedia(base);
  const { mappings, names } = await mappingsAt(plan.mappings, base, false);
  // 媒体副本位置固定：target 必须位于计划目录的 media/ 子目录，防止与新图散落在组根或上级目录。
  for (const item of mappings) {
    const rel = slash(relative(base, item.target));
    if (!rel.startsWith('media/') || rel.includes('..')) {
      throw new Error(`target 必须位于计划目录的 media/ 子目录（media/<新名>.<ext>），当前：${item.target}`);
    }
  }
  const writes = new Map(), backups = new Map(), foundReferences = new Set();
  for (const file of codeFiles) {
    if (extname(file) !== '.ets' || basename(file) === 'initial.ets') throw new Error('只修改输出 .ets；initial.ets 必须保持原样');
    const before = await regularFile(file), text = before.toString('utf8'), refs = resourceReferences(text);
    assertNoResourceCapture(refs, names);
    refs.forEach((ref) => foundReferences.add(ref));
    const after = Buffer.from(replaceResourceReferences(text, names));
    if (!before.equals(after)) { writes.set(file, after); backups.set(file, before); }
  }
  for (const [oldReference, newReference] of names) {
    if (!foundReferences.has(oldReference) && !foundReferences.has(newReference)) throw new Error(`输出代码中找不到这条静态资源引用：${oldReference}`);
  }
  for (const item of mappings) {
    if (codeFiles.includes(item.target) || item.target === outputMap || item.target === planFile) throw new Error('图片目标与代码或元数据冲突');
    const existing = await info(item.target), data = await regularFile(item.source);
    if (digest(data) !== item.sha256) throw new Error(`源图片在执行中发生变化，未写入：${item.source}`);
    if (existing) {
      if (!existing.isFile() || existing.isSymbolicLink() || digest(await readFile(item.target)) !== item.sha256) throw new Error(`目标图片已存在且内容不同，未覆盖：${item.target}`);
    } else { writes.set(item.target, data); backups.set(item.target, null); }
  }
  const projectCopies = new Map();
  if (projectMedia) {
    for (const item of mappings) {
      const dest = resolve(projectMedia, item.newFile);
      const st = await info(dest);
      if (st) {
        if (!st.isFile() || st.isSymbolicLink()) throw new Error(`projectMedia 中已存在非普通文件：${dest}`);
        const existingDigest = digest(await readFile(dest));
        if (existingDigest !== item.sha256) throw new Error(`projectMedia 中已有同名但内容不同的文件，未覆盖：${dest}`);
      } else {
        const data = await regularFile(item.source);
        if (digest(data) !== item.sha256) throw new Error(`源图片在执行中发生变化，未写入工程：${item.source}`);
        projectCopies.set(dest, data);
      }
    }
  }
  const map = { version: 1, codeFiles: codeFiles.map((file) => slash(relative(dirname(outputMap), file))),
    projectMedia: projectMedia ? slash(relative(dirname(outputMap), projectMedia)) : undefined,
    mappings: mappings.map((item) => ({ ...item, source: slash(relative(dirname(outputMap), item.source)), target: slash(relative(dirname(outputMap), item.target)) })) };
  const mapBody = Buffer.from(JSON.stringify(map, null, 2) + '\n'), oldMap = await info(outputMap);
  if (oldMap && (!oldMap.isFile() || oldMap.isSymbolicLink())) throw new Error('映射表目标不是普通文件');
  const previous = oldMap ? await readFile(outputMap) : null;
  if (!previous?.equals(mapBody)) { writes.set(outputMap, mapBody); backups.set(outputMap, previous); }
  const written = [], projectWritten = [];
  try {
    for (const [path, data] of writes) {
      await mkdir(dirname(path), { recursive: true });
      if (backups.get(path) === null) await writeFile(path, data, { flag: 'wx' });
      else await atomicWrite(path, data);
      written.push(path);
    }
    if (projectMedia) {
      for (const [dest, data] of projectCopies) {
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, data, { flag: 'wx' });
        projectWritten.push(dest);
      }
    }
  } catch (error) {
    for (const dest of projectWritten.reverse()) await rm(dest, { force: true });
    for (const path of written.reverse()) {
      const before = backups.get(path);
      if (before === null) await rm(path, { force: true });
      else await atomicWrite(path, before);
    }
    throw error;
  }
  return { ok: true, map: outputMap, images: mappings.length, codeFiles, written, projectMedia: projectMedia || undefined, projectCopied: projectWritten.length };
}
