// hooks：AI（Claude Code）が作業を終えて返事をしようとしたときに動く。
// コードに未コミットの変更があれば `pnpm check` を実行し、失敗していたら AI に直させる。
//
// - 終了コード 2 で終わると、AI は終わらずに、下のメッセージを受け取って作業を続ける
// - 無限ループを防ぐため、2回目（stop_hook_active が true）は止めずに、開発者への警告だけ出す
// - 前回合格したときと変更内容が同じなら、チェックを省略する（毎回の待ち時間を減らすため）

import { execSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CODE_FILE = /\.(ts|tsx|js|mjs|json|css)$/;

const input = JSON.parse(await readStdin());
const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const git = (args) => execSync(`git ${args}`, { cwd: projectDir, encoding: 'utf8' });

// 変更されたコードのファイル（未コミット・未追跡を含む）
const changed = git('status --porcelain --untracked-files=all')
  .split('\n')
  .map((line) => line.slice(3).trim())
  .filter((file) => CODE_FILE.test(file));
if (changed.length === 0) process.exit(0);

// 変更内容の指紋。前回合格時と同じなら省略する
const fingerprint = createHash('sha256')
  .update(git('diff HEAD'))
  .update(changed.map((f) => (existsSync(join(projectDir, f)) ? readFileSync(join(projectDir, f)) : '')).join('\0'))
  .digest('hex');
const cacheFile = join(
  tmpdir(),
  `claude-tree-check-${createHash('sha256').update(projectDir).digest('hex').slice(0, 12)}`,
);
if (existsSync(cacheFile) && readFileSync(cacheFile, 'utf8') === fingerprint) process.exit(0);

const result = spawnSync('pnpm', ['check'], { cwd: projectDir, shell: true, encoding: 'utf8' });
if (result.status === 0) {
  writeFileSync(cacheFile, fingerprint);
  process.exit(0);
}

const tail = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split('\n').slice(-40).join('\n');
if (input.stop_hook_active) {
  // 2回目：止めずに開発者へ知らせる
  console.log(JSON.stringify({ systemMessage: '⚠ pnpm check が失敗したままです。内容を確認してください。' }));
  process.exit(0);
}
console.error(
  `pnpm check が失敗しています。CLAUDE.md のルールに従い、直してから完了してください。\n\n--- 出力の最後の部分 ---\n${tail}`,
);
process.exit(2);

async function readStdin() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data || '{}';
}
