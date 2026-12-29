import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import MarkdownIt from "markdown-it";
import { check, parse } from "../src/article.mjs";
import { betErrors, resultErrors, settle, summarize } from "../src/bets.mjs";
import { markdownKey, textKey, xIntentUrl, xLength } from "../extension/text.js";

const now = Date.parse("2027-01-05T10:00:00+09:00");
const meta = (over = {}) => ({
  id: "20270105-nakayama-11", kind: "prediction", sport: "keiba", title: "中山11R 中山金杯の予想", tags: ["競馬", "中山金杯"],
  x_post: "中山金杯の本命と理由を書きました。", data_sources: ["TARGET frontier JV"],
  race: { date: "2027-01-05", venue: "中山", number: 11, name: "中山金杯", deadline: "2027-01-05T15:40:00+09:00" },
  bets: [{ type: "馬連", combo: [7, 3], stake: 500 }, { type: "馬単", combo: [7, 3], stake: 300 }], ...over,
});
const art = (over, body = "## 本命\n\n私の本命は**7番**です。\n\n{{bets}}\n\n{{record}}") => ({ meta: meta(over), body });
const errs = (a) => check(a, { now }).errors.join("\n");

test("正しい原稿は通り、買い目と注意書きが入る", () => {
  const r = check(art(), { now });
  assert.deepEqual(r.errors, []);
  assert.match(r.text, /- 馬連 7-3　500円\n- 馬単 7→3　300円\n- 合計　800円/);
  assert.match(r.text, /20歳になってから/);
  assert.match(r.text, /出典：TARGET/);
  assert.match(r.sha, /^[0-9a-f]{10}$/);
});

test("内容が変わると承認番号も変わる", () => {
  const base = check(art(), { now }).sha;
  assert.notEqual(check(art({ title: "別の題" }), { now }).sha, base);
  assert.notEqual(check(art({ x_post: "別の文" }), { now }).sha, base);
  assert.notEqual(check(art({}, "私の{{bets}}"), { now }).sha, base);
});

test("公開してはいけない原稿を止める", () => {
  assert.match(errs(art({}, "これは必ず当たる\n{{bets}}")), /誇大/);
  assert.match(errs(art({ x_post: "誰でも稼げる" })), /誇大/);
  assert.match(errs(art({}, "|a|b|\n|-|-|\n{{bets}}")), /表は使えません/);
  assert.match(errs(art({}, "坂路で4F 52.3 を出した\n{{bets}}")), /調教タイム/);
  assert.match(errs(art({}, "買い目なし")), /\{\{bets\}\}/);
  assert.match(errs(art({ tags: ["競馬"] })), /ハッシュタグは2/);
  assert.match(errs(art({ tags: ["競馬", "#金杯"] })), /使えない文字/);
  assert.match(errs(art({ x_post: "あ".repeat(129) })), /長すぎ/);
  const keirin = { sport: "keirin", data_sources: [], bets: [{ type: "3連複", combo: [1, 2, 3], stake: 100 }] };
  assert.match(errs(art(keirin, "オッズは 12.3倍\n{{bets}}")), /競輪のオッズ/);
});

test("締切の10分前を過ぎた予想は止める", () => {
  assert.match(check(art(), { now: Date.parse("2027-01-05T15:31:00+09:00") }).errors.join(), /締切の10分前/);
  assert.deepEqual(check(art(), { now: Date.parse("2027-01-05T15:29:00+09:00") }).errors, []);
});

test("買い目の検証", () => {
  assert.deepEqual(betErrors("keirin", [{ type: "2車単", combo: [1, 2], stake: 100 }]), []);
  assert.equal(betErrors("keiba", [{ type: "馬連", combo: [1, 2], stake: 100 }, { type: "馬連", combo: [2, 1], stake: 100 }]).length, 1);
  assert.equal(betErrors("keiba", [{ type: "馬単", combo: [1, 2], stake: 100 }, { type: "馬単", combo: [2, 1], stake: 100 }]).length, 0);
  assert.equal(betErrors("keirin", [{ type: "ワイド", combo: [1, 10], stake: 150 }]).length, 2);
});

