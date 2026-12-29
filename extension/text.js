// Node（記事の点検）と拡張機能の両方から使う純粋な関数。

/** Markdown記法を外し、文字と数字だけにした照合用の文字列。 */
export function markdownKey(md) {
  return textKey(
    md
      .replace(/^\s*\d+\.\s+/gm, "") // 番号付きリストの番号は本文に残らない
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"),
  );
}

/** 画面から読んだ文章を同じ基準の文字列にする。 */
export function textKey(text) {
  return text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");
}

/** Xの文字数。全角は2、半角は1、URLは23として数える（上限280）。 */
export function xLength(text) {
  let n = 0;
  const rest = text.replace(/https?:\/\/\S+/g, () => ((n += 23), ""));
  for (const ch of rest) {
    const c = ch.codePointAt(0);
    const narrow = c <= 0x10ff || (c >= 0x2000 && c <= 0x200d) || (c >= 0x2010 && c <= 0x201f) || (c >= 0x2032 && c <= 0x2037);
    n += narrow ? 1 : 2;
  }
  return n;
}

export function xIntentUrl(text, url) {
  return "https://x.com/intent/tweet?" + new URLSearchParams({ text: `${text}\n`, url });
}

/** note側の新規作成ページが受け取る形式（gzip + base64url）。 */
export async function gzipBase64Url(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
