#!/usr/bin/env node
import { renameImages } from './lib/image-names.mjs';

if (process.argv.length !== 3) {
  console.error('用法：node rename-images.mjs <图片命名计划.json>');
  process.exitCode = 2;
} else {
  try { console.log(JSON.stringify(await renameImages(process.argv[2]), null, 2)); }
  catch (error) { console.error(`失败：${error.message}`); process.exitCode = 1; }
}
