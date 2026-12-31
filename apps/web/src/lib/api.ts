import type { Conversation, ModelAlias, StreamEvent, TreeNode } from '@claude-tree/shared';

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

const post = (url: string, body?: unknown) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

export const api = {
  listConversations: () => fetch('/api/conversations').then((r) => json<Conversation[]>(r)),
  createConversation: () => post('/api/conversations').then((r) => json<Conversation>(r)),
  renameConversation: (id: string, title: string) =>
    fetch(`/api/conversations/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title }),
    }).then((r) => json<Conversation>(r)),
  deleteConversation: (id: string) => fetch(`/api/conversations/${id}`, { method: 'DELETE' }),
  listNodes: (id: string) => fetch(`/api/conversations/${id}/nodes`).then((r) => json<TreeNode[]>(r)),

  sendMessage: (conversationId: string, parentId: string | null, content: string, model: ModelAlias) =>
    post(`/api/conversations/${conversationId}/messages`, { parentId, content, model }),
  generate: (nodeId: string, model: ModelAlias) => post(`/api/nodes/${nodeId}/generate`, { model }),
  expand: (optionId: string, model: ModelAlias) => post(`/api/nodes/${optionId}/expand`, { model }),
  merge: (conversationId: string, nodeIds: string[], instruction: string, model: ModelAlias) =>
    post(`/api/conversations/${conversationId}/merge`, { nodeIds, instruction, model }),
};

/** SSE レスポンスを読み、イベントごとに onEvent を呼ぶ */
export async function readStream(res: Response, onEvent: (ev: StreamEvent) => void): Promise<void> {
  if (!res.ok || !res.body) await json(res);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let sep: number;
    // biome-ignore lint/suspicious/noAssignInExpressions: 区切りを順に探す定番の書き方
    while ((sep = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, sep);
      buf = buf.slice(sep + 2);
      const data = chunk
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (data) onEvent(JSON.parse(data) as StreamEvent);
    }
  }
}
