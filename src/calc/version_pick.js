// 適用年分に対応する版を取り出す。
//
// data/*.json は改正のたびに上書きせず「版」を足していく（data/CLAUDE.md の守ること2）。
// 過年度の試算（修正申告・遺産分割のやり直し）を関与先で出すため、旧年度のデータを消さない。
//
// 「適用終了年」が null の版は現在も有効という意味。該当する版がなければ null を返す。

export function pick_version(versions, nen) {
  return (
    versions.find(
      (v) =>
        nen >= v["適用開始年"] &&
        (v["適用終了年"] === null || nen <= v["適用終了年"]),
    ) ?? null
  );
}

/**
 * 画面を開いたときに選んでおく年分。今日の年にし、収録範囲の外なら近い端に寄せる。
 * ★「収録の最大」を既定にすると、翌年分を年内に足した瞬間に、今年の相談で翌年分が出る。
 */
export function kitei_nen(nen_list, kotoshi) {
  const saidai = Math.max(...nen_list);
  const saisho = Math.min(...nen_list);
  return Math.min(Math.max(kotoshi, saisho), saidai);
}
