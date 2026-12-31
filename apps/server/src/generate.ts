import type { ModelAlias, StreamEvent, TreeNode } from '@claude-tree/shared';
import * as db from './db.ts';
import { ClaudeCliProvider } from './llm/claudeCli.ts';
import type { LlmProvider } from './llm/provider.ts';
import {
  buildMergePrompt,
  buildPrompt,
  buildSummarizePrompt,
  createMetaFilter,
  fallbackSummary,
  SUMMARIZE_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
  splitMeta,
} from './prompt.ts';

const provider: LlmProvider = new ClaudeCliProvider();

/** 枝の要約を同時に走らせる上限（利用枠とレート制限への配慮） */
const SUMMARY_CONCURRENCY = 3;

/**
 * userNode の子として assistant ノードを生成する。
 * userNode が統合リクエスト（sources あり）なら、各枝を要約してから統合する。
 * 進捗は emit で通知し、結果は DB に保存する（クライアント切断後も生成は続行）。
 */
export async function generateReply(
  userNode: TreeNode,
  model: ModelAlias,
  emit: (ev: StreamEvent) => void,
  extraCreated: TreeNode[] = [],
): Promise<void> {
  const assistant = db.createNode({
    conversationId: userNode.conversationId,
    parentId: userNode.id,
    role: 'assistant',
    content: '',
    status: 'streaming',
    model,
  });
  emit({ type: 'created', nodes: [...extraCreated, assistant], assistantId: assistant.id });

  const filter = createMetaFilter();
  let visible = '';
  try {
    const prompt = userNode.sources
      ? await prepareMerge(userNode, model, (message) => emit({ type: 'progress', assistantId: assistant.id, message }))
      : buildPrompt(db.getPath(userNode.id));

    const full = await provider.generate({
      system: SYSTEM_PROMPT,
      prompt,
      model,
      onDelta: (chunk) => {
        const text = filter(chunk);
        if (text) {
          visible += text;
          emit({ type: 'delta', assistantId: assistant.id, text });
        }
      },
    });

    const { body, meta } = splitMeta(full);
    const updated: TreeNode[] = [];
    updated.push(
      db.updateNode(assistant.id, {
        content: body,
        summary: meta.summary ?? fallbackSummary(body),
        status: 'done',
      }),
    );
    if (!userNode.summary) {
      updated.push(db.updateNode(userNode.id, { summary: meta.userSummary ?? fallbackSummary(userNode.content) }));
    }
    for (const option of meta.options) {
      updated.push(
        db.createNode({
          conversationId: userNode.conversationId,
          parentId: assistant.id,
          role: 'option',
          content: option,
          summary: option,
          status: 'done',
        }),
      );
    }

    // 最初のやり取りなら会話タイトルを付ける
    const conv = db.getConversation(userNode.conversationId)!;
    const isFirst = userNode.parentId === null && !userNode.sources;
    const conversation = db.updateConversation(conv.id, {
      title:
        isFirst && conv.title === '新しい会話' ? (meta.userSummary ?? fallbackSummary(userNode.content)) : undefined,
    })!;

    emit({ type: 'done', nodes: updated, conversation });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    db.updateNode(assistant.id, { content: visible, status: 'error', summary: 'エラー' });
    emit({ type: 'error', assistantId: assistant.id, message });
  }
}

/**
 * 統合する枝の先端を検証・整理し、共通の祖先（LCA）を求める。
 * 他の選択ノードの祖先になっているノードは、その枝に含まれるので除く。
 */
export function resolveMergeTargets(conversationId: string, nodeIds: string[]) {
  const unique = [...new Set(nodeIds)];
  const paths = unique.map((id) => {
    const node = db.getNode(id);
    if (!node || node.conversationId !== conversationId) throw new Error('ノードが見つかりません');
    if (node.role === 'option') throw new Error('未展開の提案ノードは統合できません');
    if (node.status !== 'done') throw new Error('生成中・エラーのノードは統合できません');
    return db.getPath(id);
  });

  const ancestorIds = new Set(paths.flatMap((p) => p.slice(0, -1).map((n) => n.id)));
  const tips = paths.filter((p) => !ancestorIds.has(p[p.length - 1].id));
  if (tips.length < 2) throw new Error('異なる枝のノードを2つ以上選んでください');

  // 全パスで共通する先頭部分 = 共通の前提
  let common = 0;
  while (tips.every((p) => p[common] && p[common].id === tips[0][common].id)) common++;

  return {
    tipIds: tips.map((p) => p[p.length - 1].id),
    commonPath: tips[0].slice(0, common),
    branchPaths: tips.map((p) => p.slice(common)),
  };
}

/** 統合リクエストから、共通部分と各枝を要約し、統合用のプロンプトを組み立てる */
async function prepareMerge(
  userNode: TreeNode,
  model: ModelAlias,
  progress: (message: string) => void,
): Promise<string> {
  const { commonPath, branchPaths } = resolveMergeTargets(userNode.conversationId, userNode.sources ?? []);

  const jobs: { kind: 'common' | 'branch'; segment: TreeNode[] }[] = [
    ...(commonPath.length ? [{ kind: 'common' as const, segment: commonPath }] : []),
    ...branchPaths.map((segment) => ({ kind: 'branch' as const, segment })),
  ];

  let finished = 0;
  progress(`枝を要約しています（0/${jobs.length}）`);
  const summaries = await mapLimit(jobs, SUMMARY_CONCURRENCY, async (job) => {
    const text = await provider.generate({
      system: SUMMARIZE_SYSTEM_PROMPT,
      prompt: buildSummarizePrompt(job.segment, job.kind),
      model,
      onDelta: () => {},
    });
    progress(`枝を要約しています（${++finished}/${jobs.length}）`);
    return splitMeta(text).body;
  });
  progress('要約をもとに統合しています');

  const offset = commonPath.length ? 1 : 0;
  return buildMergePrompt({
    common: commonPath.length ? summaries[0] : null,
    branches: branchPaths.map((segment, i) => ({
      title: segment.find((n) => n.summary)?.summary ?? `枝${i + 1}`,
      summary: summaries[i + offset],
    })),
    instruction: userNode.content,
  });
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