test("払戻：順番、返還、的中率、回収率", () => {
  const rec = (bets, result) => ({ sport: "keiba", bets, result });
  const a = rec([{ type: "馬連", combo: [7, 3], stake: 500 }, { type: "馬単", combo: [7, 3], stake: 300 }],
    { payouts: [{ type: "馬連", combo: [3, 7], per100: 1200 }, { type: "馬単", combo: [3, 7], per100: 2500 }] });
  assert.deepEqual(settle(a), { stake: 800, back: 6000, hits: 1, hit: true, void: false });
  const b = rec([{ type: "ワイド", combo: [1, 2], stake: 100 }, { type: "ワイド", combo: [1, 5], stake: 400 }],
    { payouts: [{ type: "ワイド", combo: [3, 4], per100: 300 }], scratched: [5] });
  assert.deepEqual(settle(b), { stake: 100, back: 0, hits: 0, hit: false, void: false });
  const s = summarize([a, b, rec(a.bets, null)]);
  assert.equal(s.races, 2); assert.equal(s.pending, 1); assert.equal(s.hitRate, 0.5); assert.equal(s.returnRate, 6000 / 900);
  assert.match(resultErrors(a, { payouts: [{ type: "馬連", combo: [3, 7], per100: 1200 }] }).join(), /馬単 の払戻金が未入力/);
});

test("Markdownと画面の文章を同じ基準で比べられる", () => {
  const { text } = check(art({}, "## 見出し\n\n1. 一つ目\n2. 二つ目\n\n私は[リンク](https://note.com/)と**太字**\n改行\n\n{{bets}}"), { now });
  const html = new MarkdownIt("commonmark", { html: false, breaks: true, linkify: true }).enable(["strikethrough", "linkify"]).render(text);
  assert.equal(textKey(html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"')), markdownKey(text));
});

test("Xの文字数とリンク", () => {
  assert.equal(xLength("あa"), 3);
  assert.equal(xLength("https://note.com/x/n/abcdefghijklmnopqrstuvwxyz"), 23);
  const u = new URL(xIntentUrl("本命&理由", "https://note.com/u/n/n1"));
  assert.equal(u.searchParams.get("text"), "本命&理由\n");
});

test("CLI：承認番号が違うと止まり、合えば待ち行列と記録に入り、二重承認はできない", () => {
  const root = mkdtempSync(join(tmpdir(), "note-"));
  mkdirSync(join(root, "records")); writeFileSync(join(root, "queue.json"), '{"articles":[]}');
  const d = new Date(Date.now() + 9 * 36e5 + 864e5).toISOString().slice(0, 10);
  const m = meta({ race: { ...meta().race, date: d, deadline: `${d}T15:40:00+09:00` } });
  const file = join(root, "a.md");
  writeFileSync(file, `---json\n${JSON.stringify(m)}\n---\n私の予想\n\n{{bets}}\n`);
  assert.equal(parse(readFileSync(file, "utf8")).meta.id, m.id);
  const run = (...a) => spawnSync("node", ["src/cli.mjs", ...a], { env: { ...process.env, NOTE_ROOT: root }, encoding: "utf8" });
  const sha = /承認番号: (\w+)/.exec(run("check", file).stdout)[1];
  assert.equal(run("approve", file, "--sha", "0000000000").status, 1);
  assert.equal(run("approve", file, "--sha", sha).status, 0);
  assert.equal(run("approve", file, "--sha", sha).status, 1);
  const q = JSON.parse(readFileSync(join(root, "queue.json"), "utf8")).articles;
  assert.equal(q.length, 1); assert.equal(q[0].sha, sha); assert.equal(q[0].deadline, m.race.deadline);
  const res = JSON.stringify({ payouts: [{ type: "馬連", combo: [3, 7], per100: 1000 }, { type: "馬単", combo: [3, 7], per100: 2000 }] });
  const out = run("result", m.id, "--json", res);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /的中（1点）[\s\S]*800円 → 払戻 5,000円（\+4,200円）/);
  assert.equal(run("result", m.id, "--json", res).status, 1);
});
