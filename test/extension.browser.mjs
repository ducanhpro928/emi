// 拡張機能を本物のChromiumに入れ、noteの編集画面を模した画面で動かす。
// 実行: npm run test:browser（Playwrightが必要）
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import MarkdownIt from "markdown-it";
import { gunzipSync } from "node:zlib";
import { queueEntry } from "../src/article.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const md = new MarkdownIt("commonmark", { html: false, breaks: true, linkify: true }).enable(["strikethrough", "linkify"]);
const dir = mkdtempSync(join(tmpdir(), "note-ext-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=test", "-keyout", join(dir, "k"), "-out", join(dir, "c")], { stdio: "ignore" });

const site = { articles: [], button: "投稿する", alter: false, confirm: true, loggedIn: true, published: [], opened: 0 };
const editorPage = (html) => `<!doctype html><meta charset=utf-8><textarea placeholder="記事タイトル"></textarea>
<div class="ProseMirror" contenteditable="true">${html}</div><button id=go disabled>公開に進む</button>
<script>
const t=document.querySelector('textarea');let title='';t.addEventListener('input',()=>{title=t.value;go.disabled=!title});
setTimeout(()=>{t.value='';title='';go.disabled=true},300); // 本物と同じく、読み込みの最後に空へ戻る
go.onclick=()=>{history.pushState({},'','/notes/ntest1/publish/');document.body.innerHTML='<h1>公開設定</h1><div id=tags></div><input placeholder="ハッシュタグを追加する"><button id=pub>${site.button}</button>';
const i=document.querySelector('input');i.addEventListener('paste',e=>{const a=e.clipboardData.getData('text/plain').split(/\\s+/);if(a.length!==1){e.preventDefault();tags.innerHTML=a.map(x=>'<span>'+x+'</span>').join('')}});
pub.onclick=async()=>{await fetch('/did-publish',{method:'POST',body:JSON.stringify({title,tags:[...tags.children].map(x=>x.textContent)})});${site.after ?? ""};${site.confirm ? "document.body.innerHTML='<p>記事が公開されました</p>'" : ""}}};
</script>`;
const server = createServer({ key: readFileSync(join(dir, "k")), cert: readFileSync(join(dir, "c")) }, (req, res) => {
  const u = new URL(req.url, "https://" + req.headers.host);
  const send = (body, type = "text/html") => { res.writeHead(200, { "content-type": type + "; charset=utf-8", "access-control-allow-origin": "*" }); res.end(body); };
  if (u.host === "api.github.com") return send(JSON.stringify({ articles: site.articles }), "application/json");
  if (u.host === "editor.note.com" && u.pathname === "/new") {
    site.opened++;
    if (!site.loggedIn) { res.writeHead(302, { location: "https://note.com/login" }); return res.end(); }
    const text = gunzipSync(Buffer.from(u.searchParams.get("md_gz"), "base64url")).toString();
    return send(editorPage(md.render(site.alter ? text + "\n余計な文" : text)) + "<script>history.replaceState({},'','/notes/ntest1/edit/')</script>");
  }
  if (u.pathname === "/did-publish") { let b = ""; req.on("data", (c) => (b += c)); return req.on("end", () => { site.published.push(JSON.parse(b)); send("ok"); }); }
  send("<p>他のページ</p>");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

const ext = resolve("extension");
const ctx = await chromium.launchPersistentContext(join(dir, "profile"), {
  channel: "chromium", ignoreHTTPSErrors: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--no-proxy-server", "--ignore-certificate-errors", `--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}`],
});
const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
const popup = await ctx.newPage();
await popup.goto(worker.url().replace("background.js", "popup.html"));

const make = (id, over = {}) => queueEntry({ id, kind: "column", title: `題 ${id}`, tags: ["競馬", "中山金杯"], x_post: "読みました&感想", ...over }, "## 見出し\n\n私の**本命**は7番です。\n\n- 馬連 3-7　500円\n", "sha");
async function run(id, { mode = "auto", wait = 25000, article = make(id), ...over } = {}) {
  Object.assign(site, { button: "投稿する", alter: false, confirm: true, loggedIn: true, after: "", published: [], opened: 0, articles: [article] }, over);
  await popup.evaluate(async (mode) => {
    await chrome.storage.local.set({ jobs: {}, settings: { mode, noteUser: "tester", waitMs: 5000 } });
    await chrome.runtime.sendMessage({ action: "check" });
  }, mode);
  const end = Date.now() + wait;
  for (;;) {
    const job = await popup.evaluate(async (id) => (await chrome.storage.local.get("jobs")).jobs[id], id);
    if (job && job.status !== "running") return job;
    if (Date.now() > end) return job;
    await new Promise((r) => setTimeout(r, 200));
  }
}
const recheck = () => popup.evaluate(() => chrome.runtime.sendMessage({ action: "check" })).then(() => new Promise((r) => setTimeout(r, 1500)));

let failed = 0;
const it = async (name, fn) => { try { await fn(); console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "\n", e.message); } };

await it("自動公開：題・タグ付きで1回だけ公開し、Xの投稿画面を開く", async () => {
  const job = await run("a1");
  assert.equal(job.status, "published", job.error);
  assert.deepEqual(site.published, [{ title: "題 a1", tags: ["競馬", "中山金杯"] }]);
  await new Promise((r) => setTimeout(r, 800));
  const x = ctx.pages().map((p) => p.url()).find((u) => u.startsWith("https://x.com/intent/tweet"));
  assert.equal(new URL(x).searchParams.get("url"), "https://note.com/tester/n/ntest1");
  await recheck();
  assert.equal(site.published.length, 1);
});
await it("確認モード：入力だけして公開しない", async () => {
  const job = await run("b1", { mode: "review" });
  assert.equal(job.status, "filled", job.error);
  assert.equal(site.published.length, 0);
});
await it("締切を過ぎた予想は開きもしない", async () => {
  await run("c1", { wait: 2000, article: { ...make("c1"), deadline: new Date(Date.now() + 5 * 60e3).toISOString() } });
  assert.equal(site.opened, 0);
});
await it("本文が承認内容と違うと公開しない", async () => {
  const job = await run("d1", { alter: true, wait: 25000 });
  assert.equal(job.status, "failed"); assert.equal(site.published.length, 0);
});
await it("ログインしていないと公開せず、理由を示す", async () => {
  const job = await run("e1", { loggedIn: false, wait: 25000 });
  assert.equal(job.status, "failed"); assert.match(job.error, /ログイン/);
});
await it("有料設定などでボタンが違うと公開しない", async () => {
  const job = await run("f1", { button: "有料エリア設定", wait: 25000 });
  assert.equal(job.status, "failed"); assert.equal(site.published.length, 0);
});
await it("公開の結果が不明なら、二度押ししない", async () => {
  const job = await run("g1", { confirm: false, wait: 25000 });
  assert.equal(job.status, "unknown", job.error); assert.equal(site.published.length, 1);
  await recheck();
  assert.equal(site.published.length, 1);
});
await it("初めての投稿：note.comへ移動しても公開済みと判定する", async () => {
  const job = await run("h1", { confirm: false, after: "location.href='https://note.com/notes/ntest1/landing?first_post=true'" });
  assert.equal(job.status, "published", job.error);
});
await it("警告ダイアログで止まっても固まらず、二度押ししない", async () => {
  ctx.pages().forEach((p) => p.on("dialog", () => {}));
  ctx.on("page", (p) => p.on("dialog", () => {})); // 本人が閉じるまで開いたまま
  const job = await run("i1", { confirm: false, after: "alert('失敗')" });
  assert.equal(job.status, "unknown", job.error); assert.equal(site.published.length, 1);
});
if (process.env.SHOT) {
  await popup.setViewportSize({ width: 368, height: 620 });
  await popup.evaluate(() => chrome.storage.local.set({ jobs: { i1: { status: "failed", error: "noteの編集画面が開きません。Chromeでnoteにログインしているか確認してください" } } }));
  await popup.reload(); await popup.evaluate(() => (document.getElementById("config").open = true));
  await popup.screenshot({ path: process.env.SHOT });
}
await ctx.close(); server.close();
process.exit(failed ? 1 : 0);
