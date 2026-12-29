#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, parse, queueEntry } from "./article.mjs";
import { resultErrors, settle, summaryLines, yen } from "./bets.mjs";

const root = process.env.NOTE_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "..");
const recordsDir = join(root, "records");
const queueFile = join(root, "queue.json");
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const writeJson = (f, v) => writeFileSync(f, JSON.stringify(v, null, 2) + "\n");
const records = () => readdirSync(recordsDir).filter((f) => f.endsWith(".json")).sort().map((f) => readJson(join(recordsDir, f)));
const die = (...lines) => { console.error(lines.join("\n")); process.exit(1); };

const [cmd, target, ...rest] = process.argv.slice(2);
const flag = (name) => { const i = rest.indexOf(name); return i < 0 ? undefined : rest[i + 1]; };

function checked(file) {
  if (!file || !existsSync(file)) die("原稿ファイルが見つかりません: " + file);
  const article = parse(readFileSync(file, "utf8"));
  const result = check(article, { records: records() });
  for (const w of result.warnings) console.error("注意: " + w);
  if (result.errors.length) die(...result.errors.map((e) => "エラー: " + e));
  return { meta: article.meta, ...result };
}

if (cmd === "check") {
  const { meta, text, sha } = checked(target);
  console.log(`# ${meta.title}\n\n${text}\nタグ: ${meta.tags.map((t) => "#" + t).join(" ")}\n\n--- X ---\n${meta.x_post}\n\n承認番号: ${sha}`);
} else if (cmd === "approve") {
  const { meta, text, sha } = checked(target);
  if (flag("--sha") !== sha) die(`承認番号が一致しません。本人が確認した内容から変わっています（現在: ${sha}）`);
  const recordFile = join(recordsDir, meta.id + ".json");
  const queue = readJson(queueFile);
  if (existsSync(recordFile) || queue.articles.some((a) => a.id === meta.id)) die(`${meta.id} は承認済みです。内容を変えるときは新しい id にしてください`);
  const entry = queueEntry(meta, text, sha);
  if (meta.kind === "prediction") {
    const { id, sport, title, race, bets } = meta;
    writeJson(recordFile, { id, sport, title, race, bets, approved_at: entry.approved_at, result: null });
  }
  // 締切を過ぎた予想と、30日より前の読み物は待ち行列から外す
  const now = Date.now();
  queue.articles = queue.articles.filter((a) => (a.deadline ? Date.parse(a.deadline) > now : now - Date.parse(a.approved_at) < 30 * 864e5));
  queue.articles.push(entry);
  writeJson(queueFile, queue);
  console.log(`承認しました: ${meta.id}（${sha}）\ncommit と push をすると、PCのChromeが読み取ります。`);
} else if (cmd === "result") {
  const file = join(recordsDir, basename(target ?? "") + ".json");
  if (!existsSync(file)) die("記録が見つかりません: " + target);
  const record = readJson(file);
  if (record.result && !rest.includes("--force")) die("結果は入力済みです。訂正するときは --force を付けてください");
  const result = JSON.parse(flag("--json") ?? "null");
  const errors = resultErrors(record, result);
  if (errors.length) die(...errors);
  record.result = { ...result, source: result.source ?? null };
  writeJson(file, record);
  const s = settle(record);
  console.log([
    `【結果】${record.race.venue}${record.race.number}R ${record.race.name ?? ""}`.trim(),
    s.void ? "全額返還" : s.hit ? `的中（${s.hits}点）` : "不的中",
    ...(s.void ? [] : [`買い目 ${yen(s.stake)} → 払戻 ${yen(s.back)}（${s.back - s.stake >= 0 ? "+" : "-"}${yen(Math.abs(s.back - s.stake))}）`]),
    "", "通算", ...summaryLines(records().filter((r) => r.sport === record.sport)),
  ].join("\n"));
} else if (cmd === "stats") {
  for (const [sport, name] of [["keiba", "競馬"], ["keirin", "競輪"]]) console.log([`■ ${name}`, ...summaryLines(records().filter((r) => r.sport === sport)), ""].join("\n"));
} else {
  die("使い方:", "  npm run note check drafts/<id>.md", "  npm run note approve drafts/<id>.md -- --sha <承認番号>", "  npm run note result <id> -- --json '<結果>'", "  npm run note stats");
}
