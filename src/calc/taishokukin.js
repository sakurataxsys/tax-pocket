// 退職所得の計算
//
// 根拠条文（原文は data/*.json の「出典」に URL を記載）
//   所得税法 30条        退職所得の金額・退職所得控除額・短期退職手当等・特定役員退職手当等
//   所得税法 89条        税率
//   所得税法 201条       源泉徴収すべき税額（1項＝申告書の提出あり／3項＝提出なし）
//   所得税法施行令 69条  勤続年数の計算（1年未満の端数）
//   所得税法施行令 71条  障害による退職の要件
//   復興財源確保法 13条・28条  復興特別所得税
//   防衛財源確保法 5条の9・5条の26  防衛特別所得税（令和9年分から。復興と合わせて2.1%は変わらない）
//   地方税法 328条の3・50条の4 分離課税に係る所得割の税率
//
// 金額・税率はこのファイルに書かない。すべて data/*.json から受け取る（設計原則3）。

import { pick_version } from "./version_pick.js";
import { fuka_zeiritsu, fuka_meisho, fuka_joritsu_percent } from "./fuka_zeiritsu.js";

/**
 * 勤続年数を求める。
 * 所令69条2項「一年未満の端数を生じたときは、これを一年として」＝ 1年未満は切上げ。
 */
export function calc_kinzoku_nensu(years, months) {
  return years + (months > 0 ? 1 : 0);
}

/**
 * 退職所得控除額を求める。所法30条3項・6項2号・6項3号。
 * 6項3号は「80万円の下限を適用したうえで100万円を加算する」と読める書き方になっているため、
 * 下限 → 障害加算 の順に適用する。
 */
export function calc_taishoku_shotoku_kojo(kinzoku_nensu, is_shogai, kojo_table) {
  const kijun_nensu = kojo_table["基礎額に達する勤続年数"];
  let kojo;
  if (kinzoku_nensu <= kijun_nensu) {
    kojo = kojo_table["勤続20年以下の1年あたりの金額"] * kinzoku_nensu;
  } else {
    kojo =
      kojo_table["勤続20年超の基礎額"] +
      kojo_table["勤続20年超の1年あたりの金額"] * (kinzoku_nensu - kijun_nensu);
  }
  // 所法30条6項2号：80万円に満たない場合は80万円
  kojo = Math.max(kojo, kojo_table["最低額"]);
  // 所法30条6項3号：障害者になったことに直接基因する退職は100万円を加算
  if (is_shogai) kojo += kojo_table["障害退職の加算額"];
  return kojo;
}

/**
 * 退職手当等の区分を判定する。
 * 所法30条4項（短期退職手当等）・5項（特定役員退職手当等）。
 *
 * 一般勤続期間と役員等勤続期間が混在する場合の按分（所令71条の2第13項）は第1版のスコープ外。
 * その場合は kubun を null にして riyu を返す。
 */
export function judge_kubun(kinzoku_nensu, yakuin_kinzoku_nensu, tanki_setting) {
  if (yakuin_kinzoku_nensu > 0 && yakuin_kinzoku_nensu <= 5) {
    if (yakuin_kinzoku_nensu < kinzoku_nensu) {
      return {
        kubun: null,
        riyu: KONZAI_RIYU,
      };
    }
    return { kubun: "特定役員退職手当等", riyu: null };
  }
  if (
    yakuin_kinzoku_nensu === 0 &&
    kinzoku_nensu <= 5 &&
    tanki_setting["適用する"]
  ) {
    return { kubun: "短期退職手当等", riyu: null };
  }
  return { kubun: "一般退職手当等", riyu: null };
}

/**
 * 退職所得の金額（課税退職所得金額）を求める。所法30条2項。
 * 千円未満切捨て（所法201条1項イ・ロ・ハ）。
 */
