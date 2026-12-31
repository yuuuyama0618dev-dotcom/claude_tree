// hooks：AI（Claude Code）がファイルを編集・作成した直後に動く。
// 編集されたファイルの書式を Biome で自動で整える。
// 失敗しても AI の作業は止めない（書式の最終確認は pnpm check で行うため）。

import { spawnSync } from 'node:child_process';
import { extname, relative, resolve } from 'node:path';

const TARGET_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.json', '.css']);

const input = JSON.parse(await readStdin());
const filePath = input.tool_input?.file_path;
const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();

if (filePath && TARGET_EXTENSIONS.has(extname(filePath))) {
  const rel = relative(projectDir, resolve(filePath));
  const outside = rel.startsWith('..') || resolve(rel) === rel;
  const skipped = rel.split(/[\\/]/)[0] === 'node_modules' || rel.split(/[\\/]/)[0] === 'data';
  if (!outside && !skipped) {
    spawnSync('pnpm', ['exec', 'biome', 'check', '--write', '--no-errors-on-unmatched', rel], {
      cwd: projectDir,
      shell: true,
      stdio: 'ignore',
    });
  }
}
process.exit(0);

async function readStdin() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data || '{}';
}
