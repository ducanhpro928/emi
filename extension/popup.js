import { isExpired } from "./publisher.js";

const $ = (id) => document.getElementById(id);
const send = (action, extra = {}) => chrome.runtime.sendMessage({ action, ...extra });
const FIELDS = ["mode", "noteUser", "repo", "branch", "token"];
const LABEL = { running: "作業中", filled: "入力済み。noteの画面で「投稿する」を押してください", published: "公開済み", failed: "失敗", unknown: "公開できたか不明。noteで確認してください" };

function button(text, action, id) {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = async () => { await send(action, { id }); render(); };
  return b;
}

async function render() {
  const { jobs, articles, lastError, settings } = await send("state");
  $("error").hidden = !lastError;
  $("error").textContent = lastError;
  $("list").replaceChildren(...articles.map((a) => {
    const li = document.createElement("li");
    const job = jobs[a.id];
    const status = document.createElement("div");
    status.className = "status";
    status.textContent = job ? LABEL[job.status] : isExpired(a) ? "締切を過ぎたため公開しません" : "待機中";
    li.append(a.title, status);
    if (job?.error) { const e = document.createElement("div"); e.className = "error"; e.textContent = job.error; li.append(e); }
    if (job?.status === "published" && settings.noteUser) li.append(button("Xに投稿", "x", a.id));
    if (["filled", "unknown"].includes(job?.status)) li.append(button("公開した", "published", a.id));
    if (["failed", "unknown", "filled"].includes(job?.status)) li.append(button("やり直す", "retry", a.id));
    return li;
  }));
  if (!articles.length) $("list").textContent = "ありません";
  return settings;
}

$("check").onclick = () => send("check");
$("save").onclick = async () => {
  const settings = Object.fromEntries(FIELDS.map((f) => [f, $(f).value.trim().replace(/^@/, "")]));
  await send("save", { settings });
  $("saved").textContent = "保存しました";
};
chrome.storage.onChanged.addListener(render);
const settings = await render();
for (const f of FIELDS) $(f).value = settings[f];
$("config").open = !settings.noteUser;