export function calc_kazei_taishoku_shotoku(kubun, shunyu, kojo, tanki_setting) {
  const zangaku = Math.max(shunyu - kojo, 0);
  let kingaku;
  if (kubun === "特定役員退職手当等") {
    // 2分の1を乗じない
    kingaku = zangaku;
  } else if (kubun === "短期退職手当等") {
    const joge = tanki_setting["2分の1が適用される残額の上限"];
    if (zangaku <= joge) {
      kingaku = zangaku / 2;
    } else {
      // 150万円 ＋（収入金額 −（300万円 ＋ 退職所得控除額））
      kingaku = tanki_setting["上限を超える場合の定額部分"] + (zangaku - joge);
    }
  } else {
    kingaku = zangaku / 2;
  }
  // 千円未満切捨て
  return Math.floor(kingaku / 1000) * 1000;
}

/**
 * 復興特別所得税・防衛特別所得税を含めた乗率の分子（分母は1000）。例：2.1% → 1021
 *
 * ★率は fuka_zeiritsu() が Number() を通して返す。JSONの値が文字列 "2.1" のまま
 *   (100 + "2.1") と足すと文字列連結の "1002.1" になり、税額が10倍で出るため（判断ログ D-41）。
 */
function fuka_bunshi(gokei_percent) {
  return Math.round((100 + gokei_percent) * 10);
}

/**
 * 源泉徴収すべき所得税（及び復興特別所得税・防衛特別所得税）を求める。
 * 申告書の提出あり：所法201条1項（速算表）／提出なし：所法201条3項（収入金額×20%）
 * いずれも付加税（令和8年分まで復興2.1%、令和9年分から防衛1%＋復興1.1%）を加算し、
 * 合計額で1円未満切捨て（国税庁 速算表の注記／令和9年以後は防衛財源確保法5条の29第2項）。
 *
 * 率が読めないとき（版の形が崩れている）は null を返す。0円や NaN を返さない。
 */
export function calc_shotokuzei(kazei_gaku, shunyu, is_teishutsu, rate_version) {
  const fz = fuka_zeiritsu(rate_version);
  if (fz === null) return null;
  const bunshi = fuka_bunshi(fz.gokei);

  if (!is_teishutsu) {
    // 所法201条3項：退職手当等の金額に20%を乗じた金額（＋復興特別所得税で20.42%）
    const ritsu = rate_version["受給申告書が未提出の場合の所得税率パーセント"];
    return Math.floor((shunyu * ritsu * bunshi) / (100 * 1000));
  }

  const gyo = rate_version["速算表"].find(
    (r) =>
      r["課税退職所得金額の上限"] === null ||
      kazei_gaku <= r["課税退職所得金額の上限"],
  );
  const shotokuzei_only = (kazei_gaku * gyo["税率パーセント"]) / 100 - gyo["控除額"];
  if (shotokuzei_only <= 0) return 0;
  // 1円未満切捨て
  return Math.floor((shotokuzei_only * bunshi) / 1000);
}

/**
 * 住民税（分離課税に係る所得割）を求める。
 * 市町村民税6%・道府県民税4%を、それぞれ100円未満切捨て（総務省の計算手順）。
 * 平成25年1月1日以降、従前の10%税額控除は廃止されている。
 */
export function calc_juminzei(kazei_gaku, juminzei_setting) {
  const kiritsute = (gaku) => Math.floor(gaku / 100) * 100;
  const shichoson = kiritsute(
    (kazei_gaku * juminzei_setting["市町村民税の税率パーセント"]) / 100,
  );
  const dofuken = kiritsute(
    (kazei_gaku * juminzei_setting["道府県民税の税率パーセント"]) / 100,
  );
  return { shichoson, dofuken, gokei: shichoson + dofuken };
}

/**
 * 画面の入力を確かめ、calc_taishokukin に渡す形に直す。
 *
 * ★答えが無いと税額が変わる項目は、既定値で埋めずに聞く。v28 までは役員等勤続年数の既定が0で、
 *   入れ忘れると役員の退職金にも2分の1が掛かっていた。ほかの退職金の有無は、結果の一番下に
 *   「扱わない」と書いてあるだけで、当てはまる人にも額が出ていた（判断ログ D-51）。
 *
 * raw: { shunyu, kinzoku_years, kinzoku_months, jijo, yakuin_umu, yakuin_years, yakuin_months,
 *        is_shogai, is_teishutsu, nen }
 *   jijo … JIJO のキー（"" は未回答）／ yakuin_umu … "nai" "aru"（"" は未回答）
 */
