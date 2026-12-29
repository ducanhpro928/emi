// 買い目の検証と、払戻・回収率の計算。
const TYPES = {
  keiba: { 単勝: [1], 複勝: [1], 馬連: [2], ワイド: [2], 馬単: [2, true], "3連複": [3], "3連単": [3, true] },
  keirin: { "2車複": [2], "2車単": [2, true], ワイド: [2], "3連複": [3], "3連単": [3, true] },
};
const MAX_NUMBER = { keiba: 18, keirin: 9 };

export function betErrors(sport, bets) {
  const types = TYPES[sport];
  if (!types) return [`sport は keiba か keirin にしてください: ${sport}`];
  if (!Array.isArray(bets) || bets.length === 0) return ["買い目がありません"];
  const errors = [];
  const seen = new Set();
  for (const b of bets) {
    const label = `${b.type} ${(b.combo ?? []).join("-")}`;
    const rule = types[b.type];
    if (!rule) { errors.push(`対応していない券種です: ${label}`); continue; }
    if (b.combo?.length !== rule[0]) errors.push(`番号の数が違います: ${label}`);
    else if (new Set(b.combo).size !== b.combo.length) errors.push(`番号が重複しています: ${label}`);
    if (!b.combo?.every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_NUMBER[sport])) errors.push(`番号が範囲外です: ${label}`);
    if (!Number.isInteger(b.stake) || b.stake <= 0 || b.stake % 100) errors.push(`金額は100円単位です: ${label} ${b.stake}`);
    const key = betKey(sport, b);
    if (seen.has(key)) errors.push(`同じ買い目が2つあります: ${label}`);
    seen.add(key);
  }
  return errors;
}

/** 順番を問わない券種は番号を並べ替えてから比べる。 */
function betKey(sport, { type, combo }) {
  const ordered = TYPES[sport][type]?.[1];
  return `${type}:${(ordered ? combo : [...(combo ?? [])].sort((a, b) => a - b)).join("-")}`;
}

export function formatCombo(sport, b) {
  return b.combo.join(TYPES[sport][b.type][1] ? "→" : "-");
}

/** result = { payouts: [{type, combo, per100}], scratched: [番号] } */
export function settle(record) {
  const { sport, bets, result } = record;
  const pay = new Map(result.payouts.map((p) => [betKey(sport, p), p.per100]));
  const scratched = new Set(result.scratched ?? []);
  let stake = 0, back = 0, hits = 0;
  for (const b of bets) {
    if (b.combo.some((n) => scratched.has(n))) continue; // 返還。賭け金にも数えない
    stake += b.stake;
    const per100 = pay.get(betKey(sport, b));
    if (per100) { hits++; back += (b.stake / 100) * per100; }
  }
  return { stake, back, hits, hit: hits > 0, void: stake === 0 };
}

export function resultErrors(record, result) {
  const types = TYPES[record.sport];
  const errors = [];
  if (!Array.isArray(result?.payouts) || result.payouts.length === 0) return ["payouts がありません"];
  for (const p of result.payouts) {
    const rule = types[p.type];
    if (!rule) errors.push(`対応していない券種です: ${p.type}`);
    else if (p.combo?.length !== rule[0]) errors.push(`番号の数が違います: ${p.type}`);
    if (!Number.isInteger(p.per100) || p.per100 < 100) errors.push(`払戻金は100円あたりの整数です: ${p.type}`);
  }
  // 買った券種の払戻が入力されていないと、当たりを外れと数えてしまう
  const have = new Set(result.payouts.map((p) => p.type));
  for (const t of new Set(record.bets.map((b) => b.type))) if (!have.has(t)) errors.push(`${t} の払戻金が未入力です`);
  return errors;
}

export function summarize(records) {
  const s = { races: 0, hits: 0, stake: 0, back: 0, pending: 0 };
  for (const r of records) {
    if (!r.result) { s.pending++; continue; }
    const x = settle(r);
    if (x.void) continue;
    s.races++; s.hits += x.hit ? 1 : 0; s.stake += x.stake; s.back += x.back;
  }
  return { ...s, hitRate: s.races ? s.hits / s.races : null, returnRate: s.stake ? s.back / s.stake : null };
}

const yen = (n) => `${n.toLocaleString("ja-JP")}円`;
const pct = (x) => `${(x * 100).toFixed(1)}%`;

export function summaryLines(records) {
  const s = summarize(records);
  if (!s.races) return ["まだ結果の出た予想はありません。"];
  return [
    `予想したレース：${s.races}`,
    `的中したレース：${s.hits}（的中率 ${pct(s.hitRate)}）`,
    `買い目の合計：${yen(s.stake)}`,
    `払戻の合計：${yen(s.back)}（回収率 ${pct(s.returnRate)}）`,
    ...(s.pending ? [`結果の入力待ち：${s.pending}`] : []),
  ];
}
export { yen };
