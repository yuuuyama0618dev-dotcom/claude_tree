import type { TreeNode } from '@claude-tree/shared';
import type { NodeMap } from './tree';

/** ファイル名に使えない文字を除く */
export function toFileName(title: string): string {
  const name = title
    .replace(/[\\/:*?"<>|\r\n]+/g, '_')
    .trim()
    .slice(0, 60);
  return `${name || 'claude-tree'}.md`;
}

type SaveFilePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{ createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }> }>;

/**
 * Markdown をファイルに保存する。
 * 保存先を選べるブラウザ（Edge / Chrome）ではダイアログを出し、それ以外はダウンロードする。
 */
export async function saveMarkdown(fileName: string, content: string): Promise<void> {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: fileName,
        types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch (err) {
      if ((err as DOMException).name === 'AbortError') return; // ユーザーがキャンセル
      // それ以外の失敗はダウンロードにフォールバック
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  a.click();
  URL.revokeObjectURL(url);
}

const formatDate = (t: number) => new Date(t).toLocaleString('ja-JP');

/** 本文の見出しを levels 段下げる（会話全体の見出しと階層が衝突しないように）。コードブロック内は変えない */
function demoteHeadings(content: string, levels: number): string {
  let inFence = false;
  return content
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      if (inFence) return line;
      return line.replace(/^(#{1,6})(?=\s)/, (h) => '#'.repeat(Math.min(h.length + levels, 6)));
    })
    .join('\n');
}

/** ルート→選択ノードの会話を Markdown にする */
export function pathToMarkdown(title: string, path: TreeNode[], nodes: NodeMap): string {
  const lines = [`# ${title}`, '', `> 出力日時: ${formatDate(Date.now())}`, ''];
  for (const n of path) {
    if (n.role === 'option') continue;
    if (n.sources) {
      const names = n.sources.map((id) => nodes[id]?.summary ?? id).join(' / ');
      lines.push(`## 統合リクエスト`, '', `- 統合元: ${names}`, `- 指示: ${n.content}`, '');
    } else if (n.role === 'user') {
      lines.push('## あなた', '', demoteHeadings(n.content, 2), '');
    } else {
      lines.push(`## Claude${n.model ? `（${n.model}）` : ''}`, '', demoteHeadings(n.content, 2), '');
    }
  }
  return lines.join('\n');
}
