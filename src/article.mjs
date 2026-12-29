// 原稿（先頭にJSONの設定、その下にMarkdown）の読み込み・点検・組み立て。
import { createHash } from "node:crypto";
import { betErrors, formatCombo, summaryLines, yen } from "./bets.mjs";
import { markdownKey, xLength } from "../extension/text.js";

export const MARGIN_MS = 10 * 60 * 1000; // 発走・締切の10分前を過ぎたら公開しない

const BANNED = [
  /必ず(当た|的中|儲|勝)/, /絶対に?(当た|的中|儲|勝)/, /確実に(当た|的中|儲|勝|稼)/,
  /(的中|回収|勝率)[^。\n]{0,6}保証/, /誰でも[^。\n]{0,8}(稼|儲|勝)/, /(元本|利益)保証/,
  /ノーリスク/, /今だけ|残りわずか/, /借金して/, /(月|日)収\s*[\d０-９]+\s*万/,
];

const FOOTER = {
  keiba: "馬券の購入は20歳になってから。余裕のある資金で、無理のない範囲で楽しみましょう。",
  keirin: "車券の購入は20歳になってから。余裕のある資金で、無理のない範囲で楽しみましょう。",
};

export function parse(source) {
  const m = /^---json\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(source);
  if (!m) throw new Error("原稿の先頭に ---json の設定がありません");
  return { meta: JSON.parse(m[1]), body: m[2].trim() };
}

/** 公開される本文そのもの。買い目と成績は記録から自動で差し込む。 */
export function render({ meta, body }, records) {
  let out = body;
  if (meta.kind === "prediction") {
    const lines = meta.bets.map((b) => `- ${b.type} ${formatCombo(meta.sport, b)}　${yen(b.stake)}`);
    const total = meta.bets.reduce((s, b) => s + b.stake, 0);
    out = out.replaceAll("{{bets}}", [...lines, `- 合計　${yen(total)}`].join("\n"));
  }
  out = out.replaceAll("{{record}}", summaryLines(records.filter((r) => r.sport === meta.sport)).map((l) => `- ${l}`).join("\n"));
  const footer = ["この記事は書き手個人の予想で、的中や利益を約束するものではありません。購入はご自身の判断でお願いします。", FOOTER[meta.sport]];
  if (meta.data_sources?.length) footer.push(`出典：${meta.data_sources.join("、")}`);
  return `${out}\n\n---\n\n${footer.join("\n")}\n`;
}

export function check(article, { records = [], now = Date.now() } = {}) {
  const { meta, body } = article;
  const errors = [], warnings = [];
  const need = (ok, msg) => { if (!ok) errors.push(msg); };

  need(/^[a-z0-9][a-z0-9-]{2,60}$/.test(meta.id ?? ""), "id は半角英数字とハイフンで付けてください");
  need(["prediction", "column"].includes(meta.kind), "kind は prediction（予想）か column（読み物）にしてください");
  need(["keiba", "keirin"].includes(meta.sport), "sport は keiba か keirin にしてください");
  need(typeof meta.title === "string" && meta.title.trim() && meta.title.length <= 100 && !/\n/.test(meta.title), "タイトルは1〜100文字にしてください");
  need(Array.isArray(meta.tags) && meta.tags.length >= 2 && meta.tags.length <= 10, "ハッシュタグは2〜10個にしてください");
  for (const t of meta.tags ?? []) need(/^[0-9A-Za-z_ぁ-ん一-龠々ァ-ヴー]+$/.test(t), `ハッシュタグに使えない文字があります: ${t}`);
  need(typeof meta.x_post === "string" && meta.x_post.trim(), "x_post（X用の文章）がありません");
  need(xLength(meta.x_post ?? "") + 24 <= 280, `x_post が長すぎます（リンク込みで ${xLength(meta.x_post ?? "") + 24}/280）`);

  if (meta.kind === "prediction") {
    if (["keiba", "keirin"].includes(meta.sport)) errors.push(...betErrors(meta.sport, meta.bets));
    need(body.includes("{{bets}}"), "本文に {{bets}} がありません（買い目は記録と一致させるため自動で差し込みます）");
    const r = meta.race ?? {};
    need(r.date && r.venue && r.number, "race に date・venue・number が必要です");
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?\+09:00$/.test(r.deadline ?? "")) errors.push("race.deadline は 2027-01-05T15:40:00+09:00 の形で入れてください");
    else {
      need(r.deadline.startsWith(r.date), "race.date と race.deadline の日付が違います");
      need(Date.parse(r.deadline) - MARGIN_MS > now, "締切の10分前を過ぎています。予想記事としては公開できません");
    }
  }

  if (errors.length) return { errors, warnings };

  const text = render(article, records);
  const all = `${meta.title}\n${text}\n${meta.x_post}`;
  for (const re of BANNED) { const m = re.exec(all); if (m) errors.push(`誇大・あおりの表現があります: 「${m[0]}」`); }
  if (/\{\{.*?\}\}/.test(text)) errors.push("差し込めない {{ }} が残っています");
  if (/^\s*\|.*\|/m.test(text)) errors.push("表は使えません（noteが対応していません。データの転載防止も兼ねます）");
  if (/!\[/.test(text)) errors.push("画像は自動投稿に対応していません");
  if (/<\/?[a-z][^>]*>/i.test(text)) errors.push("HTMLタグは使えません");
  if (/`/.test(text)) errors.push("バッククォートは使えません");
  if (/^#{4,}\s/m.test(text)) errors.push("見出しは ## と ### だけにしてください");
  if (meta.sport === "keiba" && /(坂路|調教|追い切り|[ＣC]W|ウッド)[^。\n]{0,20}\d{2}\.\d/.test(all)) errors.push("調教タイムの数値は転載できません（JRA-VANの投稿ガイドライン）");
  if (meta.sport === "keirin" && (/オッズ[^。\n]{0,10}\d/.test(all) || /\d+(\.\d+)?倍/.test(all))) errors.push("競輪のオッズは掲載しない決まりです（KEIRIN.JPのサイトポリシー）");
  if (meta.sport === "keiba" && !meta.data_sources?.length) warnings.push("data_sources が空です。JRA-VANなどのデータを使った場合は出典を入れてください");
  if (text.length < 600) warnings.push(`本文が短めです（${text.length}文字）`);
  if (!/(私|僕|自分|現地|見て|見た|感じ)/.test(body)) warnings.push("本人の見方や体験が読み取れません。メモにある言葉を入れてください");
  return { errors, warnings, text, sha: digest(meta, text) };
}

/** 承認した内容と公開する内容が同じであることを確かめるための番号。 */
export function digest(meta, text) {
  return createHash("sha256").update(JSON.stringify([meta.id, meta.title, meta.tags, meta.x_post, meta.bets ?? null, meta.race ?? null, text])).digest("hex").slice(0, 10);
}

export function queueEntry(meta, text, sha, now = Date.now()) {
  return {
    id: meta.id, sha, title: meta.title, tags: meta.tags, markdown: text, key: markdownKey(text), x_post: meta.x_post,
    deadline: meta.kind === "prediction" ? meta.race.deadline : null, approved_at: new Date(now).toISOString(),
  };
}
