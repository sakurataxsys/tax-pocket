// 延滞税・利子税の計算
//
// 根拠条文（原文の所在は data/entaizei.json の「出典」）
//   国税通則法 60条2項  延滞税。法定納期限の翌日から完納日まで年14.6%。
//                       ただし納期限までの期間と、納期限の翌日から2月を経過する日までは年7.3%
//   国税通則法 61条     期間の特例（このツールでは控除しない。該当しうる入力では注意を出す）
//   国税通則法 64条     利子税（延納・物納・申告書の提出期限の延長）
//   国税通則法 10条1項  期間の計算。月で定めた期間は暦に従い、応当日の前日に満了する。
//                       応当日がない月は末日に満了する
//   国税通則法 118条3項 計算の基礎となる税額は1万円未満切捨て
//   国税通則法 119条4項 確定した附帯税は100円未満切捨て。全額1,000円未満なら全額切捨て
//   租税特別措置法 94条 延滞税の割合の特例／93条 利子税の割合の特例／96条2項 計算の過程は1円未満切捨て
//
// ★割合は年ごとに data/entaizei.json から受け取る。式で導かない。
//   令和2年度改正で利子税の式が変わっており（特例基準割合 → 利子税特例基準割合）、
//   1つの式を全年に当てると令和2年分以前を誤るため（同ファイルの注記）。

const MS_PER_DAY = 86400000;

/** "YYYY-MM-DD" → UTC 正午の時刻。正午に固定して夏時間・時差でずれないようにする */
function to_time(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d, 12);
}

