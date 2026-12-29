import { isExpired, publish } from "./publisher.js";
import { xIntentUrl } from "./text.js";

const DEFAULTS = { repo: "ducanhpro928/emi", branch: "", token: "", noteUser: "", mode: "review" };
const DAILY_LIMIT = 2;
const STALE_MS = 10 * 60 * 1000;

const load = async () => {
  const { settings = {}, jobs = {}, articles = [], lastError = "" } = await chrome.storage.local.get(["settings", "jobs", "articles", "lastError"]);
  return { settings: { ...DEFAULTS, ...settings }, jobs, articles, lastError };
};
const setJob = async (id, patch) => {
  const { jobs } = await load();
  jobs[id] = { ...jobs[id], ...patch, updatedAt: Date.now() };
  await chrome.storage.local.set({ jobs });
  return jobs[id];
};
const notify = (title, message) => chrome.notifications.create({ type: "basic", iconUrl: "icon.png", title, message }).catch(() => {});

async function fetchQueue({ repo, branch, token }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("リポジトリ名を 所有者/名前 の形で入れてください");
  const url = `https://api.github.com/repos/${repo}/contents/queue.json${branch ? "?ref=" + encodeURIComponent(branch) : ""}`;
  const headers = { Accept: "application/vnd.github.raw+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, cache: "no-store" });
  if (!res.ok) throw new Error(`記事の一覧を取得できません（GitHub ${res.status}）`);
  return (await res.json()).articles;
}

function tabPage() {
  let tabId;
  return {
    async open(url) { tabId = (await chrome.tabs.create({ url, active: true })).id; },
    async run(func, ...args) {
      // 警告ダイアログが出ている間は返事が来ないので、待ち続けない
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("画面が応答しません")), 5000));
      const [r] = await Promise.race([chrome.scripting.executeScript({ target: { tabId }, func, args }), timeout]);
      return r?.result;
    },
  };
}

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const { settings } = await load();
    let articles;
    try {
      articles = await fetchQueue(settings);
      await chrome.storage.local.set({ articles, lastError: "", checkedAt: Date.now() });
    } catch (e) {
      await chrome.storage.local.set({ lastError: e.message });
      return;
    }
    // 途中でChromeが閉じた作業を片付ける。公開ボタンを押した後なら、自動ではやり直さない
    for (const [id, j] of Object.entries((await load()).jobs)) {
      if (j.status === "running" && Date.now() - j.updatedAt > STALE_MS) {
        await setJob(id, { status: j.phase === "publishing" ? "unknown" : "failed", error: "作業の途中で止まりました" });
      }
    }
    for (const article of articles) {
      const { jobs } = await load();
      if (jobs[article.id] || isExpired(article)) continue;
      const today = new Date().toDateString();
      const count = Object.values(jobs).filter((j) => j.startedAt && new Date(j.startedAt).toDateString() === today && j.status !== "failed").length;
      if (count >= DAILY_LIMIT) break;
      await work(article, settings);
    }
  } finally {
    running = false;
  }
}

async function work(article, settings) {
  await setJob(article.id, { status: "running", phase: "opening", startedAt: Date.now(), error: "", title: article.title });
  try {
    const r = await publish(article, { page: tabPage(), mode: settings.mode, wait: settings.waitMs, onPhase: (phase, extra) => setJob(article.id, { phase, ...extra }) });
    await setJob(article.id, r);
    if (r.status === "published") {
      notify("noteに公開しました", article.title);
      await openX(article.id);
    } else notify("公開の準備ができました", "内容を確認して「投稿する」を押してください");
  } catch (e) {
    const { jobs } = await load();
    const unknown = jobs[article.id].phase === "publishing";
    await setJob(article.id, { status: unknown ? "unknown" : "failed", error: e.message });
    notify(unknown ? "公開できたか確認してください" : "公開できませんでした", e.message);
  }
}

/** 文章とリンクが入ったXの投稿画面を開く。投稿ボタンは本人が押す。 */
async function openX(id) {
  const { settings, jobs, articles } = await load();
  const article = articles.find((a) => a.id === id);
  if (!settings.noteUser || !article || !jobs[id]?.noteKey) return false;
  await chrome.tabs.create({ url: xIntentUrl(article.x_post, `https://note.com/${settings.noteUser}/n/${jobs[id].noteKey}`) });
  return true;
}

const actions = {
  check: async () => void tick(),
  retry: async ({ id }) => {
    const { jobs } = await load();
    if (!["failed", "unknown", "filled"].includes(jobs[id]?.status)) return;
    delete jobs[id];
    await chrome.storage.local.set({ jobs });
    void tick();
  },
  published: async ({ id }) => { await setJob(id, { status: "published", error: "" }); await openX(id); },
  x: ({ id }) => openX(id),
  save: ({ settings }) => chrome.storage.local.set({ settings }),
  state: load,
};
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  Promise.resolve(actions[msg.action]?.(msg)).then((r) => reply(r ?? null), (e) => reply({ error: e.message }));
  return true;
});

const schedule = () => chrome.alarms.create("queue", { periodInMinutes: 5, delayInMinutes: 0.5 });
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener(tick);
