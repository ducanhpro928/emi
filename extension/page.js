// noteの編集画面の中で動く関数。chrome.scripting で1つずつ送り込むため、外の変数は使えない。

export function readEditor() {
  const title = document.querySelector('textarea[placeholder="記事タイトル"]');
  const body = document.querySelector('.ProseMirror[contenteditable="true"]');
  return { ready: !!(title && body), title: title?.value ?? "", body: body?.innerText ?? "", path: location.pathname };
}

export function fillTitle(value) {
  const el = document.querySelector('textarea[placeholder="記事タイトル"]');
  el.focus();
  // el.value = … だとReactが変更に気づかないことがあるため、標準の設定処理を直接呼ぶ
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
}

export function buttonState(label) {
  const el = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === label);
  return { found: !!el, enabled: !!el && !el.disabled && el.getAttribute("aria-disabled") !== "true" };
}

export function clickButton(label) {
  const el = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === label);
  if (!el || el.disabled || el.getAttribute("aria-disabled") === "true") return false;
  el.click();
  return true;
}

export function readPublish() {
  const input = document.querySelector('input[placeholder="ハッシュタグを追加する"]');
  // 選んだタグは入力欄と同じ枠に並ぶ。その下の「おすすめのタグ」と取り違えない
  return { ready: !!input, host: location.host, path: location.pathname, text: document.body.innerText, tags: input?.parentElement.innerText ?? "" };
}

export function pasteTags(tags) {
  const el = document.querySelector('input[placeholder="ハッシュタグを追加する"]');
  el.focus();
  const data = new DataTransfer();
  data.setData("text/plain", tags.join(" "));
  el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}