export function yomu_nyuryoku(raw) {
  const seisu = (n) => Number.isInteger(n) && n >= 0;
  if (!seisu(raw.kinzoku_years) || !seisu(raw.kinzoku_months) || raw.kinzoku_months > 11) {
    return { ok: false, riyu: "勤続年数は、年を整数、1年未満の月数を0〜11で入力してください。" };
  }
  if (!raw.jijo) return { ok: false, riyu: "「次のどれかに当てはまりますか」に答えると、税額が出ます。" };
  if (!Object.hasOwn(JIJO, raw.jijo)) return { ok: false, riyu: "入力を確認してください。" };
  if (JIJO[raw.jijo] !== null) return { ok: false, riyu: JIJO[raw.jijo] };

  if (raw.yakuin_umu !== "nai" && raw.yakuin_umu !== "aru") {
    return { ok: false, riyu: "「役員・議員・公務員だった期間」に答えると、税額が出ます。" };
  }
  let yakuin_kinzoku_nensu = 0;
  if (raw.yakuin_umu === "aru") {
    if (!seisu(raw.yakuin_years) || !seisu(raw.yakuin_months) || raw.yakuin_months > 11) {
      return { ok: false, riyu: "役員等の期間は、年を整数、1年未満の月数を0〜11で入力してください。" };
    }
    const yakuin = raw.yakuin_years * 12 + raw.yakuin_months;
    const zentai = raw.kinzoku_years * 12 + raw.kinzoku_months;
    if (yakuin === 0) return { ok: false, riyu: "役員・議員・公務員だった期間を入力してください。" };
    if (yakuin > zentai) {
      return { ok: false, riyu: "役員等の期間が勤続年数を超えています。入力を確認してください。" };
    }
    // 役員等の勤続年数も1年未満は切上げ（所令69条の2第4項が69条2項を準用）
    yakuin_kinzoku_nensu = calc_kinzoku_nensu(raw.yakuin_years, raw.yakuin_months);
    // ★切上げると同じ年数になる混在（役員4年2か月＋使用人8か月）を、年数の比較だけでは見つけられない
    if (yakuin < zentai && yakuin_kinzoku_nensu <= 5) return { ok: false, riyu: KONZAI_RIYU };
  }
  return {
    ok: true,
    input: {
      shunyu: raw.shunyu,
      kinzoku_years: raw.kinzoku_years,
      kinzoku_months: raw.kinzoku_months,
      yakuin_kinzoku_nensu,
      is_shogai: raw.is_shogai,
      is_teishutsu: raw.is_teishutsu,
      nen: raw.nen,
    },
  };
}

/** 当てはまると、この計算では正しい額が出ない事情。値は計算を止める理由（null は続行） */
export const JIJO = {
  nashi: null,
  onaji_nen:
    "同じ年にほかの退職金・一時金があるときは、合算して計算します（所得税法201条1項2号）。この画面では計算できません。",
  zennen_izen:
    "前に受けた退職金と勤続期間が重なるときは、重なる期間の分だけ退職所得控除額が減ります（所得税法30条6項1号・同法施行令70条）。この画面では計算できません。",
  ichijikin:
    "確定拠出年金の一時金は、前年以前19年内に受けた退職金まで見て、退職所得控除額を減らします（所得税法施行令70条1項2号ハ）。この画面では計算できません。",
  tsusan:
    "前に退職金を受けた期間を勤続年数に含めるときは、その期間の分だけ退職所得控除額が減ります（所得税法30条6項1号・同法施行令70条1項1号）。この画面では計算できません。",
  hikyoju:
    "日本に住んでいない人に支払う退職金は、国内の勤務に対応する額に20.42%の源泉徴収をします（所得税法161条・212条・213条）。この画面では計算できません。",
  shibo: "死亡による退職金は、所得税ではなく相続税の対象になることがあります。この画面では計算できません。",
};