/** UTC 正午の時刻 → "YYYY-MM-DD" */
function to_iso(time) {
  const d = new Date(time);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** 日数を足した日付 */
export function add_days(iso, days) {
  return to_iso(to_time(iso) + days * MS_PER_DAY);
}

/** from から to までの日数（両端を含む）。to が from より前なら0 */
export function count_days(from, to) {
  const n = Math.round((to_time(to) - to_time(from)) / MS_PER_DAY) + 1;
  return n > 0 ? n : 0;
}

/**
 * 「kijun の翌日から months 月を経過する日」を求める（国税通則法10条1項2号・3号）。
 *
 * 起算日＝翌日。months 月後の応当する日の**前日**に満了する。
 * 最後の月に応当する日がないときは、その月の末日に満了する。
 *   例）2月：3月15日 → 起算日 3月16日 → 応当日 5月16日 → 前日の 5月15日
 *   例）2月：12月30日 → 起算日12月31日 → 2月に31日はない → 2月末日（28日または29日）
 * 1月（更正・決定の納期限）・2月（低い割合の期間）・12月（期間の特例）の3つに使う。
 */
export function tsuki_keika_bi(kijun, months) {
  const kisan = add_days(kijun, 1);
  const [y, m, d] = kisan.split("-").map(Number);
  const target_month = m + months;
  const ty = y + Math.floor((target_month - 1) / 12);
  const tm = ((target_month - 1) % 12) + 1;
  // その月に応当する日があるか（0日を指定すると前月の末日が返る）
  const matsujitsu = new Date(Date.UTC(ty, tm, 0, 12)).getUTCDate();
  if (d > matsujitsu) {
    // 応当日がない → その月の末日に満了する（前日を取らない）
    return to_iso(Date.UTC(ty, tm - 1, matsujitsu, 12));
  }
  // 応当日の前日
  return add_days(to_iso(Date.UTC(ty, tm - 1, d, 12)), -1);
}

/** 納期限の翌日から2月を経過する日 */
export function ni_tsuki_keika_bi(nokigen) {
  return tsuki_keika_bi(nokigen, 2);
}

/** 土曜・日曜か。期限が当たると翌開庁日に延びる（通則法10条2項）。祝日・年末年始は見ない */
export function is_donichi(iso) {
  const youbi = new Date(to_time(iso)).getUTCDay();
  return youbi === 0 || youbi === 6;
}

/** 適用年の割合を引く */
export function pick_wariai(wariai_list, year) {
  return wariai_list.find((w) => w["適用年"] === year) ?? null;
}

/**
 * 期間を暦年で切り分ける。年ごとに割合が変わるため。
 * 返すのは [{ 年, 開始, 終了, 日数 }]。
 */
export function split_by_year(from, to) {
  if (count_days(from, to) === 0) return [];
  const out = [];
  const from_year = Number(from.slice(0, 4));
  const to_year = Number(to.slice(0, 4));
  for (let y = from_year; y <= to_year; y++) {
    const kaishi = y === from_year ? from : `${y}-01-01`;
    const shuryo = y === to_year ? to : `${y}-12-31`;
    const nissu = count_days(kaishi, shuryo);
    if (nissu > 0) out.push({ 年: y, 開始: kaishi, 終了: shuryo, 日数: nissu });
  }
  return out;
}

/**
 * 1つの期間の税額を積む。
 * 各断片ごとに1円未満を切り捨てる（措置法96条2項「計算の過程における金額に一円未満の端数が
 * 生じたときは、これを切り捨てる」）。合算してから切り捨てると100円の境界で結果が変わる。
 */
function tsumiage(kiso_zeigaku, from, to, ritsu_key, tables) {
  const setting = tables.entaizei["端数処理"];
  const rows = [];
  for (const k of split_by_year(from, to)) {
    const w = pick_wariai(tables.entaizei["割合"], k.年);
    if (!w) return { ok: false, riyu: `${k.年}年の割合が収録されていません。` };
    const ritsu = w[ritsu_key];
    // ★率は小数第1位まで。10倍の整数にして割り算を最後の1回にする。小数のまま掛けると、
    //   ちょうど割り切れる額が真の値をわずかに下回り、切捨てで1円（確定額で100円）落ちることがある
    const gaku = Math.floor(
      (kiso_zeigaku * Math.round(ritsu * 10) * k.日数) / (1000 * setting["1年の日数"]),
    );
    rows.push({ ...k, 割合: ritsu, 適用年表示: w["適用年表示"], 金額: gaku });
  }
  return { ok: true, rows, gokei: rows.reduce((s, r) => s + r.金額, 0) };
}

/**
 * 延滞税の区分。nokigen＝納期限の決まり方、kojo＝通則法61条の期間の特例で除く期間の終わり。
 *   期限内：法定納期限                       特例なし
 *   期限後：提出日（35条2項1号）             特例なし（61条1項は修正申告と更正だけが対象）
 *   修正　：提出日（35条2項1号）             61条1項1号。提出日まで
 *   更正　：通知書が発せられた日の翌日から1月（35条2項2号）  61条1項1号。発せられた日まで
 *   決定　：同上                             特例なし
 *   源泉　：法定納期限（自主納付）           61条3項2号。納付の日まで
 */
export const ENTAIZEI_KUBUN = {
  期限内: { 日付: null, 特例: false },
  期限後: { 日付: "提出日", 特例: false },
  修正: { 日付: "提出日", 特例: true },
  更正: { 日付: "通知日", 特例: true },
  決定: { 日付: "通知日", 特例: false },
  源泉: { 日付: null, 特例: true },
};

/** 期間 [from, to] から [nozoku_from, nozoku_to] を除いた残り（0〜2個） */
function nozoku_kikan(from, to, nozoku) {
  if (nozoku === null) return [[from, to]];
  const mae_to = add_days(nozoku[0], -1);
  const ato_from = add_days(nozoku[1], 1);
  return [
    [from, mae_to < to ? mae_to : to],
    [ato_from > from ? ato_from : from, to],
  ].filter(([a, b]) => a <= b);
}

/**
 * 延滞税・利子税を求める。
 *
 * input: {
 *   shurui: "延滞税" | "利子税"
 *   honzei: 本税の額（円）
 *   hotei_nokigen: 延滞税＝法定納期限／利子税＝延長前の提出期限（"YYYY-MM-DD"）
 *   kubun: ENTAIZEI_KUBUN のキー（延滞税のときだけ）
 *   teishutsu_bi: 申告書の提出日／更正・決定の通知書の日付（区分が求めるときだけ）
 *   encho_kigen: 延長後の提出期限（利子税のときだけ）
 *   kanno_bi: 完納した日（"YYYY-MM-DD"）
 * }
 * tables: { entaizei: <entaizei.json> }
 *
 * ★日付が空のときは計算しない。空文字は文字列の比較で「どの日付よりも前」になり、
 *   未入力なのに「延滞税は0円です」と答えてしまう（v28 まで）。
 */
export function calc_entaizei(input, tables) {
  const setting = tables.entaizei["端数処理"];
  const is_rishi = input.shurui === "利子税";
  const kubun = is_rishi ? null : ENTAIZEI_KUBUN[input.kubun];

  if (!(input.honzei > 0)) {
    return { ok: false, riyu: "本税の額を入力してください。" };
  }
  if (!input.hotei_nokigen) {
    return {
      ok: false,
      riyu: is_rishi ? "延長前の提出期限を入力してください。" : "法定納期限を入力してください。",
    };
  }
  if (!is_rishi && !kubun) return { ok: false, riyu: "申告の区分を選んでください。" };
  if (kubun?.日付 && !input.teishutsu_bi) {
    return {
      ok: false,
      riyu:
        kubun.日付 === "提出日"
          ? "申告書を提出した日を入力してください。"
          : "更正・決定の通知書の日付を入力してください。",
    };
  }
  if (is_rishi && !input.encho_kigen) {
    return { ok: false, riyu: "延長後の提出期限を入力してください。" };
  }
  if (!input.kanno_bi) return { ok: false, riyu: "完納した日を入力してください。" };

  if (input.hotei_nokigen < tables.entaizei["収録開始日"]) {
    return {
      ok: false,
      riyu:
        "平成26年1月1日より前を法定納期限とする計算は、この画面では扱いません。" +
        "当時は割合の決め方そのものが現在と異なります。",
    };
  }
  if (kubun?.日付 && input.teishutsu_bi <= input.hotei_nokigen) {
    return {
      ok: false,
      riyu:
        kubun.日付 === "提出日"
          ? "提出日が法定納期限以前になっています。期限内の申告なら、区分を「期限内申告」にしてください。"
          : "通知書の日付が法定納期限以前になっています。入力を確認してください。",
    };
  }
  if (is_rishi && input.encho_kigen <= input.hotei_nokigen) {
    return { ok: false, riyu: "延長後の期限が、延長前の期限以前になっています。入力を確認してください。" };
  }
  if (kubun?.日付 === "提出日" && input.kanno_bi < input.teishutsu_bi) {
    return {
      ok: false,
      riyu: "完納した日が提出日より前になっています。申告より前に納めた分がある場合は、このツールでは計算できません。",
    };
  }
  if (input.kanno_bi <= input.hotei_nokigen) {
    return {
      ok: true,
      zeigaku: 0,
      kiso_zeigaku: 0,
      kikan: [],
      riyu_zero: `完納日が${is_rishi ? "延長前の期限" : "法定納期限"}以前のため、${input.shurui}は生じません。`,
      shurui: input.shurui,
    };
  }

  // 国税通則法118条3項：計算の基礎となる税額は1万円未満切捨て
  const tan = setting["計算の基礎となる税額の切捨て単位"];
  const kiso_zeigaku = Math.floor(input.honzei / tan) * tan;
  if (kiso_zeigaku === 0) {
    return {
      ok: true,
      zeigaku: 0,
      kiso_zeigaku: 0,
      kikan: [],
      riyu_zero: `本税が${tan.toLocaleString()}円未満のため、計算の基礎となる税額が0円になります（国税通則法118条3項）。`,
      shurui: input.shurui,
    };
  }

  const kikan = [];

  let nokigen = null;
  let nozoku = null; // 期間の特例で除く期間 [開始, 終了]
  let encho_go_no_entai = false;

  if (is_rishi) {
    // 延長前の期限の翌日から、延長後の期限まで（法法75条7項・75条の2第8項）。
    // ★延長後の期限を過ぎた分は利子税ではなく延滞税（延長後の期限が納期限になる。法法77条）
    encho_go_no_entai = input.kanno_bi > input.encho_kigen;
    const r = tsumiage(
      kiso_zeigaku,
      add_days(input.hotei_nokigen, 1),
      encho_go_no_entai ? input.encho_kigen : input.kanno_bi,
      "利子税",
      tables,
    );
    if (!r.ok) return r;
    kikan.push({
      名称: encho_go_no_entai
        ? "延長前の期限の翌日から延長後の期限まで"
        : "延長前の期限の翌日から納付の日まで",
      ...r,
    });
  } else {
    nokigen =
      kubun.日付 === null
        ? input.hotei_nokigen
        : kubun.日付 === "提出日"
          ? input.teishutsu_bi
          : tsuki_keika_bi(input.teishutsu_bi, 1);
    const keika_bi = ni_tsuki_keika_bi(nokigen);

    if (kubun.特例) {
      const ichinen = tsuki_keika_bi(input.hotei_nokigen, 12);
      // 完納日より後の日数は、もともと計算に入らない
      const saigo = kubun.日付 === null ? input.kanno_bi : input.teishutsu_bi;
      const owari = saigo < input.kanno_bi ? saigo : input.kanno_bi;
      if (owari > ichinen) nozoku = [add_days(ichinen, 1), owari];
    }

    const tsumu = (from, to, key, meisho) => {
      if (from > to) return null;
      for (const [a, b] of nozoku_kikan(from, to, nozoku)) {
        const r = tsumiage(kiso_zeigaku, a, b, key, tables);
        if (!r.ok) return r;
        if (r.rows.length > 0) kikan.push({ 名称: meisho, ...r });
      }
      return null;
    };
    // 法定納期限の翌日から「納期限の翌日から2月を経過する日」まで（低い割合）、その翌日から完納日まで（高い割合）
    const err =
      tsumu(
        add_days(input.hotei_nokigen, 1),
        input.kanno_bi < keika_bi ? input.kanno_bi : keika_bi,
        "延滞税_納期限の翌日から2月以内",
        "納期限の翌日から2月を経過する日まで",
      ) ??
      tsumu(
        add_days(keika_bi, 1),
        input.kanno_bi,
        "延滞税_2月を経過した日以後",
        "2月を経過した日以後",
      );
    if (err) return err;
  }

  // 国税通則法119条4項：100円未満切捨て。全額が1,000円未満なら全額切捨て
  const gokei = kikan.reduce((s, k) => s + k.gokei, 0);
  const kiritsute = setting["確定額の切捨て単位"];
  const zeigaku =
    gokei < setting["全額を切り捨てる下限"]
      ? 0
      : Math.floor(gokei / kiritsute) * kiritsute;

  return {
    ok: true,
    shurui: input.shurui,
    kiso_zeigaku,
    kikan,
    kiritsute_mae: gokei,
    zeigaku,
    riyu_zero:
      zeigaku === 0 && gokei > 0
        ? `計算した額が${setting["全額を切り捨てる下限"].toLocaleString()}円未満のため、全額を切り捨てます（国税通則法119条4項）。`
        : null,
    nokigen,
    ni_tsuki_keika_bi: nokigen === null ? null : ni_tsuki_keika_bi(nokigen),
    // 期間の特例で除いた期間。除いていなければ null
    nozoku_kikan: nozoku === null ? null : { 開始: nozoku[0], 終了: nozoku[1] },
    encho_go_no_entai,
  };
}
