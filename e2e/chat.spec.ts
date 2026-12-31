import { expect, type Page, test } from '@playwright/test';

// 画面の自動テスト。本物の人と同じように、ブラウザでクリック・入力して確かめる。
// AI は偽物（決まった答え「（偽物の AI）「〇〇」を受け取りました。」を返す）。

/** 新しい会話を作り、メッセージを送って、回答が表示されるまで待つ */
async function startConversation(page: Page, message: string) {
  await page.goto('/');
  await page.getByRole('button', { name: '＋ 新しい会話', exact: true }).click();
  await sendMessage(page, message);
}

async function sendMessage(page: Page, message: string) {
  const input = page.locator('.chat > .composer textarea');
  await input.fill(message);
  await page.locator('.chat > .composer').getByRole('button', { name: '送信' }).click();
  await expect(page.locator('.chat-messages')).toContainText(`（偽物の AI）「${message}」を受け取りました。`);
}

test('メッセージを送ると、回答が表示され、ツリーにノードが増える', async ({ page }) => {
  await startConversation(page, 'こんにちは');

  // チャット欄：自分の発言と AI の回答
  const messages = page.locator('.chat-messages .message');
  await expect(messages).toHaveCount(2);
  await expect(messages.nth(0)).toContainText('こんにちは');

  // ツリー：発言と回答の2ノード
  await expect(page.locator('.tree-node')).toHaveCount(2);

  // ヘッダー：会話のタイトルが最初の発言から付く
  await expect(page.locator('.conv-select option:checked')).toHaveText('こんにちは');
});

test('回答の裏にあるメタ情報（<meta>…）は、画面に表示されない', async ({ page }) => {
  await startConversation(page, 'メタ情報の確認');
  await expect(page.locator('.chat-messages')).not.toContainText('<meta>');
  await expect(page.locator('.chat-messages')).not.toContainText('user_summary');
});

test('AI の提案ボタンを押すと、その方向で会話が続く', async ({ page }) => {
  await startConversation(page, '選択肢を出して');

  const option = page.getByRole('button', { name: '案Aについて詳しく教えて' });
  await expect(option).toBeVisible();
  await option.click();

  await expect(page.locator('.chat-messages')).toContainText(
    '（偽物の AI）「案Aについて詳しく教えて」を受け取りました。',
  );
});

test('途中から送り直すと分岐になり、◀ ▶ で枝を切り替えられる', async ({ page }) => {
  await startConversation(page, '最初の質問');
  await sendMessage(page, '枝A');

  // 1つ目の回答を選び直して、そこから別の発言を送る → 分岐
  await page.locator('.message.role-assistant').first().getByRole('button', { name: 'ここから分岐' }).click();
  await sendMessage(page, '枝B');

  // 枝Bの発言に「2/2」の切り替えが出る
  const branchMessage = page.locator('.message.role-user').filter({ hasText: '枝B' });
  await expect(branchMessage.locator('.sibling-switcher')).toContainText('2/2');

  // ◀ で枝Aに戻る
  await branchMessage.getByRole('button', { name: '◀' }).click();
  await expect(page.locator('.chat-messages')).toContainText('枝A');
  await expect(page.locator('.chat-messages')).not.toContainText('枝B');

  // ツリーには 発言・回答 ×3 = 6ノード
  await expect(page.locator('.tree-node')).toHaveCount(6);
});

test('ページを再読み込みしても、会話が残っている', async ({ page }) => {
  await startConversation(page, '保存の確認');
  await page.reload();
  await expect(page.locator('.chat-messages')).toContainText('（偽物の AI）「保存の確認」を受け取りました。');
});