const KONZAI_RIYU =
  "役員等としての期間とそれ以外の期間が混在しています。" +
  "この場合の按分計算（所得税法施行令71条の2第13項）はこのツールでは扱いません。" +
  "使用人の期間の退職金を先に受け取り済みなら、今回の退職金の計算のもとになった期間だけを入れてください。";

/**
 * 退職金の手取りまでを一括で計算する。
 *
 * input: {
 *   shunyu: 退職金の額（円）
 *   kinzoku_years, kinzoku_months: 勤続期間
 *   yakuin_kinzoku_nensu: 役員等勤続年数（0＝役員等でない）
 *   is_shogai: 障害による退職か
 *   is_teishutsu: 退職所得の受給に関する申告書を提出しているか
 *   nen: 適用年分（西暦）
 * }
 * tables: { taishokukin: <taishokukin.json>, income_tax: <income_tax_rates.json> }
 */
export function calc_taishokukin(input, tables) {
  const version = pick_version(tables.taishokukin["版"], input.nen);
  const rate_version = pick_version(tables.income_tax["版"], input.nen);
  if (!version || !rate_version) {
    return { ok: false, riyu: `${input.nen}年分のデータが収録されていません。` };
  }

  const kinzoku_nensu = calc_kinzoku_nensu(
    input.kinzoku_years,
    input.kinzoku_months,
  );
  if (kinzoku_nensu < 1) {
    return { ok: false, riyu: "勤続年数を1年以上で入力してください。" };
  }
  if (input.yakuin_kinzoku_nensu > kinzoku_nensu) {
    return {
      ok: false,
      riyu: "役員等勤続年数が勤続年数を超えています。入力を確認してください。",
    };
  }

  const { kubun, riyu } = judge_kubun(
    kinzoku_nensu,
    input.yakuin_kinzoku_nensu,
    version["短期退職手当等"],
  );
  if (kubun === null) return { ok: false, riyu };

  const kojo = calc_taishoku_shotoku_kojo(
    kinzoku_nensu,
    input.is_shogai,
    version["退職所得控除"],
  );
  const zangaku = Math.max(input.shunyu - kojo, 0);
  const kazei_gaku = calc_kazei_taishoku_shotoku(
    kubun,
    input.shunyu,
    kojo,
    version["短期退職手当等"],
  );
  const shotokuzei = calc_shotokuzei(
    kazei_gaku,
    input.shunyu,
    input.is_teishutsu,
    rate_version,
  );
  // ★率が読めないときは止める。NaN のまま返すと画面に「NaN円」が出る
  if (shotokuzei === null) {
    return {
      ok: false,
      riyu: "所得税の税率表の形が崩れています。通信できる場所で開き直し、直らなければ事務所に知らせてください。",
    };
  }
  const juminzei = calc_juminzei(kazei_gaku, version["住民税"]);
  const fz = fuka_zeiritsu(rate_version);

  return {
    ok: true,
    // 画面の見出し・内訳・根拠はここから組む（率を画面のコードに書かない）
    fuka: {
      fukko: fz.fukko,
      boei: fz.boei,
      meisho: fuka_meisho(fz),
      joritsu_percent: fuka_joritsu_percent(fz),
      mi_teishutsu_percent:
        Math.round(
          Number(rate_version["受給申告書が未提出の場合の所得税率パーセント"]) *
            fuka_joritsu_percent(fz),
        ) / 100,
    },
    kubun,
    tekiyo_nenbun_hyoji: version["適用年分表示"],
    kinzoku_nensu,
    kojo,
    zangaku,
    kazei_gaku,
    hanbun_tekiyo: kubun !== "特定役員退職手当等",
    is_teishutsu: input.is_teishutsu,
    shotokuzei,
    juminzei,
    tegaki: input.shunyu - shotokuzei - juminzei.gokei,
  };
}
