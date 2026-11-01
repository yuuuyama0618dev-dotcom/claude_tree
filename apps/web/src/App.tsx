import { useEffect, useRef, useState } from 'react';
import type { ModelAlias } from '@claude-tree/shared';
import { useStore } from './store';
import { TreeView } from './components/TreeView';
import { ChatView } from './components/ChatView';
import { pathTo } from './lib/tree';
import { pathToMarkdown, saveMarkdown, toFileName } from './lib/markdown';

const MODELS: { value: ModelAlias; label: string }[] = [
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'opus', label: 'Opus' },
  { value: 'haiku', label: 'Haiku' },
];

const WIDTH_KEY = 'claude-tree:left-width';

function Header() {
  const conversations = useStore((s) => s.conversations);
  const currentId = useStore((s) => s.currentId);
  const model = useStore((s) => s.model);
  const busy = useStore((s) => s.busy);
  const { openConversation, newConversation, deleteConversation, renameConversation, setModel } = useStore.getState();
  const current = conversations.find((c) => c.id === currentId);

  return (
    <header className="header">
      <strong className="logo">Claude Tree</strong>
      <select
        value={currentId ?? ''}
        disabled={busy}
        onChange={(e) => void openConversation(e.target.value)}
        className="conv-select"
      >
        {conversations.length === 0 && <option value="">会話がありません</option>}
        {conversations.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </select>
      <button disabled={busy} onClick={() => void newConversation()}>
        ＋ 新しい会話
      </button>
      {current && (
        <>
          <button
            disabled={busy}
            onClick={() => {
              const title = prompt('会話のタイトル', current.title);
              if (title?.trim()) void renameConversation(current.id, title.trim());
            }}
          >
            名前変更
          </button>
          <button
            onClick={() => {
              const { nodes, selectedId } = useStore.getState();
              const path = pathTo(nodes, selectedId);
              if (path.length === 0) return;
              void saveMarkdown(toFileName(current.title), pathToMarkdown(current.title, path, nodes));
            }}
            title="ルート〜選択中のノードまでの会話を Markdown ファイルに保存"
          >
            MD出力
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (confirm(`「${current.title}」を削除しますか？`)) void deleteConversation(current.id);
            }}
          >
            削除
          </button>
        </>
      )}
      <span className="spacer" />
      <label>
        モデル{' '}
        <select value={model} onChange={(e) => setModel(e.target.value as ModelAlias)}>
          {MODELS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
    </header>
  );
}

export function App() {
  const currentId = useStore((s) => s.currentId);
  const [leftWidth, setLeftWidth] = useState(() => {
    try {
      return Number(localStorage.getItem(WIDTH_KEY)) || 480;
    } catch {
      return 480;
    }
  });
  const dragging = useRef(false);

  useEffect(() => {
    void useStore.getState().init();
  }, []);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!dragging.current) return;
      setLeftWidth(Math.min(Math.max(e.clientX, 240), window.innerWidth - 360));
    };
    const up = () => {
      if (!dragging.current) return;
      dragging.current = false;
      document.body.classList.remove('resizing');
      setLeftWidth((w) => {
        try {
          localStorage.setItem(WIDTH_KEY, String(w));
        } catch {
          // 保存できなくても動作には影響しない
        }
        return w;
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, []);

  return (
    <div className="app">
      <Header />
      {currentId ? (
        <main className="split">
          <section className="pane-tree" style={{ width: leftWidth }}>
            <TreeView />
          </section>
          <div
            className="divider"
            onPointerDown={() => {
              dragging.current = true;
              document.body.classList.add('resizing');
            }}
          />
          <section className="pane-chat">
            <ChatView />
          </section>
        </main>
      ) : (
        <div className="welcome">
          <p>会話をツリーで管理するチャットです。</p>
          <button className="primary" onClick={() => void useStore.getState().newConversation()}>
            ＋ 新しい会話を始める
          </button>
        </div>
      )}
    </div>
  );
}
