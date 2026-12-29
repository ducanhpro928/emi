// 1本の記事をnoteに入力して公開する手順。ブラウザ操作は page 経由で行う。
import { gzipBase64Url, textKey } from "./text.js";
import * as inPage from "./page.js";

export const MARGIN_MS = 10 * 60 * 1000;
export const isExpired = (article, now = Date.now()) => !!article.deadline && Date.parse(article.deadline) - MARGIN_MS <= now;

/**
 * mode: "review" は公開直前で止める。"auto" は公開まで行う。
 * onPhase("publishing") は公開ボタンを押す直前に必ず保存を終える（二重投稿の防止）。
 */
export async function publish(article, { page, mode, onPhase, wait = 40_000, step = 500 }) {
  const until = async (what, fn) => {
    const end = Date.now() + wait;
    for (;;) {
      const v = await fn().catch(() => null); // 画面の切り替わり中は失敗することがある
      if (v) return v;
      if (Date.now() > end) throw new Error(what);
      await new Promise((r) => setTimeout(r, step));
    }
  };

  if (isExpired(article)) throw new Error("締切の10分前を過ぎたため、公開しませんでした");
  await page.open("https://editor.note.com/new?md_gz=" + (await gzipBase64Url(article.markdown)));

  await until("noteの編集画面が開きません。Chromeでnoteにログインしているか確認してください", async () => {
    const s = await page.run(inPage.readEditor);
    return s.ready && textKey(s.body) === article.key ? s : null;
  });
  const { path } = await page.run(inPage.readEditor);
  const noteKey = /^\/notes\/([^/]+)\/edit/.exec(path)?.[1];
  if (!noteKey) throw new Error("記事の番号を読み取れませんでした");
  await onPhase("filling", { noteKey });

  // 編集画面は読み込みの最後にタイトルを空に戻すことがある。続けて2回一致するまで入れ直す
  let kept = 0;
  await until("タイトルを入力できませんでした", async () => {
    if ((await page.run(inPage.readEditor)).title === article.title) return ++kept >= 2;
    kept = 0;
    await page.run(inPage.fillTitle, article.title);
  });
  await until("「公開に進む」ボタンを押せませんでした", async () => (await page.run(inPage.buttonState, "公開に進む")).enabled);
  const before = await page.run(inPage.readEditor);
  if (before.title !== article.title || textKey(before.body) !== article.key) throw new Error("入力された内容が承認した内容と一致しません");
  // 入力の反映が遅れると「タイトル、本文を入力してください」と断られる。保存と移動だけの操作なので押し直してよい
  let clickedAt = 0;
  await until("公開設定の画面が開きません", async () => {
    const s = await page.run(inPage.readPublish);
    if (s.ready && s.path.startsWith(`/notes/${noteKey}/publish`)) return true;
    if (Date.now() - clickedAt > 3000 && (await page.run(inPage.clickButton, "公開に進む"))) clickedAt = Date.now();
  });
  await page.run(inPage.pasteTags, article.tags);
  await until("ハッシュタグを入力できませんでした", async () => {
    const { tags } = await page.run(inPage.readPublish);
    return article.tags.every((t) => tags.includes(t));
  });
  if (mode !== "auto") return { status: "filled", noteKey };

  // 有料設定や予約投稿のときはボタンの名前が変わるので、ここで止まる
  await until("「投稿する」ボタンが見つかりません。公開設定を確認してください", async () => (await page.run(inPage.buttonState, "投稿する")).enabled);
  if (isExpired(article)) throw new Error("締切の10分前を過ぎたため、公開しませんでした");
  await onPhase("publishing", { noteKey });
  await page.run(inPage.clickButton, "投稿する");
  await until("公開できたか確認できませんでした", async () => {
    const { host, path, text } = await page.run(inPage.readPublish);
    // 初めての投稿などでは、完了の表示ではなくnote.comの別ページへ移る
    if (host === "note.com") return path.includes(noteKey) || path.startsWith("/like_reaction_setting");
    return text.includes("記事が公開されました") || text.includes("記事をシェアしてみましょう");
  });
  return { status: "published", noteKey };
}
