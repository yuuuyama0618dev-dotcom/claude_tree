import { useEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TreeNode } from '@claude-tree/shared';
import { useStore } from '../store';
import { childrenOf, displaySummary, pathTo, siblingsOf } from '../lib/tree';
import { saveMarkdown, toFileName } from '../lib/markdown';

/** Ctrl/⌘+Enter で送信する入力欄（IME 変換中の Enter を誤送信しないため） */
function Composer({
  initial = '',
  placeholder,
  disabled,
  onSubmit,
  onCancel,
}: {
  initial?: string;
  placeholder: string;
  disabled: boolean;
  onSubmit: (text: string) => void;
  onCancel?: () => void;
}) {
  const [text, setText] = useState(initial);
  const submit = () => {
    if (!text.trim() || disabled) return;
    onSubmit(text);
    setText('');
  };
  return (
    <div className="composer">
      <textarea
        value={text}
        placeholder={placeholder}
        rows={onCancel ? 4 : 3}
        autoFocus={!!onCancel}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
          if (e.key === 'Escape' && onCancel) onCancel();
        }}
      />
      <div className="composer-actions">
        <span className="hint">Ctrl+Enter で送信</span>
        {onCancel && <button onClick={onCancel}>キャンセル</button>}
        <button className="primary" onClick={submit} disabled={disabled || !text.trim()}>
          送信
        </button>
      </div>
    </div>
  );
}

function SiblingSwitcher({ node, siblings }: { node: TreeNode; siblings: TreeNode[] }) {
  const selectBranch = useStore((s) => s.selectBranch);
  if (siblings.length < 2) return null;
  const idx = siblings.findIndex((s) => s.id === node.id);
  return (
    <span className="sibling-switcher">
      <button disabled={idx <= 0} onClick={() => selectBranch(siblings[idx - 1].id)} title="前の分岐">
        ◀
      </button>
      {idx + 1}/{siblings.length}
      <button disabled={idx >= siblings.length - 1} onClick={() => selectBranch(siblings[idx + 1].id)} title="次の分岐">
        ▶
      </button>
    </span>
  );
}

/** 統合リクエストの材料になった枝へのリンク */
function MergeSources({ sources }: { sources: string[] }) {
  const nodes = useStore((s) => s.nodes);
  const select = useStore((s) => s.select);
  return (
    <div className="merge-sources">
      <span>統合元:</span>
      {sources.map((id) => (
        <button key={id} className="merge-source" onClick={() => select(id)} title="この枝を表示">
          {nodes[id] ? displaySummary(nodes[id]) : '（不明なノード）'}
        </button>
      ))}
    </div>
  );
}

function Message({ node, siblings }: { node: TreeNode; siblings: TreeNode[] }) {
  const streamingText = useStore((s) => s.streaming[node.id]);
  const error = useStore((s) => s.errors[node.id]);
  const progress = useStore((s) => s.progress[node.id]);
  const busy = useStore((s) => s.busy);
  const { send, regenerate, select } = useStore.getState();
  const [editing, setEditing] = useState(false);

  const content = node.status === 'streaming' ? (streamingText ?? '') : node.content;

  return (
    <div className={`message role-${node.role}`}>
      <div className="message-header">
        <span className="message-role">{node.sources ? '統合リクエスト' : node.role === 'user' ? 'あなた' : 'Claude'}</span>
        {node.model && <span className="message-model">{node.model}</span>}
        <SiblingSwitcher node={node} siblings={siblings} />
        <span className="message-actions">
          <button onClick={() => select(node.id)} title="ツリーでこのノードを選択（ここから分岐できます）">
            ここから分岐
          </button>
          {node.role === 'user' && !node.sources && (
            <button disabled={busy} onClick={() => setEditing(true)}>
              編集
            </button>
          )}
          {node.role === 'assistant' && node.status !== 'streaming' && (
            <button disabled={busy} onClick={() => regenerate(node.id)}>
              再生成
            </button>
          )}
          {node.role === 'assistant' && node.status === 'done' && (
            <button
              onClick={() => void saveMarkdown(toFileName(node.summary ?? 'claude-tree'), node.content)}
              title="この応答を Markdown ファイルに保存"
            >
              MD保存
            </button>
          )}
        </span>
      </div>
      {editing ? (
        <Composer
          initial={node.content}
          placeholder="編集した内容は新しい分岐として送信されます"
          disabled={busy}
          onCancel={() => setEditing(false)}
          onSubmit={(text) => {
            setEditing(false);
            void send(node.parentId, text);
          }}
        />
      ) : (
        <div className="message-body">
          {node.sources && <MergeSources sources={node.sources} />}
          {progress && !content && <p className="merge-progress">{progress}…</p>}
          {node.role === 'user' ? (
            <p className="user-text">{content}</p>
          ) : (
            <Markdown remarkPlugins={[remarkGfm]}>{content}</Markdown>
          )}
          {node.status === 'streaming' && <span className="cursor">▍</span>}
        </div>
      )}
      {node.status === 'error' && (
        <div className="message-error">
          生成に失敗しました{error ? `: ${error}` : ''}
          <button disabled={busy} onClick={() => regenerate(node.id)}>
            再試行
          </button>
        </div>
      )}
    </div>
  );
}

export function ChatView() {
  const nodes = useStore((s) => s.nodes);
  const selectedId = useStore((s) => s.selectedId);
  const busy = useStore((s) => s.busy);
  const streaming = useStore((s) => s.streaming);
  const { send, expand } = useStore.getState();
  const bottomRef = useRef<HTMLDivElement>(null);

  const children = useMemo(() => childrenOf(nodes), [nodes]);
  const selected = selectedId ? nodes[selectedId] : undefined;
  // option ノード選択時は、その親までを履歴として表示し、提案をカードで示す
  const pickedOption = selected?.role === 'option' ? selected : undefined;
  const path = useMemo(
    () => pathTo(nodes, pickedOption ? pickedOption.parentId : selectedId),
    [nodes, selectedId, pickedOption],
  );
  const last = path[path.length - 1];
  const options = last ? (children.get(last.id) ?? []).filter((n) => n.role === 'option') : [];
  const parentForNew = last?.id ?? null;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [selectedId, path.length, last && streaming[last.id]]);

  return (
    <div className="chat">
      <div className="chat-messages">
        {path.length === 0 && <div className="chat-empty">何でも聞いてみてください。</div>}
        {path.map((n) => (
          <Message key={n.id} node={n} siblings={siblingsOf(children, n)} />
        ))}
        {last && children.get(last.id)?.some((n) => n.role !== 'option') && (
          <div className="branch-note">
            このノードの先には続きがあります。ここで送信すると新しい分岐になります。
          </div>
        )}
        {options.length > 0 && (
          <div className="options">
            <div className="options-title">この先の方向性（AI の提案）</div>
            {options.map((o) => (
              <button
                key={o.id}
                className={`option-button ${pickedOption?.id === o.id ? 'picked' : ''}`}
                disabled={busy}
                onClick={() => expand(o.id)}
              >
                {o.content}
              </button>
            ))}
          </div>
        )}
        <div ref={bottomRef} />
      </div>
      <Composer
        placeholder={parentForNew ? 'この続きにメッセージを送る' : '新しい会話を始める'}
        disabled={busy}
        onSubmit={(text) => void send(parentForNew, text)}
      />
    </div>
  );
}
