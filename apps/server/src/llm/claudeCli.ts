import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { GenerateRequest, LlmProvider } from './provider.ts';

// Claude Code CLI（Pro/Max ログイン）を子プロセスとして呼ぶプロバイダ。
// 毎回ステートレスに呼び出し、会話の文脈はプロンプトに直列化して渡す。

// 環境変数 → 公式インストーラの既定の場所 → PATH の順に探す
// （インストール直後は、起動済みのターミナルの PATH に反映されていないことがあるため）
const defaultInstallPath = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
const CLAUDE_BIN = process.env.CLAUDE_BIN ?? (existsSync(defaultInstallPath) ? defaultInstallPath : 'claude');

// CLAUDE.md 等を拾わないよう、空の作業ディレクトリで実行する
const workDir = join(tmpdir(), 'claude-tree-cli');
mkdirSync(workDir, { recursive: true });

export class ClaudeCliProvider implements LlmProvider {
  generate({ system, prompt, model, onDelta, signal }: GenerateRequest): Promise<string> {
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--model',
      model,
      '--system-prompt',
      system,
      '--tools',
      '',
      '--strict-mcp-config',
      '--setting-sources',
      '',
      '--no-session-persistence',
    ];

    return new Promise((resolve, reject) => {
      const child = spawn(CLAUDE_BIN, args, { cwd: workDir, signal, windowsHide: true });
      let streamed = '';
      let finalText: string | null = null;
      let errorText: string | null = null;
      let stderr = '';

      child.stderr.on('data', (chunk) => (stderr += chunk));

      createInterface({ input: child.stdout }).on('line', (line) => {
        if (!line.trim()) return;
        // biome-ignore lint/suspicious/noExplicitAny: CLI が返す JSON の形は多様なため
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.type === 'stream_event') {
          const ev = msg.event;
          if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
            streamed += ev.delta.text;
            onDelta(ev.delta.text);
          }
        } else if (msg.type === 'result') {
          if (msg.is_error) errorText = String(msg.result ?? msg.subtype ?? 'unknown error');
          else finalText = typeof msg.result === 'string' ? msg.result : streamed;
        }
      });

      child.on('error', (err) => {
        reject(
          (err as NodeJS.ErrnoException).code === 'ENOENT'
            ? new Error(`Claude CLI が見つかりません（${CLAUDE_BIN}）。PATH か CLAUDE_BIN を確認してください。`)
            : err,
        );
      });

      child.on('close', (code) => {
        if (errorText) return reject(new Error(errorText));
        if (code !== 0 && finalText === null) {
          return reject(new Error(`Claude CLI が終了コード ${code} で終了しました: ${stderr.trim()}`));
        }
        resolve(finalText ?? streamed);
      });

      // 長い履歴でもコマンドライン長制限に掛からないよう、プロンプトは標準入力で渡す
      child.stdin.end(prompt);
    });
  }
}
