// ハッシュルーティングと各画面の描画。
// 画面は index.html 1枚に載せる（#/taishokukin のようにハッシュで切り替える）。
// 動的 import は使わない。service worker が版ごとにまとめてキャッシュするため、
// 後から別の版のモジュールを取りに行く経路を作らない。

import {
  load_data,
  load_taishokukin_tables,
  load_genka_shokyaku_tables,
  load_inshizei_tables,
  load_toroku_menkyozei_tables,
  load_entaizei_tables,
  load_link_shu,
  load_hojinzei_hayami,
  load_gengo,
  load_furusato_tables,
  load_sozokuzei_tables,
  load_hoshu_gensen_tables,
} from "./data.js";
import { APP_VERSION, KOUSHIN_ICHIRAN } from "./version.js";
import { calc_taishokukin, yomu_nyuryoku } from "./calc/taishokukin.js";
import { build_fuyo_shinzoku, calc_furusato, needs_16miman_kakunin } from "./calc/furusato.js";
import { calc_sozokuzei, zoyo_kasan_kikan, SOZOKUNIN_MAX } from "./calc/sozokuzei.js";
import { kitei_nen, pick_version } from "./calc/version_pick.js";
import { calc_genka_shokyaku } from "./calc/genka_shokyaku.js";
import { calc_inshizei, pick_bunsho, nyuryoku_setting } from "./calc/inshizei.js";
import {
  calc_toroku_menkyozei,
  leaf_groups,
  pick_leaf,
  keigen_for_leaf,
  erabeba_sagaru_keigen,
} from "./calc/toroku_menkyozei.js";
import { ENTAIZEI_KUBUN, calc_entaizei, count_days, is_donichi } from "./calc/entaizei.js";
import {
  HANTEI,
  calc_hoshu_gensen,
  pick_hoshu_version,
  pick_kubun,
  needs_kyuyo_nyuryoku,
} from "./calc/hoshu_gensen.js";
import {
  build_zeigaku_hyo,
  build_kintowari_hyo,
  horitsu_jikko_zeiritsu,
} from "./calc/hojinzei_hayami.js";
import {
  seireki_from_gengo,
  gengo_from_seireki,
  calc_nenrei_gaisan,
} from "./calc/gengo.js";
import {
  format_en,
  format_number,
  format_nenbun,
  format_nen,
  format_ritsu,
  format_hizuke,
  parse_number,
} from "./format.js";
import {
  h,
  page_title,
  field,
  money_input,
  number_input,
  select_input,
  select_group_input,
  radio_input,
  date_input,
  check_input,
  result_card,
  breakdown,
  schedule_table,
  warn_line,
  note_block,
  message_box,
  guide_box,
} from "./ui.js";

const root = document.getElementById("app");
const back_link = document.getElementById("back");

// メニューの並び。**塊は税目ではなく「職員の操作」で分ける**（判断ログ D-33）。
//
// ★便利ツール       … 税額計算ではないが、書類の日付で場面を選ばずに使う
// ★計算シミュレーター … 入力から金額を組み立てる。関与先の前で数字を作りにいく
//                      （延滞税・利子税は日数から機械的に出るだけなので、この塊の最後）
// ★調べもの・早見表  … 該当する行を探すだけ。印紙税・登録免許税は税額計算メニューだが、
//                      職員の操作は別表の行探しで、早見表やリンク集と変わらない。
//                      報酬の源泉徴収も、質問に答えて所法204条1項の該当する号を探す操作なので
//                      ここに置く（税額は号が決まったあとの掛け算にすぎない）
// ★アプリの状態      … 更新の確認。どこにあるかを配布手順書に書いてあるので**必ず最後**
//
// 順番を変えるのは事務所（この配列）で、端末ごとの並べ替えは持たない（D-33）。
const MENU_GROUPS = [
  {
    midashi: "便利ツール",
    items: [
      {
        path: "#/gengo",
        name: "和暦・西暦",
        desc: "和暦⇄西暦・年齢の概算",
        ready: true,
      },
    ],
  },
  {
    midashi: "計算シミュレーター",
    items: [
      {
        path: "#/genka-shokyaku",
        name: "減価償却費",
        desc: "定額法・定率法",
        ready: true,
      },
      { path: "#/taishokukin", name: "退職金", desc: "退職所得の税額と手取り", ready: true },
      {
        path: "#/furusato",
        name: "ふるさと納税",
        desc: "限度額の目安（計算方式を選べます）",
        ready: true,
      },
      {
        path: "#/sozokuzei",
        name: "相続税",
        desc: "概算（評価額は入力値です）",
        ready: true,
      },
      {
        path: "#/entaizei",
        name: "延滞税・利子税",
        desc: "納付が遅れた日数から",
        ready: true,
      },
    ],
  },
  {
    midashi: "調べもの・早見表",
    items: [
      {
        path: "#/inshizei",
        name: "印紙税",
        desc: "契約書等の記載金額から",
        ready: true,
      },
      {
        path: "#/toroku-menkyozei",
        name: "登録免許税",
        desc: "登記の種類・課税標準から",
        ready: true,
      },
      {
        path: "#/hoshu-gensen",
        name: "報酬の源泉徴収",
        desc: "要否の判定と税額（弁護士・税理士など）",
        ready: true,
      },
      {
        path: "#/hojinzei-hayami",
        name: "法人税の早見表",
        desc: "実効税率・均等割",
        ready: true,
      },
      {
        path: "#/link-shu",
        name: "リンク集",
        desc: "税額表・社会保険料率等（適用年度つき）",
        ready: true,
      },
    ],
  },
  {
    midashi: "アプリの状態",
    items: [
      {
        path: "#/koushin",
        name: "更新の確認",
        desc: "この端末に入っている数値表の日付",
        ready: true,
      },
    ],
  },
];

/**
 * 計算と結果の描画をまとめて包む。
 *
 * 改正で `data/*.json` の形が変わったとき、旧シェルの端末は次に起動し直すまで
 * 「旧ロジック＋新データ」で動く（sw.js の設計。判断ログ D-16）。
 * この間に計算が例外を投げると、イベントリスナの中なので黙って握り潰され、
 * **直前の計算結果が画面に残ったまま入力だけが変わる**。
 * 古い数字を新しい入力の結果と読み違えないよう、失敗しても必ず結果領域を差し替える。
 */
function show_result(area, build) {
  let nodes;
  try {
    nodes = build();
  } catch {
    area.replaceChildren(
      message_box(
        "計算できませんでした。税率表が新しくなっている可能性があります。" +
          "アプリをいったん閉じて開き直してください。",
      ),
    );
    return;
  }
  area.replaceChildren(...[nodes].flat());
}

// ------------------------------------------------------------ メニュー画面

function render_menu() {
  back_link.hidden = true;
  root.replaceChildren(
    page_title("税額ポケット", "関与先で使う税額計算ツール"),
    // ★replaceChildren は h() と違って配列を平坦化しない。展開して渡すこと
    //   （配列のまま渡すと "[object HTMLElement]" という文字列になる）
    ...MENU_GROUPS.map((g) =>
      h("section", { class: "menu-group" },
        h("h2", { class: "menu-group__title" }, g.midashi),
        h("nav", { class: "menu" },
          g.items.map((m) =>
            m.ready
              ? h("a", { class: "menu__item", href: m.path },
                  h("span", { class: "menu__name" }, m.name),
                  h("span", { class: "menu__desc" }, m.desc),
                )
              : h("div", { class: "menu__item menu__item--soon" },
                  h("span", { class: "menu__name" }, m.name),
                  h("span", { class: "menu__desc" }, "準備中"),
                ),
          ),
        ),
      ),
    ),
  );
}

// -------------------------------------------------------------- 退職金画面

async function render_taishokukin() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let tables;
  try {
    tables = await load_taishokukin_tables();
  } catch {
    root.replaceChildren(
      page_title("退職金"),
      message_box(
        "税率表を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても使えます。",
      ),
    );
    return;
  }

  const shuroku = tables.taishokukin["収録年分"];
  const nen_options = [];
  for (let y = shuroku["最大"]; y >= shuroku["最小"]; y--) {
    nen_options.push({ value: y, label: format_nenbun(y) });
  }

  const in_nen = select_input(
    nen_options,
    kitei_nen(nen_options.map((o) => o.value), new Date().getFullYear()),
  );
  const in_shunyu = money_input({ placeholder: "0" });
  const in_years = number_input({ min: 0, max: 80, placeholder: "0" });
  const in_months = number_input({ min: 0, max: 11, placeholder: "0" });
  // ★既定値を置かない。答えないまま額が出ると、当てはまる人に少ない税額を見せる
  const in_jijo = select_input(
    [
      { value: "", label: "選んでください" },
      { value: "nashi", label: "どれにも当てはまらない" },
      { value: "onaji_nen", label: "同じ年に、ほかの退職金・一時金もある" },
      { value: "zennen_izen", label: "前年以前4年内に、ほかの退職金を受けた" },
      { value: "zennen_izen", label: "前年以前9年内に、確定拠出年金の一時金を令和8年以後に受けた" },
      { value: "tsusan", label: "前に退職金を受けた期間も、今回の勤続年数に含めている" },
      { value: "ichijikin", label: "確定拠出年金（iDeCo・企業型）から受ける一時金" },
      { value: "hikyoju", label: "海外に住んでいる人への支払" },
      { value: "shibo", label: "死亡による退職金" },
    ],
    "",
  );
  const in_yakuin_umu = select_input(
    [
      { value: "", label: "選んでください" },
      { value: "nai", label: "ない" },
      { value: "aru", label: "ある" },
    ],
    "",
  );
  const in_yakuin_years = number_input({ min: 0, max: 80, placeholder: "0" });
  const in_yakuin_months = number_input({ min: 0, max: 11, placeholder: "0" });
  const yakuin_kikan = h("div", { class: "field-row", hidden: true },
    field("役員等の期間（年）", in_yakuin_years),
    field("うち1年未満（か月）", in_yakuin_months, "1日でも端数があれば1か月と入れます"),
  );
  const in_shogai = check_input(
    "在職中に障害者になり、そのためほとんど勤務せずに退職した",
    "退職所得控除額に100万円が加算されます（所得税法施行令71条）",
  );
  const in_teishutsu = check_input(
    "「退職所得の受給に関する申告書」の提出を受けている",
    "提出がない場合は、退職所得控除を差し引かずに退職金の額に一律の率で源泉徴収します",
  );
  in_teishutsu.input.checked = true;

  const result_area = h("div", { class: "result-area" });
  const guide = guide_box("退職金の額と勤続年数を入力すると、税額と手取りが下に出ます。");

  const form = h("section", { class: "form" },
    field("適用年分", in_nen),
    field("退職金の額（円）", in_shunyu),
    h("div", { class: "field-row" },
      field("勤続年数（年）", in_years, "小規模企業共済・中退共などの一時金は、加入（掛金納付）の期間を入れます"),
      field("うち1年未満（か月）", in_months, "1日でも端数があれば1か月と入れます。1年に切り上げます"),
    ),
    field("次のどれかに当てはまりますか", in_jijo, "当てはまると、この計算では正しい額が出ません"),
    field(
      "役員・議員・公務員だった期間",
      in_yakuin_umu,
      "5年以下のときは2分の1が使えません（所得税法30条5項）。共済などの一時金は「ない」にします",
    ),
    yakuin_kikan,
    in_shogai,
    in_teishutsu,
  );

  function recalc() {
    yakuin_kikan.hidden = in_yakuin_umu.value !== "aru";
    const raw = {
      shunyu: Number(String(in_shunyu.value).replace(/[^0-9]/g, "") || 0),
      kinzoku_years: Number(in_years.value || 0),
      kinzoku_months: Number(in_months.value || 0),
      jijo: in_jijo.value,
      yakuin_umu: in_yakuin_umu.value,
      yakuin_years: Number(in_yakuin_years.value || 0),
      yakuin_months: Number(in_yakuin_months.value || 0),
      is_shogai: in_shogai.input.checked,
      is_teishutsu: in_teishutsu.input.checked,
      nen: Number(in_nen.value),
    };

    const minyuryoku = raw.shunyu <= 0 || raw.kinzoku_years + raw.kinzoku_months === 0;
    guide.hidden = !minyuryoku;
    if (minyuryoku) {
      result_area.replaceChildren();
      return;
    }

    show_result(result_area, () => {
      const n = yomu_nyuryoku(raw);
      if (!n.ok) return message_box(n.riyu);
      const input = n.input;
      const r = calc_taishokukin(input, tables);
      if (!r.ok) return message_box(r.riyu);
      const version = pick_version(tables.taishokukin["版"], input.nen);
      return render_result(r, input, version, tables.taishokukin["最終確認日"]);
    });
  }

  for (const el of [
    in_nen,
    in_shunyu,
    in_years,
    in_months,
    in_jijo,
    in_yakuin_umu,
    in_yakuin_years,
    in_yakuin_months,
  ]) {
    el.addEventListener("input", recalc);
    el.addEventListener("change", recalc);
  }
  in_shogai.input.addEventListener("change", recalc);
  in_teishutsu.input.addEventListener("change", recalc);

  root.replaceChildren(
    page_title("退職金", "退職所得の税額と手取り"),
    guide,
    form,
    result_area,
  );
  recalc();
}

/** 結果・計算過程・根拠を組み立てる */
function render_result(r, input, version, saishu_kakunin_bi) {
  const kojo_setting = version["退職所得控除"];
  const juminzei_setting = version["住民税"];

  const kinzoku_note =
    input.kinzoku_months > 0
      ? `${input.kinzoku_years}年${input.kinzoku_months}か月 → 1年未満を1年に切り上げ`
      : "1年未満の端数なし";

  const kojo_shiki =
    r.kinzoku_nensu <= kojo_setting["基礎額に達する勤続年数"]
      ? `${format_en(kojo_setting["勤続20年以下の1年あたりの金額"])} × ${r.kinzoku_nensu}年`
      : `${format_en(kojo_setting["勤続20年超の基礎額"])} ＋ ${format_en(
          kojo_setting["勤続20年超の1年あたりの金額"],
        )} ×（${r.kinzoku_nensu}年 − ${kojo_setting["基礎額に達する勤続年数"]}年）`;
  const kojo_note = [
    kojo_shiki,
    input.is_shogai ? `障害退職の加算 ${format_en(kojo_setting["障害退職の加算額"])}` : null,
  ]
    .filter(Boolean)
    .join(" ／ ");

  let kazei_note;
  if (r.kubun === "特定役員退職手当等") {
    kazei_note = "特定役員退職手当等のため2分の1を適用しない ／ 1,000円未満切捨て";
  } else if (r.kubun === "短期退職手当等") {
    const joge = version["短期退職手当等"]["2分の1が適用される残額の上限"];
    kazei_note =
      r.zangaku <= joge
        ? "短期退職手当等（残額が上限以下のため2分の1）／ 1,000円未満切捨て"
        : `短期退職手当等（${format_en(
            version["短期退職手当等"]["上限を超える場合の定額部分"],
          )} ＋ 残額 − ${format_en(joge)}）／ 1,000円未満切捨て`;
  } else {
    kazei_note = "2分の1 ／ 1,000円未満切捨て";
  }

  const steps = [
    { label: "勤続年数", value: `${r.kinzoku_nensu}年`, note: kinzoku_note },
    { label: "退職所得控除額", value: format_en(r.kojo), note: kojo_note },
    {
      label: "退職金 − 退職所得控除額",
      value: format_en(r.zangaku),
      note: r.zangaku === 0 ? "控除額が退職金を上回るため0円" : null,
    },
    { label: "課税退職所得金額", value: format_en(r.kazei_gaku), note: kazei_note },
    {
      label: r.fuka.meisho,
      value: format_en(r.shotokuzei),
      note: r.is_teishutsu
        ? `速算表による所得税 × ${r.fuka.joritsu_percent}% ／ 1円未満切捨て`
        : `受給に関する申告書の提出がないため 退職金の額 × ${r.fuka.mi_teishutsu_percent}% ／ 1円未満切捨て`,
    },
    {
      label: "住民税",
      value: format_en(r.juminzei.gokei),
      note:
        `市町村民税 ${format_en(r.juminzei.shichoson)}（${juminzei_setting["市町村民税の税率パーセント"]}%）` +
        ` ＋ 道府県民税 ${format_en(r.juminzei.dofuken)}（${juminzei_setting["道府県民税の税率パーセント"]}%）` +
        " ／ それぞれ100円未満切捨て",
    },
  ];

  const blocks = [
    result_card("手取額（概算）", format_en(r.tegaki), [
      { label: r.fuka.meisho, value: format_en(r.shotokuzei) },
      { label: "住民税", value: format_en(r.juminzei.gokei) },
      { label: "区分", value: r.kubun },
    ]),
    breakdown(steps),
  ];

  if (!r.is_teishutsu) {
    blocks.push(
      note_block("この計算について", [
        `「退職所得の受給に関する申告書」の提出がないため、所得税は退職金の額に一律${r.fuka.mi_teishutsu_percent}%を乗じた源泉徴収額です。退職所得控除額や2分の1は反映されません。`,
        "本人が確定申告をすることで精算されます。",
        "住民税は申告書の提出の有無にかかわらず、上記のとおり特別徴収されます。",
      ]),
    );
  }

  blocks.push(
    note_block("このツールでは扱わないもの（要相談）", [
      "死亡による退職金、日本に住んでいない人への支払、確定拠出年金の一時金",
      "役員等としての期間とそれ以外の期間が混在する退職金の按分",
      "ほかの退職金がある場合（同じ年に受けるもの、前年以前に受けて勤続期間が重なるもの・期間を通算するもの）",
      "支払を受ける年の1月1日に日本に住所がない場合の住民税（かかりません）",
    ]),
    note_block("根拠", [
      `適用年分：${format_nenbun(input.nen)}（収録している版：${r.tekiyo_nenbun_hyoji}）`,
      "所得税法30条・89条・201条、所得税法施行令69条・71条",
      ...(r.fuka.boei > 0
        ? [`防衛財源確保法5条の9・5条の26（防衛特別所得税${r.fuka.boei}%）`]
        : []),
      `復興財源確保法13条・28条（復興特別所得税${r.fuka.fukko}%）`,
      "地方税法328条の3・50条の4（分離課税に係る所得割）",
      `数値の最終確認日：${format_hizuke(saishu_kakunin_bi)}`,
    ]),
  );

  return blocks;
}

// ---------------------------------------------------------------- 減価償却画面

async function render_genka_shokyaku() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let tables;
  try {
    tables = await load_genka_shokyaku_tables();
    // 端末に古い表だけが残っていると、資産の種類が無い。下の案内（開き直し）へ回す
    if (!tables.genka_shokyaku["資産の種類"]) throw new Error("数値表が古い");
  } catch {
    root.replaceChildren(
      page_title("減価償却費"),
      message_box(
        "償却率表を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても使えます。",
      ),
    );
    return;
  }

  const now = new Date();
  const saitan_nen = Number(
    tables.shokyakuritsu["表"]["定額法"]["適用開始日"].slice(0, 4),
  );

  const nen_options = [];
  for (let y = now.getFullYear() + 1; y >= saitan_nen; y--) {
    nen_options.push({ value: y, label: format_nen(y) });
  }
  const tsuki_options = [];
  for (let m = 1; m <= 12; m++) tsuki_options.push({ value: m, label: `${m}月` });

  const in_kagaku = money_input({ placeholder: "0" });
  const in_shutoku_nen = select_input(nen_options, now.getFullYear());
  const in_shutoku_tsuki = select_input(tsuki_options, now.getMonth() + 1);
  const in_kessan = select_input(tsuki_options, 3);
  const in_nensu = number_input({ min: 2, max: 100, placeholder: "0" });
  const in_shisan = select_input(
    [
      { value: "", label: "選んでください" },
      ...tables.genka_shokyaku["資産の種類"].map((s) => ({ value: s["key"], label: s["表示"] })),
    ],
    "",
  );
  const in_hoho = select_input(
    [
      { value: "定額法", label: "定額法" },
      { value: "定率法", label: "定率法" },
    ],
    "定額法",
  );
  const in_chuko = check_input(
    "中古資産として取得した",
    "簡便法で耐用年数を計算します（耐用年数省令3条1項2号）",
  );
  const in_keika_nen = number_input({ min: 0, max: 100, placeholder: "0" });
  const in_keika_tsuki = number_input({ min: 0, max: 11, placeholder: "0" });

  const chuko_field = h("div", { hidden: true },
    h("div", { class: "field-row" },
      field("経過年数（年）", in_keika_nen),
      field("うち端数（か月）", in_keika_tsuki),
    ),
  );
  const result_area = h("div", { class: "result-area" });
  const guide = guide_box("資産の種類・取得価額・耐用年数を入力すると、償却費が下に出ます。");

  const form = h("section", { class: "form" },
    field("資産の種類", in_shisan, "使える償却方法と、最後に残す額が変わります"),
    field("取得価額（円）", in_kagaku, "付随費用を含めた金額。消費税は経理方式に合わせる"),
    h("div", { class: "field-row" },
      field("取得した年", in_shutoku_nen),
      field("取得した月", in_shutoku_tsuki, "事業の用に供した月と同じとみなします"),
    ),
    field("決算月", in_kessan, "事業年度は12か月として計算します。個人は12月に変えてください"),
    field("耐用年数（年）", in_nensu, "中古資産のときは法定耐用年数を入れる"),
    field("償却方法", in_hoho),
    in_chuko,
    chuko_field,
  );

  function recalc() {
    chuko_field.hidden = !in_chuko.input.checked;

    const input = {
      shutoku_kagaku: Number(String(in_kagaku.value).replace(/[^0-9]/g, "") || 0),
      shutoku_year: Number(in_shutoku_nen.value),
      shutoku_month: Number(in_shutoku_tsuki.value),
      kessan_month: Number(in_kessan.value),
      taiyo_nensu: Number(in_nensu.value || 0),
      shisan: in_shisan.value,
      hoho: in_hoho.value,
      is_chuko: in_chuko.input.checked,
      keika_years: Number(in_keika_nen.value || 0),
      keika_months: Number(in_keika_tsuki.value || 0),
    };

    const minyuryoku = input.shisan === "" || input.shutoku_kagaku <= 0 || input.taiyo_nensu <= 0;
    guide.hidden = !minyuryoku;
    if (minyuryoku) {
      result_area.replaceChildren();
      return;
    }

    show_result(result_area, () => {
      const r = calc_genka_shokyaku(input, tables);
      return r.ok ? render_shokyaku_result(r, input, tables) : message_box(r.riyu);
    });
  }

  for (const el of [
    in_shisan,
    in_kagaku,
    in_shutoku_nen,
    in_shutoku_tsuki,
    in_kessan,
    in_nensu,
    in_hoho,
    in_keika_nen,
    in_keika_tsuki,
  ]) {
    el.addEventListener("input", recalc);
    el.addEventListener("change", recalc);
  }
  in_chuko.input.addEventListener("change", recalc);

  root.replaceChildren(
    page_title("減価償却費", "定額法・定率法"),
    guide,
    form,
    result_area,
  );
  recalc();
}

/** 減価償却の結果・計算過程・根拠を組み立てる */
function render_shokyaku_result(r, input, tables) {
  const teiritsu = r.hoho === "定率法";
  const bairitsu = r.ritsu_key === "定率法250" ? "250%" : "200%";

  const steps = [
    {
      label: "耐用年数",
      value: `${r.taiyo_nensu}年`,
      note: r.chuko_note ?? "入力された年数",
    },
    {
      label: "償却率",
      value: format_ritsu(r.shokyakuritsu, 3),
      note: teiritsu ? `${bairitsu}定率法（${r.ritsu_hyodai.trim()}）` : r.ritsu_hyodai.trim(),
    },
    {
      label: "初年度の供用月数",
      value: `${r.kyoyo_tsukisu}か月`,
      note:
        r.kyoyo_tsukisu === 12
          ? "期首から事業の用に供している"
          : "事業の用に供した月から期末までを月割り（1月未満は1月）",
    },
  ];

  if (teiritsu && r.hoshoritsu !== null) {
    steps.push({
      label: "償却保証額",
      value: format_en(r.hosho_gaku),
      note:
        `取得価額 × 保証率 ${format_ritsu(r.hoshoritsu, 5)}。` +
        `期首簿価 × 償却率がこれを下回った年度から、` +
        `改定償却率 ${format_ritsu(r.kaitei_shokyakuritsu, 3)} で毎年同額を償却する`,
    });
  }

  steps.push({
    label: "初年度の償却限度額",
    value: format_en(r.shonendo),
    note: "1円未満切捨て",
  });

  const blocks = [
    result_card("初年度の償却費", format_en(r.shonendo), [
      { label: "償却方法", value: teiritsu ? `定率法（${bairitsu}）` : "定額法" },
      { label: "耐用年数", value: `${r.taiyo_nensu}年` },
      { label: "償却しきるまで", value: `${r.schedule.length}年度` },
    ]),
  ];

  if (r.shogaku.length > 0) {
    blocks.push(
      note_block("そもそも償却しないで済む可能性があります", [
        ...r.shogaku.map((s) => `${s.名称}（${s.根拠}）`),
        "いずれも要件の確認が必要です。とくに貸付け（主要な事業として行うものを除く）の用に供する資産は対象外です。",
        "中小企業者等の特例は、青色申告・中小企業者等に該当すること・1事業年度あたりの限度額の確認が必要です。",
        `判定に用いたのは「${r.shogaku_version_hyoji}」の基準です。取得価額は消費税の経理方式（税抜・税込）によって変わります。`,
      ]),
    );
  }

  blocks.push(
    breakdown(steps),
    schedule_table(
      "償却のスケジュール",
      r.schedule.map((row) => ({
        year: row["年目"],
        note: row["摘要"],
        amount: format_en(row["償却限度額"]),
        balance: format_en(row["期末簿価"]),
      })),
    ),
  );

  if (input.is_chuko) {
    blocks.push(
      note_block("中古資産の簡便法を使う前に確認すること", [
        "簡便法は、その資産を使用可能期間の見積りによることが困難な場合の方法です。",
        "その資産を事業の用に供するために支出した資本的支出の額が取得価額の50%を超えるときは、簡便法を使えません（耐用年数省令3条1項ただし書）。",
        "事業の用に供した事業年度に耐用年数の見積り等をしなかった資産について、後の年度から簡便法に変えることはできません。すでに法定耐用年数で償却を始めた資産の再計算には使わないでください。",
      ]),
    );
  }

  blocks.push(
    note_block("このツールでは扱わないもの（要相談）", [
      "平成19年3月31日以前に取得した資産（旧定額法・旧定率法）",
      "生産高比例法・リース期間定額法・取替法、牛馬・果樹などの生物、鉱業用の資産",
      "平成24年4月1日をまたぐ事業年度に取得した資産などの、定率法250%→200%の経過措置（平成23年政令第379号附則3条）",
      "資本的支出・圧縮記帳・特別償却・割増償却・耐用年数の短縮",
      "事業年度が12か月でない場合（新設法人・決算期の変更）",
      "取得した月と事業の用に供した月が異なる場合",
      "耐用年数そのものの判定（耐用年数省令の別表第一〜第六で確認してください）",
      "個人事業者は償却が強制されます。また法定償却方法は定額法で、定率法によるには選定の届出が必要です（所得税法施行令125条）。",
    ]),
    note_block("根拠", [
      `償却率：${r.ritsu_hyodai.trim()}（${tables.shokyakuritsu["出典"]["法令名"]}）`,
      "法人税法施行令48条の2（定額法・定率法）・59条（期中供用の月割）・61条（有形資産は備忘価額1円、無形固定資産は0円）",
      "法人税法施行令133条・133条の2、租税特別措置法67条の5（少額の減価償却資産）",
      "耐用年数省令3条（中古資産の耐用年数）",
      `償却率表の取得日：${format_hizuke(tables.shokyakuritsu["取得日"])}（${tables.shokyakuritsu["出典"]["最終改正"]}）`,
      `その他の数値の最終確認日：${format_hizuke(tables.genka_shokyaku["最終確認日"])}`,
    ]),
  );

  return blocks;
}

// ------------------------------------------------------------------ 印紙税画面

/** 端末の今日を "YYYY-MM-DD" で返す。toISOString は UTC になるため使わない */
function today_iso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function render_inshizei() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let tables;
  try {
    tables = await load_inshizei_tables();
  } catch {
    root.replaceChildren(
      page_title("印紙税"),
      message_box(
        "税額表を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても使えます。",
      ),
    );
    return;
  }

  const in_bi = date_input(today_iso());
  const in_shurui = select_input(
    tables.inshizei["文書"].map((b) => ({ value: b.key, label: b["表示名"] })),
    "1",
  );
  // 見出しと補足は選んだ号に合わせて書き換えるので、要素の参照を持っておく。
  // check_input / field は note が空だと補足の要素自体を作らないため、必ず中身のある文字列で作る。
  const in_kingaku = money_input({ placeholder: "0" });
  const in_nashi = check_input("記載金額がない", "記載金額のない文書として判定します");
  const in_keigen = check_input("軽減の対象となる文書である", "対象は条文で確認してください");

  const kingaku_field_el = field("記載金額（円）", in_kingaku, "―");
  const kingaku_label = kingaku_field_el.querySelector(".field__label");
  const kingaku_note = kingaku_field_el.querySelector(".field__note");
  const keigen_label = in_keigen.querySelector(".check__label");
  const keigen_note = in_keigen.querySelector(".check__note");
  const nashi_label = in_nashi.querySelector(".check__label");

  const shurui_warn = h("div", {});
  const keigen_field = h("div", { hidden: true }, in_keigen);
  const kingaku_field = h("div", { hidden: true }, kingaku_field_el, in_nashi);
  const result_area = h("div", { class: "result-area" });

  const form = h("section", { class: "form" },
    field("文書を作成した年月日", in_bi, "軽減措置が使えるかどうかは、この日で決まります"),
    field("文書の種類", in_shurui, "どの号に当たるかの判定はこのツールでは行いません"),
    shurui_warn,
    keigen_field,
    kingaku_field,
  );

  /** 選んだ号に合わせて、出す入力欄と文言を組み替える */
  function apply_shurui() {
    const bunsho = pick_bunsho(tables.inshizei, in_shurui.value);
    const setting = nyuryoku_setting(bunsho, tables.inshizei_hyo);

    shurui_warn.replaceChildren(bunsho["注意"] ? warn_line(bunsho["注意"]) : "");

    // 軽減の対象でない号に切り替えたらチェックを外す（前の号のチェックが残ると誤った税額になる）
    const keigen_ari = bunsho["軽減"] !== null;
    if (!keigen_ari) in_keigen.input.checked = false;
    keigen_field.hidden = !keigen_ari;
    if (keigen_ari) {
      keigen_label.textContent = bunsho["軽減のチェック文言"];
      keigen_note.textContent = bunsho["軽減のチェック補足"];
    }

    kingaku_field.hidden = !setting["金額を使う"];
    if (setting["金額を使う"]) {
      kingaku_label.textContent = `${setting["金額の呼称"]}（円）`;
      kingaku_note.textContent = bunsho["金額欄の補足"] ?? "";
      kingaku_note.hidden = !bunsho["金額欄の補足"];
      nashi_label.textContent = `${setting["金額の呼称"]}の記載がない`;
    } else {
      in_nashi.input.checked = false;
    }
    in_kingaku.disabled = in_nashi.input.checked;
  }

  function recalc() {
    show_result(result_area, () => {
      apply_shurui();
      const input = {
        sakusei_bi: in_bi.value,
        key: in_shurui.value,
        kingaku: Number(String(in_kingaku.value).replace(/[^0-9]/g, "") || 0),
        kingaku_nashi: in_nashi.input.checked,
        keigen_taisho: in_keigen.input.checked,
      };
      const r = calc_inshizei(input, tables);
      return r.ok ? render_inshizei_result(r, input, tables) : message_box(r.riyu);
    });
  }

  for (const el of [in_bi, in_shurui, in_kingaku]) {
    el.addEventListener("input", recalc);
    el.addEventListener("change", recalc);
  }
  in_nashi.input.addEventListener("change", recalc);
  in_keigen.input.addEventListener("change", recalc);

  root.replaceChildren(
    page_title("印紙税", "契約書等に貼る収入印紙の額"),
    form,
    result_area,
  );
  recalc();
}

/** 区分の1行を「1,000万円超 5,000万円以下」のように表す */
function kubun_hyoji(gyo) {
  if (gyo["下限超"] === null) return `${format_en(gyo["上限以下"])}以下`;
  if (gyo["上限以下"] === null) return `${format_en(gyo["下限超"])}超`;
  return `${format_en(gyo["下限超"])}超 ${format_en(gyo["上限以下"])}以下`;
}

/** 印紙税の結果・計算過程・根拠を組み立てる */
function render_inshizei_result(r, input, tables) {
  const sakusei_bi = input.sakusei_bi;
  const blocks = [];

  if (r.keigen_kigen_gire) {
    blocks.push(
      warn_line(
        `軽減措置は${format_hizuke(r.keigen["適用終了日"])}までです。` +
          "この日より後に作成された文書のため本則で計算しました。" +
          "延長されている場合は税額表の差し替えが必要です。",
      ),
    );
  }

  // ★既定は本則。軽減のチェックを忘れると黙って高い額が出るので、当てはまるときの額を添える
  if (r.bunsho["軽減"] && !input.keigen_taisho && !r.hikazei) {
    const k = calc_inshizei({ ...input, keigen_taisho: true }, tables);
    if (k.ok && k.tekiyo === "軽減" && k.zeigaku < r.zeigaku) {
      blocks.push(
        warn_line(
          `軽減を選んでいません。「${r.bunsho["軽減のチェック文言"]}」に当てはまるときは${format_en(k.zeigaku)}です。上のチェックを入れてください。`,
        ),
      );
    }
  }
  if (input.kingaku_nashi && r.bunsho["記載なしの注意"]) {
    blocks.push(warn_line(r.bunsho["記載なしの注意"]));
  }

  blocks.push(
    result_card(
      r.hikazei ? "印紙税" : `印紙税額（${r.tani}につき）`,
      r.hikazei ? "非課税" : format_en(r.zeigaku),
      [
        { label: "文書の種類", value: `第${r.gou["号"]}号` },
        { label: "適用する税率", value: r.tekiyo },
        { label: "作成年月日", value: format_hizuke(sakusei_bi) },
      ],
    ),
  );

  const steps = [
    {
      label: "作成年月日",
      value: format_hizuke(sakusei_bi),
      note:
        r.tekiyo === "軽減"
          ? `軽減措置の適用期間内（${format_hizuke(r.keigen["適用開始日"])}から${format_hizuke(r.keigen["適用終了日"])}まで）`
          : "本則の税率で計算しました",
    },
    {
      label: "文書の種類",
      value: `第${r.gou["号"]}号`,
      note: r.kubun["見出し"] ?? r.bunsho["表示名"],
    },
  ];

  if (r.kingaku_wo_tsukau) {
    steps.push({
      label: r.kingaku_no_yobisho,
      value: input.kingaku_nashi ? "記載なし" : format_en(input.kingaku),
      note: input.kingaku_nashi
        ? "記載金額のない文書として判定しました"
        : "消費税額等が区分記載されているときは、消費税額等を含めない金額です",
    });
  }

  if (r.hikazei) {
    steps.push({
      label: "非課税の判定",
      value: "非課税",
      note: r.hikazei_riyu,
    });
  } else if (r.atehameta_gyo) {
    steps.push({
      label: "該当する区分",
      value: kubun_hyoji(r.atehameta_gyo),
      note:
        r.tekiyo === "軽減"
          ? "租税特別措置法91条の軽減税率表"
          : `印紙税法 別表第一 第${r.gou["号"]}号`,
    });
  }

  steps.push({
    label: "印紙税額",
    value: r.hikazei ? "0円（非課税）" : `${format_en(r.zeigaku)}（${r.tani}につき）`,
    note: "印紙税に円未満・千円未満の端数処理はありません",
  });

  blocks.push(breakdown(steps));

  // 手元の文書と突き合わせられるよう、条文の原文をそのまま出す
  blocks.push(
    note_block(
      `課税物件（別表第一 第${r.gou["号"]}号 物件名）`,
      r.gou["物件名"].split("\n"),
    ),
  );
  if (r.gou["定義"]) {
    blocks.push(note_block("定義（同 定義の欄）", r.gou["定義"].split("\n")));
  }
  if (r.gou["非課税物件"]) {
    blocks.push(
      note_block("非課税物件（同 非課税物件の欄）", r.gou["非課税物件"].split("\n")),
    );
  }

  blocks.push(
    note_block("この計算について", tables.inshizei["共通の注記"]),
    note_block("このツールでは扱わないもの（要相談）", tables.inshizei["扱わないもの"]),
    note_block("根拠", [
      ...tables.inshizei["出典"].map((s) => s["名称"]),
      `税額表の取得日：${format_hizuke(tables.inshizei_hyo["取得日"])}（${tables.inshizei_hyo["出典"]["印紙税法"]["最終改正"]}／${tables.inshizei_hyo["出典"]["租税特別措置法"]["最終改正"]}）`,
      `その他の数値の最終確認日：${format_hizuke(tables.inshizei["最終確認日"])}`,
    ]),
  );

  return blocks;
}

// ------------------------------------------------------- 延滞税・利子税画面

async function render_entaizei() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let tables;
  try {
    tables = await load_entaizei_tables();
  } catch {
    root.replaceChildren(
      page_title("延滞税・利子税"),
      message_box(
        "割合の表を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても使えます。",
      ),
    );
    return;
  }

  const in_shurui = select_input(
    [
      { value: "延滞税", label: "延滞税（納付が遅れた）" },
      { value: "利子税", label: "利子税（申告期限の延長など）" },
    ],
    "延滞税",
  );
  const in_honzei = money_input({ placeholder: "0" });
  // ★日付の既定値を今日にしない。直し忘れると「0円」や過大な額が、もっともらしく出る
  const in_hotei = date_input("");
  const in_kubun = select_input(
    [
      { value: "期限内", label: "期限内申告（納付だけ遅れた）" },
      { value: "期限後", label: "期限後申告" },
      { value: "修正", label: "修正申告" },
      { value: "更正", label: "更正の通知を受けた" },
      { value: "決定", label: "決定の通知を受けた" },
      { value: "源泉", label: "源泉所得税を自主納付した" },
    ],
    "期限内",
  );
  const in_teishutsu = date_input("");
  const in_encho = date_input("");
  const in_kanno = date_input(today_iso());

  const hotei_field = field("法定納期限", in_hotei, "この日の翌日から日数を数えます");
  const hotei_label = hotei_field.querySelector(".field__label");
  const hotei_note = hotei_field.querySelector(".field__note");
  const kubun_field = field("申告の区分", in_kubun);
  const teishutsu_field = field("申告書を提出した日", in_teishutsu, "この日が納期限になります");
  const teishutsu_label = teishutsu_field.querySelector(".field__label");
  const teishutsu_note = teishutsu_field.querySelector(".field__note");
  const encho_field = field(
    "延長後の提出期限",
    in_encho,
    "この日までが利子税です。過ぎた分は延滞税になります",
  );
  const kigen_warn = h("div", {});
  const result_area = h("div", { class: "result-area" });

  const form = h("section", { class: "form" },
    field("計算するもの", in_shurui),
    field("本税の額（円）", in_honzei, "1万円未満は切り捨てて計算します（国税通則法118条3項）"),
    hotei_field,
    kigen_warn,
    encho_field,
    kubun_field,
    teishutsu_field,
    field("完納した日", in_kanno, "延滞税・利子税はこの日まで日割りで計算します"),
  );

  function recalc() {
    const is_rishi = in_shurui.value === "利子税";
    const hizuke = is_rishi ? null : ENTAIZEI_KUBUN[in_kubun.value]["日付"];
    hotei_label.textContent = is_rishi ? "延長前の提出期限" : "法定納期限";
    hotei_note.textContent = is_rishi
      ? "事業年度終了の日の翌日から2月を経過する日（3月決算なら5月31日）。休日でもずらしません"
      : "この日の翌日から日数を数えます";
    kubun_field.hidden = is_rishi;
    encho_field.hidden = !is_rishi;
    teishutsu_field.hidden = hizuke === null;
    teishutsu_label.textContent =
      hizuke === "通知日" ? "通知書の日付（発せられた日）" : "申告書を提出した日";
    teishutsu_note.textContent =
      hizuke === "通知日"
        ? "この日の翌日から1月を経過する日が納期限になります（国税通則法35条2項2号）"
        : "この日が納期限になります（国税通則法35条2項1号）";

    // 利子税の始まり（延長前の日）は「期限」ではなく日付で決まり、休日でも動かない（法人税法75条7項）
    const kigen = is_rishi ? [in_encho.value] : [in_hotei.value];
    kigen_warn.replaceChildren(
      kigen.some((d) => d && is_donichi(d))
        ? warn_line(
            "入力した期限が土曜か日曜です。期限は次の開庁日に延びるので（国税通則法10条2項）、延びた後の日を入れてください。祝日・年末年始も同じです。",
          )
        : "",
    );

    const input = {
      shurui: in_shurui.value,
      honzei: Number(String(in_honzei.value).replace(/[^0-9]/g, "") || 0),
      hotei_nokigen: in_hotei.value,
      kubun: in_kubun.value,
      teishutsu_bi: in_teishutsu.value,
      encho_kigen: in_encho.value,
      kanno_bi: in_kanno.value,
    };

    show_result(result_area, () => {
      const r = calc_entaizei(input, tables);
      return r.ok ? render_entaizei_result(r, input, tables) : message_box(r.riyu);
    });
  }

  for (const el of [in_shurui, in_honzei, in_hotei, in_encho, in_kubun, in_teishutsu, in_kanno]) {
    el.addEventListener("input", recalc);
    el.addEventListener("change", recalc);
  }

  root.replaceChildren(
    page_title("延滞税・利子税", "納付が遅れたときの附帯税"),
    form,
    result_area,
  );
  recalc();
}

/** 延滞税・利子税の結果・計算過程・根拠を組み立てる */
function render_entaizei_result(r, input, tables) {
  const blocks = [];

  if (r.nozoku_kikan) {
    blocks.push(
      warn_line(
        input.kubun === "源泉"
          ? "法定納期限から1年を過ぎた分は、計算の期間から除きました（国税通則法61条3項）。不正の行為があり、調査による納税の告知を予知して納付したときは除けません。"
          : "法定納期限から1年を過ぎた分は、計算の期間から除きました（国税通則法61条1項）。当初の申告が期限内で、不正の行為がない場合の額です。当初の申告が期限後のとき、減額更正のあとの申告・更正のときは額が変わります（要相談）。",
      ),
    );
  }
  if ((input.kubun === "更正" || input.kubun === "決定") && r.nokigen && is_donichi(r.nokigen)) {
    blocks.push(
      warn_line(
        `納期限（${format_hizuke(r.nokigen)}）が土曜か日曜です。実際の納期限は次の開庁日になるため（国税通則法10条2項）、延滞税がこの額より少し少なくなることがあります。`,
      ),
    );
  }
  if (r.encho_go_no_entai) {
    blocks.push(
      warn_line(
        `延長後の期限を過ぎて納付しています。下の額は延長後の期限までの利子税だけです。過ぎた分は、「計算するもの」を延滞税にし、法定納期限に${format_hizuke(input.encho_kigen)}を入れて別に計算してください。`,
      ),
    );
  }

  blocks.push(
    result_card(
      `${r.shurui}の額`,
      format_en(r.zeigaku),
      [
        { label: "計算の基礎となる税額", value: format_en(r.kiso_zeigaku) },
        { label: "本税の額", value: format_en(input.honzei) },
      ],
    ),
  );

  if (r.riyu_zero) blocks.push(note_block("0円になる理由", [r.riyu_zero]));

  const steps = [
    {
      label: "計算の基礎となる税額",
      value: format_en(r.kiso_zeigaku),
      note: "本税の額の1万円未満を切り捨て（国税通則法118条3項）",
    },
  ];

  if (r.ni_tsuki_keika_bi) {
    steps.push({
      label: "納期限の翌日から2月を経過する日",
      value: format_hizuke(r.ni_tsuki_keika_bi),
      note:
        `納期限 ${format_hizuke(r.nokigen)} の翌日を起算日として、` +
        "応当する日の前日に満了します（国税通則法10条1項3号）",
    });
  }

  if (r.nozoku_kikan) {
    steps.push({
      label: "期間から除く日数",
      value: `${count_days(r.nozoku_kikan["開始"], r.nozoku_kikan["終了"])}日`,
      note: `${format_hizuke(r.nozoku_kikan["開始"])} 〜 ${format_hizuke(r.nozoku_kikan["終了"])}（国税通則法61条）`,
    });
  }

  for (const k of r.kikan) {
    for (const row of k.rows) {
      steps.push({
        label: `${k["名称"]}（${row["適用年表示"]}）`,
        value: format_en(row["金額"]),
        note:
          `${format_hizuke(row["開始"])} 〜 ${format_hizuke(row["終了"])}　${row["日数"]}日 × 年${row["割合"]}%` +
          " ／ 1円未満切捨て（租税特別措置法96条2項）",
      });
    }
  }

  steps.push({
    label: `${r.shurui}の額`,
    value: format_en(r.zeigaku),
    note:
      `合計 ${format_en(r.kiritsute_mae ?? 0)} の100円未満を切り捨て。` +
      "全額が1,000円未満のときは全額を切り捨てます（国税通則法119条4項）",
  });

  blocks.push(breakdown(steps));

  blocks.push(
    note_block("この計算について", tables.entaizei["注記"].slice(0, 4)),
    note_block("このツールでは扱わないもの（要相談）", tables.entaizei["扱わないもの"]),
    note_block("根拠", [
      ...tables.entaizei["出典"].map((s) => s["名称"]),
      `年別の割合の最終確認日：${format_hizuke(tables.entaizei["最終確認日"])}`,
    ]),
  );

  return blocks;
}

// ------------------------------------------------------------ 登録免許税画面

async function render_toroku_menkyozei() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let tables;
  try {
    tables = await load_toroku_menkyozei_tables();
  } catch {
    root.replaceChildren(
      page_title("登録免許税"),
      message_box(
        "税額表を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても使えます。",
      ),
    );
    return;
  }
  const setting = tables.toroku_menkyozei;
  const hyo = tables.toroku_menkyozei_hyo;

  const in_bi = date_input(today_iso());
  const in_gou = select_input(
    hyo["号"].map((g) => ({
      value: String(g["号"]),
      label: `第${g["号"]}号　${g["見出し"].split("\n")[0].split("　").slice(1).join("　").slice(0, 20)}`,
    })),
    "1",
  );
  const in_shurui = select_group_input();
  const in_hojin = select_input(
    setting["二値定額の区分"]["選択肢"].map((o) => ({ value: o.value, label: o.label })),
    "会社",
  );
  const in_kingaku = money_input({ placeholder: "0" });
  const in_suryo = number_input({ min: 1, value: 1 });
  const in_keigen = select_input([{ value: "", label: "なし（本則で計算）" }], "");
  const in_shutoku = date_input("");

  const kingaku_field = field("課税標準（円）", in_kingaku, "―");
  const kingaku_label = kingaku_field.querySelector(".field__label");
  const kingaku_note = kingaku_field.querySelector(".field__note");
  const suryo_field = field("数量", in_suryo, "―");
  const suryo_label = suryo_field.querySelector(".field__label");
  const suryo_note = suryo_field.querySelector(".field__note");
  const hojin_field = field(setting["二値定額の区分"]["見出し"], in_hojin, setting["二値定額の区分"]["補足"]);
  const keigen_field = field("軽減の適用", in_keigen, "―");
  const keigen_note = keigen_field.querySelector(".field__note");
  const shutoku_field = field("住宅用家屋を新築・取得した日", in_shutoku, "―");
  const shutoku_note = shutoku_field.querySelector(".field__note");

  const kingaku_wrap = h("div", { hidden: true }, kingaku_field);
  const suryo_wrap = h("div", { hidden: true }, suryo_field);
  const hojin_wrap = h("div", { hidden: true }, hojin_field);
  const keigen_wrap = h("div", { hidden: true }, keigen_field);
  const shutoku_wrap = h("div", { hidden: true }, shutoku_field);
  const shurui_warn = h("div", {});
  const result_area = h("div", { class: "result-area" });

  const form = h("section", { class: "form" },
    field("登記を受ける日", in_bi, "軽減措置が使えるかどうかは、この日または新築・取得の日で決まります"),
    field("登記の区分", in_gou, "扱うのは不動産の登記と会社の商業登記だけです"),
    field("登記の種類", in_shurui, "別表第一の区分をそのまま出しています"),
    shurui_warn,
    hojin_wrap,
    kingaku_wrap,
    suryo_wrap,
    keigen_wrap,
    shutoku_wrap,
  );

  /** 選んだ号に合わせて、登記の種類の選択肢を入れ替える */
  function fill_shurui(keep) {
    const gou = hyo["号"].find((g) => String(g["号"]) === in_gou.value);
    const groups = leaf_groups(gou).map((grp) => ({
      見出し: grp["見出し"].slice(0, 30),
      options: grp["葉"].map((l) => ({
        value: l["パス"],
        // ラベルは第1段を optgroup 側に出しているので、ここは残りの階層と名称
        label: `${l["パス"].replace(/^第\d+号/, "").replace(grp["見出し"].split("　")[0], "")}　${l["名称"]}`
          .replace(/^　+/, "")
          .slice(0, 60),
      })),
    }));
    const all = groups.flatMap((g) => g.options.map((o) => o.value));
    const selected = keep && all.includes(keep) ? keep : all[0];
    in_shurui.fill(groups, selected);
    in_shurui.value = selected;
  }

  /** 選んだ登記に合わせて、出す入力欄と文言を組み替える */
  function apply_shurui() {
    const found = pick_leaf(hyo, in_shurui.value);
    if (!found) return null;
    const ha = found["葉"];
    const ritsu = ha["税率"];

    const chui = setting["葉ごとの注意"][ha["パス"]] ?? [];
    shurui_warn.replaceChildren(...chui.map((t) => warn_line(t)));

    const is_teigaku = ritsu["種別"] === "定額" || ritsu["種別"] === "二値定額";
    const is_niti = ritsu["種別"] === "二値定額";
    // 二値定額で「会社」を選んだときだけ資本金の額を聞く
    const kaisha = is_niti && in_hojin.value === "会社";
    const kingaku_iru = ritsu["種別"] === "定率" || kaisha;

    hojin_wrap.hidden = !is_niti;
    kingaku_wrap.hidden = !kingaku_iru;
    suryo_wrap.hidden = !is_teigaku;

    if (kingaku_iru) {
      kingaku_label.textContent = `${ha["課税標準"]}（円）`;
      const hosoku = setting["課税標準の補足"][ha["課税標準"]] ?? "";
      kingaku_note.textContent = hosoku;
      kingaku_note.hidden = hosoku === "";
    }
    if (is_teigaku) {
      suryo_label.textContent = ha["課税標準"];
      suryo_note.textContent =
        ha["但書"] && ha["但書"]["種別"] === "個数超過の別建て"
          ? `この計算は申請書1件分です。${ha["但書"]["原文"]}`
          : "この計算は申請書1件分です";
    }

    // 軽減。対象でない登記に切り替えたら選択を戻す（前の選択が残ると誤った税額になる）
    const kouho = keigen_for_leaf(setting, ha["パス"]);
    keigen_wrap.hidden = kouho.length === 0;
    if (kouho.length === 0) {
      in_keigen.value = "";
      shutoku_wrap.hidden = true;
    } else {
      const cur = kouho.some((k) => k["キー"] === in_keigen.value) ? in_keigen.value : "";
      in_keigen.replaceChildren(
        h("option", { value: "" }, "なし（本則で計算）"),
        ...kouho.map((k) => h("option", { value: k["キー"] }, k["選択肢の文言"])),
      );
      in_keigen.value = cur;
      const erabu = kouho.find((k) => k["キー"] === cur);
      keigen_note.textContent = erabu ? erabu["補足"] : "対象かどうかは条文で確認してください";
      const shutoku_iru = erabu?.["期間の判定日"] === "新築・取得の日";
      shutoku_wrap.hidden = !shutoku_iru;
      if (shutoku_iru) shutoku_note.textContent = erabu["1年以内の注意"];
    }
    return ha;
  }

  function recalc() {
    show_result(result_area, () => {
      const ha = apply_shurui();
      const input = {
        toki_bi: in_bi.value,
        path: in_shurui.value,
        kingaku: Number(String(in_kingaku.value).replace(/[^0-9]/g, "") || 0),
        suryo: Number(in_suryo.value || 0),
        keigen_key: in_keigen.value || null,
        shutoku_bi: shutoku_wrap.hidden ? null : in_shutoku.value,
        hojin_kubun: in_hojin.value,
      };
      const r = calc_toroku_menkyozei(input, tables);
      if (!r.ok) {
        return [
          message_box(r.riyu),
          ...(r["原文"] ? [note_block("税率欄の原文", [r["原文"]])] : []),
        ];
      }
      return render_toroku_result(r, input, tables, ha);
    });
  }

  in_gou.addEventListener("change", () => {
    fill_shurui(null);
    recalc();
  });
  for (const el of [in_bi, in_shurui, in_hojin, in_kingaku, in_suryo, in_keigen, in_shutoku]) {
    el.addEventListener("input", recalc);
    el.addEventListener("change", recalc);
  }

  fill_shurui(null);
  root.replaceChildren(
    page_title("登録免許税", "不動産の登記と会社の商業登記"),
    form,
    result_area,
  );
  recalc();
}

/** 「千分の四（4/1000）」のように税率を表す */
function ritsu_hyoji(ritsu) {
  return `${ritsu["原文"]}（${ritsu["分子"]}/${ritsu["分母"]}）`;
}

/** 軽減が効かなかったときの1行 */
function keigen_keikoku_bun(w) {
  if (w["種別"] === "期限後") {
    return (
      `${w["根拠"]}の軽減は${format_hizuke(w["適用終了日"])}までです。` +
      "この日より後のため本則で計算しました。延長されている場合は税額表の差し替えが必要です。"
    );
  }
  if (w["種別"] === "開始前") {
    return `${w["根拠"]}の軽減は${format_hizuke(w["適用開始日"])}からです。本則で計算しました。`;
  }
  return `${w["根拠"]}の軽減は判定できませんでした。${w["理由"] ?? ""}`;
}

/** 登録免許税の結果・計算過程・根拠を組み立てる */
function render_toroku_result(r, input, tables, ha) {
  const setting = tables.toroku_menkyozei;
  const hyo = tables.toroku_menkyozei_hyo;
  const blocks = [];

  if (r["軽減の警告"]) blocks.push(warn_line(keigen_keikoku_bun(r["軽減の警告"])));
  if (r["一年の警告"]) {
    const w = r["一年の警告"];
    blocks.push(
      warn_line(
        `取得から1年を過ぎているため、軽減を使わずに計算しました。${w["文"]}` +
          (w["延長なら"] === null ? "" : `事情が認められる場合は${format_en(w["延長なら"])}です。`),
      ),
    );
  }
  const sagaru = erabeba_sagaru_keigen(input, tables);
  if (sagaru.length > 0) {
    blocks.push(
      warn_line(
        `軽減を選んでいません。次に当てはまるときは「軽減の適用」で選んでください：${sagaru
          .map((k) => `${k["文言"]}→${format_en(k["税額"])}`)
          .join("／")}`,
      ),
    );
  }

  blocks.push(
    result_card("登録免許税額", format_en(r["税額"]), [
      { label: "登記の種類", value: `${r["葉"]["パス"]}` },
      {
        label: "適用する税率",
        value: r["種別"] === "定率" ? `${r["適用"]}　${ritsu_hyoji(r["税率"])}` : r["葉"]["税率"]["原文"],
      },
      { label: "登記を受ける日", value: format_hizuke(input.toki_bi) },
    ]),
  );

  const steps = [
    {
      label: "登記の種類",
      value: r["葉"]["パス"],
      note: r["葉"]["名称"],
    },
  ];

  if (r["種別"] === "定率") {
    steps.push({
      label: r["葉"]["課税標準"],
      value: format_en(r["課税標準"]),
      note: r["課税標準を千円にした"]
        ? `入力額 ${format_en(input.kingaku)} は全額が千円未満のため千円とします（登録免許税法15条）`
        : `入力額 ${format_en(input.kingaku)} の千円未満を切り捨て（国税通則法118条1項）`,
    });
    if (r["適用"] === "軽減") {
      steps.push({
        label: "適用する軽減",
        value: r["軽減"]["根拠"],
        note:
          `${format_hizuke(r["軽減の定義"]["適用開始日"])}から${format_hizuke(r["軽減の定義"]["適用終了日"])}まで` +
          `／${r["軽減"]["期間の判定日"]}（${format_hizuke(r["軽減の判定日"])}）で判定`,
      });
    }
    steps.push({
      label: "税率",
      value: ritsu_hyoji(r["税率"]),
      note: r["適用"] === "軽減" ? "租税特別措置法の軽減税率" : "登録免許税法 別表第一の税率",
    });
    steps.push({
      label: "税額",
      value: format_en(r["百円未満切捨て後"]),
      note:
        `${format_number(r["課税標準"])} × ${r["税率"]["分子"]}/${r["税率"]["分母"]} = ` +
        `${format_number(r["計算額"])}円 の百円未満を切り捨て（国税通則法119条1項）`,
    });
    if (r["最低税額の適用"] === "但書") {
      steps.push({
        label: "最低税額",
        value: format_en(r["税額"]),
        note: r["葉"]["但書"]["原文"],
      });
    } else if (r["最低税額の適用"] === "登免法19条") {
      steps.push({
        label: "最低税額",
        value: format_en(r["税額"]),
        note: "税率を適用して計算した金額が千円に満たないため千円とします（登録免許税法19条）",
      });
    }
  } else {
    if (r["区分の理由"]) {
      steps.push({
        label: setting["二値定額の区分"]["見出し"],
        value: setting["二値定額の区分"]["選択肢"].find((o) => o.value === input.hojin_kubun)?.label ?? "―",
        note: r["区分の理由"],
      });
    }
    steps.push({
      label: "単価",
      value: `${format_en(r["単価"])}（${r["葉"]["税率"]["単位"]}につき）`,
      note: r["葉"]["税率"]["原文"],
    });
    steps.push({
      label: r["葉"]["課税標準"],
      value: `${format_number(r["数量"])}`,
      note: "この計算は申請書1件分です",
    });
    if (r["但書の適用"]) {
      steps.push({
        label: "但書の適用",
        value: format_en(r["税額"]),
        note: `${r["但書の適用"]["原文"]}　※最低税額ではなく別建ての額のため、単価×数量ではなくこの額になります`,
      });
    } else {
      steps.push({
        label: "税額",
        value: format_en(r["税額"]),
        note: `${format_number(r["単価"])} × ${format_number(r["数量"])}　定額課税に端数処理はありません`,
      });
    }
  }

  blocks.push(breakdown(steps));

  // 手元の登記と突き合わせられるよう、別表の原文をそのまま出す
  blocks.push(
    note_block(`別表第一 ${r["葉"]["パス"]}`, [
      r["葉"]["名称"],
      `課税標準：${r["葉"]["課税標準"]}`,
      `税率：${r["葉"]["税率"]["原文"]}`,
      ...(r["葉"]["但書"] ? [`但書：${r["葉"]["但書"]["原文"]}`] : []),
    ]),
    note_block(`第${r["号"]["号"]}号の範囲`, r["号"]["見出し"].split("\n")),
  );

  blocks.push(
    note_block("この計算について", setting["共通の注記"]),
    note_block("このツールでは扱わないもの（要相談）", setting["扱わないもの"]),
    note_block("根拠", [
      ...setting["出典"].map((s) => s["名称"]),
      `税額表の取得日：${format_hizuke(hyo["取得日"])}（${hyo["出典"]["登録免許税法"]["最終改正"]}／${hyo["出典"]["租税特別措置法"]["最終改正"]}）`,
      `その他の文言の最終確認日：${format_hizuke(setting["最終確認日"])}`,
    ]),
  );

  return blocks;
}

// -------------------------------------------------------- 法人税の早見表画面

/** 直近の4月1日。事業年度開始日は過去の日付なので、今日を既定にすると誤入力になりやすい */
function chokkin_no_shigatsu_ichinichi() {
  const d = new Date();
  const y = d.getMonth() + 1 >= 4 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-04-01`;
}

async function render_hojinzei_hayami() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let data;
  try {
    data = await load_hojinzei_hayami();
  } catch {
    root.replaceChildren(
      page_title("法人税の早見表"),
      message_box(
        "率の表を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても使えます。",
      ),
    );
    return;
  }

  const in_bi = date_input(chokkin_no_shigatsu_ichinichi());
  const result_area = h("div", { class: "result-area" });

  function recalc() {
    show_result(result_area, () => render_hayami(data, in_bi.value));
  }
  in_bi.addEventListener("input", recalc);
  in_bi.addEventListener("change", recalc);

  root.replaceChildren(
    page_title("法人税の早見表", "資本金1億円以下の普通法人・標準税率"),
    h("section", { class: "form" },
      field("事業年度開始日", in_bi, "軽減税率が使えるかどうかは、この日で決まります"),
    ),
    result_area,
  );
  recalc();
}

/** 早見表の中身を組み立てる */
function render_hayami(data, kaishi_bi) {
  const r = build_zeigaku_hyo(data, kaishi_bi);
  if (!r.ok) return message_box(r.riyu);

  const kinto = build_kintowari_hyo(data);
  const jikko = horitsu_jikko_zeiritsu(data, { boei: false });
  const jikko_boei = horitsu_jikko_zeiritsu(data, { boei: true });
  const blocks = [];

  if (r["防衛特別法人税の率が無い"]) {
    blocks.push(
      warn_line(
        "防衛特別法人税の率が読み込めていません（令和8年4月1日以後に開始する事業年度にかかります）。" +
          "通信できる場所で開き直してください。",
      ),
    );
  }

  if (r["軽減の期限切れ"]) {
    blocks.push(
      warn_line(
        `中小法人の軽減税率の特例（租税特別措置法42条の3の2）は、${format_hizuke(r["軽減の適用終了日"])}までに開始する事業年度までです。` +
          "この表は本則の19%で組みました。延長されている場合は率の表の差し替えが必要です。",
      ),
    );
  }

  blocks.push(
    warn_line(
      "次の法人には、この表を使えません（実際はもっと多くなります）。資本金5億円以上の法人の100%子法人／前3年の所得が年平均15億円を超える法人／3以上の都道府県に事務所がある資本金1,000万円以上の法人。",
    ),
  );

  // ---- 表1 所得規模別の納税額と負担率
  blocks.push(
    h("section", { class: "block" },
      h("h2", { class: "block__title" }, "所得規模別の納税額と負担率"),
      h("p", { class: "block__lead" },
        `事業年度開始日 ${format_hizuke(kaishi_bi)}　／　均等割は含みません`,
      ),
      h("div", { class: "hayami" },
        r["行"].map((g) =>
          h("div", { class: "hayami__card" },
            h("div", { class: "hayami__head" },
              h("span", { class: "hayami__shotoku" }, `所得 ${format_en(g["所得"])}`),
              h("span", { class: "hayami__ritsu" }, `${(g["負担率"] * 100).toFixed(1)}%`),
            ),
            h("dl", { class: "hayami__uchiwake" },
              [
                ["法人税", g["法人税"]],
                ["地方法人税", g["地方法人税"]],
                ["住民税 法人税割", g["住民税法人税割"]],
                ["事業税", g["事業税"]],
                ["特別法人事業税", g["特別法人事業税"]],
                // 適用のない事業年度は行ごと出さない（0円と書くと「かかるが0円」と読める）
                ...(g["防衛特別法人税"] === null ? [] : [["防衛特別法人税", g["防衛特別法人税"]]]),
              ].flatMap(([label, v]) => [
                h("dt", {}, label),
                h("dd", {}, format_en(v)),
              ]),
            ),
            h("p", { class: "hayami__gokei" },
              h("span", {}, "合計"),
              h("strong", {}, format_en(g["合計"])),
            ),
          ),
        ),
      ),
    ),
  );

  // ★法定実効税率は事業年度開始日で切り替えない。税効果は解消見込み期の率を使うため両方を出す
  const zr = data["税率"];
  const jigyo_kubun = zr["事業税所得割"]["区分"];
  const honsoku =
    `法人税${zr["法人税"]["本則"]}%・事業税${jigyo_kubun[jigyo_kubun.length - 1]["率"].toFixed(1)}%で計算`;
  const boei_b = zr["防衛特別法人税"];
  blocks.push(
    note_block(
      "法定実効税率（会計の税効果で使う率）",
      jikko_boei === null
        ? [
            `${(jikko * 100).toFixed(2)}%（本則。${honsoku}）`,
            "式：（法人税率 ×（1 ＋ 地方法人税率 ＋ 住民税法人税割率）＋ 事業税率 ×（1 ＋ 特別法人事業税率））÷（1 ＋ 事業税率 ×（1 ＋ 特別法人事業税率））",
            "年800万円以下の部分は軽減税率が効くため、上の表の負担率はこれより低く出ます。",
          ]
        : [
            `${(jikko_boei * 100).toFixed(2)}%（${format_hizuke(boei_b["適用開始日"])}以後に開始する事業年度。` +
              `本則。${honsoku}、防衛特別法人税${boei_b["率"]}%を含む）`,
            `${(jikko * 100).toFixed(2)}%（それより前に開始する事業年度）`,
            "税効果では、一時差異が解消すると見込まれる期の率を使います。事業年度開始日ではなく解消見込み期で選んでください。",
            "式：（法人税率 ×（1 ＋ 地方法人税率 ＋ 住民税法人税割率 ＋ 防衛特別法人税率）＋ 事業税率 ×（1 ＋ 特別法人事業税率））÷（1 ＋ 事業税率 ×（1 ＋ 特別法人事業税率））",
            `防衛特別法人税の基礎控除（年${format_en(boei_b["基礎控除額"])}）は率に織り込みません（企業会計基準委員会 実務対応報告第48号 第9項）。`,
            "年800万円以下の部分は軽減税率が効くため、上の表の負担率はこれより低く出ます。",
          ],
    ),
  );

  // ---- 表2 均等割
  const kinto_gyo = (title, kubun, with_juugyoin) =>
    h("div", { class: "kinto" },
      h("h3", { class: "kinto__title" }, title),
      h("table", { class: "schedule" },
        h("thead", {},
          h("tr", {},
            h("th", { class: "schedule__th" }, "資本金等の額"),
            with_juugyoin && h("th", { class: "schedule__th" }, "従業者数"),
            h("th", { class: "schedule__th schedule__th--num" }, "年額"),
          ),
        ),
        h("tbody", {},
          kubun.map((k) =>
            h("tr", {},
              h("td", { class: "schedule__year" }, k["資本金等の額"] === "―" ? k["区分"] : k["資本金等の額"]),
              with_juugyoin && h("td", { class: "schedule__year" }, k["従業者数"]),
              h("td", { class: "schedule__num" }, format_en(k["税額"])),
            ),
          ),
        ),
      ),
    );

  const saitei = kinto["赤字でも出る最低額"];
  blocks.push(
    h("section", { class: "block" },
      h("h2", { class: "block__title" }, "均等割（赤字でも課されます）"),
      result_card("最低でも年間", format_en(saitei["合計"]), [
        { label: "道府県民税", value: format_en(saitei["道府県民税"]) },
        { label: "市町村民税", value: format_en(saitei["市町村民税"]) },
      ]),
      h("p", { class: "block__lead" }, saitei["説明"]),
      kinto_gyo("道府県民税（地方税法52条1項）", kinto["道府県民税"]["区分"], false),
      kinto_gyo("市町村民税（地方税法312条1項）", kinto["市町村民税"]["区分"], true),
    ),
  );

  blocks.push(
    note_block("均等割の区分の見かた", [
      ...kinto["判定の注意"],
      kinto["市町村民税"]["非対称の注意"],
    ]),
    note_block("この表について", data["共通の注記"]),
    note_block("このツールでは扱わないもの（要相談）", data["扱わないもの"]),
    note_block("根拠", [
      ...data["出典"].map((s) => s["名称"]),
      `率の最終確認日：${format_hizuke(data["最終確認日"])}`,
      `収録開始日：${format_hizuke(data["収録開始日"])}（${data["収録開始日の理由"]}）`,
    ]),
  );

  return blocks;
}

// ------------------------------------------------------------ 和暦・西暦画面

/** 「令和8年」「令和元年」のように、元号年を1年は「元」で表す */
function nengo_hyoji(mei, nen) {
  return `${mei}${nen === 1 ? "元" : nen}年`;
}

async function render_gengo() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let data;
  try {
    data = await load_gengo();
  } catch {
    root.replaceChildren(
      page_title("和暦・西暦"),
      message_box(
        "元号早見表を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても使えます。",
      ),
    );
    return;
  }

  const list = data["元号一覧"];
  const this_year = new Date().getFullYear();

  // 開いた時点の元号・元号年を既定値にする（見本アプリの「今日」相当）
  const kyou = gengo_from_seireki(this_year, list, this_year);
  const kyou_kouho = kyou.ok ? kyou.kouho[kyou.kouho.length - 1] : null;

  const in_muki = radio_input(
    [
      { value: "wareki", label: "和暦から変換" },
      { value: "seireki", label: "西暦から変換" },
    ],
    "wareki",
  );
  const in_mei = select_input(
    [...list].reverse().map((g) => ({ value: g["名称"], label: g["名称"] })),
    kyou_kouho?.mei ?? "令和",
  );
  const in_gengo_nen = number_input({ min: 1, value: kyou_kouho?.gengo_nen ?? "" });
  const in_seireki = number_input({ min: list[0]["開始西暦年"], value: this_year });

  const wareki_field = h("div", { class: "field-row" },
    field("元号", in_mei),
    field("年", in_gengo_nen),
  );
  const seireki_field = field("西暦（年）", in_seireki);
  const seireki_wrap = h("div", { hidden: true }, seireki_field);
  const result_area = h("div", { class: "result-area" });
  const guide = guide_box("");

  // 未入力のときは見出し直下の案内を出し、結果欄は空にする
  function show_guide(text) {
    guide.textContent = text;
    guide.hidden = false;
    result_area.replaceChildren();
  }

  const form = h("section", { class: "form" },
    field("変換の方向", in_muki),
    wareki_field,
    seireki_wrap,
  );

  function recalc() {
    const is_seireki = in_muki.value === "seireki";
    wareki_field.hidden = is_seireki;
    seireki_wrap.hidden = !is_seireki;

    if (is_seireki) {
      const seireki = Number(in_seireki.value || 0);
      if (seireki <= 0) {
        show_guide("西暦の年を入力すると、和暦と年齢の目安が下に出ます。");
        return;
      }
      guide.hidden = true;
      show_result(result_area, () => {
        const r = gengo_from_seireki(seireki, list, this_year);
        return r.ok
          ? render_gengo_result({ muki: "seireki", seireki, r }, data, this_year)
          : message_box(r.riyu);
      });
    } else {
      const mei = in_mei.value;
      const gengo_nen = Number(in_gengo_nen.value || 0);
      if (gengo_nen <= 0) {
        show_guide("元号と年を入力すると、西暦と年齢の目安が下に出ます。");
        return;
      }
      guide.hidden = true;
      show_result(result_area, () => {
        const r = seireki_from_gengo(mei, gengo_nen, list, this_year);
        return r.ok
          ? render_gengo_result({ muki: "wareki", mei, gengo_nen, r }, data, this_year)
          : message_box(r.riyu);
      });
    }
  }

  for (const el of [in_muki, in_mei, in_gengo_nen, in_seireki]) {
    el.addEventListener("input", recalc);
    el.addEventListener("change", recalc);
  }

  root.replaceChildren(
    page_title("和暦・西暦", "和暦⇄西暦・年齢の概算（年単位）"),
    guide,
    form,
    result_area,
  );
  recalc();
}

/** 和暦・西暦の結果・計算過程・根拠を組み立てる */
function render_gengo_result(input, data, this_year) {
  const r = input.r;
  const blocks = [];

  if (r.keikoku) blocks.push(warn_line(r.keikoku));

  const seireki = input.muki === "wareki" ? r.seireki : input.seireki;
  const nenrei = seireki <= this_year ? calc_nenrei_gaisan(seireki, this_year) : null;
  // ★年齢は1つだけ出す（判断ログ D-32）。
  //   誕生日が来ているかで1歳ぶれるが、ラベルを「今年の誕生日で」にすれば
  //   誕生日前は1歳若いことが言外に伝わる。幅や括弧で足すと情報が多すぎる。
  const nenrei_hyoji = nenrei?.ok ? `満${nenrei.saiko}歳` : null;
  const nenrei_sub = nenrei_hyoji ? [{ label: "今年の誕生日で", value: nenrei_hyoji }] : [];

  if (input.muki === "wareki") {
    blocks.push(
      result_card(nengo_hyoji(input.mei, input.gengo_nen), `西暦${seireki}年`, nenrei_sub),
      breakdown([
        {
          label: "西暦",
          value: `${seireki}年`,
          note: `${input.mei}の開始西暦年 ＋ ${nengo_hyoji(input.mei, input.gengo_nen)} − 1年`,
        },
      ]),
    );
  } else {
    const kouho_hyoji = r.kouho.map((k) => nengo_hyoji(k.mei, k.gengo_nen)).join("・");
    blocks.push(
      result_card(`西暦${seireki}年`, kouho_hyoji, nenrei_sub),
      breakdown(
        r.kouho.map((k) => ({
          label: k.mei,
          value: nengo_hyoji(k.mei, k.gengo_nen).replace(k.mei, ""),
          note: `${k.mei}の開始西暦年からの年数`,
        })),
      ),
    );
  }

  if (seireki > this_year) {
    blocks.push(
      note_block("年齢について", ["入力が今年より先の年のため、年齢は計算していません。"]),
    );
  }

  blocks.push(
    note_block("このツールでは扱わないもの（要相談）", [
      "月日を含む正確な変換（改元日をまたぐ月日の判定）",
      "明治5年以前の太陰太陽暦（旧暦）",
      "干支",
    ]),
    note_block("年齢の概算について", [
      "入力した年を「生まれ年」とみなした場合の、今年の誕生日を迎えたあとの満年齢です。" +
        "誕生日がまだのときは、これより1歳若くなります。",
    ]),
    note_block("根拠", [
      ...data["出典"].map((s) => s["名称"]),
      `元号一覧の最終確認日：${format_hizuke(data["最終確認日"])}`,
    ]),
  );

  return blocks;
}

// -------------------------------------------------------- ふるさと納税画面

/**
 * data/furusato.json の「版」が収録している寄附年（西暦）の一覧を、新しい順で返す。
 * 「適用終了年」が無い（＝現在も有効）版は考慮しない前提の書き方はせず、
 * 無いときはその版の開始年だけを1年分として数える（pick_version と同じ前提）。
 */
function furusato_nen_options(fv_list) {
  const years = new Set();
  for (const v of fv_list) {
    const kaishi = v["適用開始年"];
    // ★上限を置く。この関数は show_result() の外（画面を組み立てる前）で呼ぶので、
    //   データの「適用終了年」に極端な値が入っているとメッセージすら出せずに画面が固まる。
    const end = Math.min(v["適用終了年"] ?? kaishi, kaishi + FURUSATO_NEN_HABA_MAX);
    for (let y = kaishi; y <= end; y++) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}

/** 1つの版が並べる寄附年の上限（データが壊れたときに画面を止めないための歯止め） */
const FURUSATO_NEN_HABA_MAX = 50;

/** 扶養親族・障害者の人数欄の上限（入力欄の max と同じ値にする） */
const FUYO_NINZU_MAX = 20;

/**
 * 人数欄の値を読む。
 * ★`<input type="number">` の `max` は妥当性にしか効かず、キーボードからはいくらでも打てる。
 *   この値はそのままループ回数になるので、読む時点で丸める（打ち間違いで画面が固まるのを防ぐ）。
 */
function read_ninzu(el) {
  const n = Math.floor(Number(el.value) || 0);
  return Math.min(Math.max(n, 0), FUYO_NINZU_MAX);
}

async function render_furusato() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let tables;
  try {
    tables = await load_furusato_tables();
  } catch {
    root.replaceChildren(
      page_title("ふるさと納税"),
      message_box(
        "税率表を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても使えます。",
      ),
    );
    return;
  }

  const nen_options = furusato_nen_options(tables.furusato["版"]);
  const default_nen = kitei_nen(nen_options, new Date().getFullYear());
  // 分離課税の区分（5つ）は、既定の年分の版から取り出す。年ごとに区分の構成が変わることは
  // 想定していない（bunri_kazei.json は「令和7年分以降」の単一版）。
  const bv = pick_version(tables.bunri_kazei["版"], default_nen);
  const bunri_kubun = bv["区分"];

  // ---- 常時表示欄
  const in_nen = select_input(
    nen_options.map((y) => ({ value: y, label: format_nenbun(y) })),
    default_nen,
  );
  // ★計算方式の切り替え。既定は正式方式（法令どおり）。
  //   両方式の限度額が食い違うのは、所得税と住民税で控除額が違う3つ
  //   （生命保険料控除・地震保険料控除・ふるさと納税以外の寄附金控除）を入れたとき、
  //   配偶者特別控除・特定親族特別控除・ひとり親控除（父）があるとき、
  //   附則5条の5に落ちるとき（判断ログ D-29・D-50）。
  const in_houshiki = select_input(
    [
      { value: "seishiki", label: "正式方式（法令どおり）" },
      { value: "kani", label: "簡易方式（民間の近似）" },
    ],
    "seishiki",
  );
  const in_kyuyo = money_input({ placeholder: "0" });
  const in_shakai_hoken = money_input({ placeholder: "0" });
  const in_haigusha_umu = select_input(
    [
      { value: "nashi", label: "いない" },
      { value: "ari", label: "いる" },
    ],
    "nashi",
  );
  const in_haigusha_shotoku = money_input({ placeholder: "0" });
  const in_haigusha_nenrei = number_input({ min: 0, max: 120, placeholder: "0" });
  const in_16miman = number_input({ min: 0, max: FUYO_NINZU_MAX, value: 0 });
  const in_ippan_16_18 = number_input({ min: 0, max: FUYO_NINZU_MAX, value: 0 });
  const in_ippan_23_69 = number_input({ min: 0, max: FUYO_NINZU_MAX, value: 0 });
  const in_tokutei = number_input({ min: 0, max: FUYO_NINZU_MAX, value: 0 });
  const in_rojin = number_input({ min: 0, max: FUYO_NINZU_MAX, value: 0 });
  const in_dokyo_rojin = number_input({ min: 0, max: FUYO_NINZU_MAX, value: 0 });

  const haigusha_wrap = h(
    "div",
    { hidden: true },
    field("配偶者の合計所得金額（円）", in_haigusha_shotoku),
    field("配偶者の年齢（歳）", in_haigusha_nenrei, "老人控除対象配偶者（70歳以上）の判定に使います"),
  );

  // ---- 「詳しく入力」の各欄
  const in_jigyo = money_input({ placeholder: "0" });
  const in_fudosan = money_input({ placeholder: "0" });
  const in_nenkin = money_input({ placeholder: "0" });
  const in_sonota = money_input({ placeholder: "0" });

  const bunri_els = bunri_kubun.map((k) => {
    const in_shotoku = money_input({ placeholder: "0" });
    const in_kazei = money_input({ placeholder: "0" });
    return {
      key: k["key"],
      in_shotoku,
      in_kazei,
      el: h(
        "div",
        { class: "field-row" },
        field(`${k["表示"]}　合計所得金額に入る額（特別控除前・円）`, in_shotoku, k["補足"]),
        field(`${k["表示"]}　課税標準（特別控除後・円）`, in_kazei),
      ),
    };
  });

  const in_taishoku = money_input({ placeholder: "0" });

  const in_shin_seimei = money_input({ placeholder: "0" });
  const in_kyu_seimei = money_input({ placeholder: "0" });
  const in_shin_nenkin = money_input({ placeholder: "0" });
  const in_kyu_nenkin = money_input({ placeholder: "0" });
  const in_kaigo_iryo = money_input({ placeholder: "0" });

  const in_jishin = money_input({ placeholder: "0" });
  const in_kyu_choki = money_input({ placeholder: "0" });

  const in_shokibo = money_input({ placeholder: "0" });
  const in_iryohi = money_input({ placeholder: "0" });
  const in_zasson = money_input({ placeholder: "0" });
  const in_kifukin_hoka = money_input({ placeholder: "0" });

  const in_honnin_shogaisha = select_input(
    [
      { value: "", label: "該当なし" },
      { value: "ippan", label: "一般" },
      { value: "tokubetsu", label: "特別" },
    ],
    "",
  );
  const in_honnin_kafu = check_input("寡婦に該当する");
  const in_honnin_hitorioya = select_input(
    [
      { value: "", label: "該当なし" },
      { value: "chichi", label: "父" },
      { value: "haha", label: "母" },
    ],
    "",
  );
  const in_honnin_kinro = check_input("勤労学生に該当する");

  const in_shogai_ippan = number_input({ min: 0, max: FUYO_NINZU_MAX, value: 0 });
  const in_shogai_tokubetsu = number_input({ min: 0, max: FUYO_NINZU_MAX, value: 0 });
  const in_shogai_dokyo = number_input({ min: 0, max: FUYO_NINZU_MAX, value: 0 });

  const in_tokutei_shotoku1 = money_input({ placeholder: "0" });
  const in_tokutei_shotoku2 = money_input({ placeholder: "0" });

  const details = h(
    "details",
    { class: "details" },
    h("summary", {}, "詳しく入力"),
    h(
      "div",
      { class: "field-row" },
      field("事業所得（青色申告特別控除後・円）", in_jigyo),
      field("不動産所得（円）", in_fudosan),
    ),
    h(
      "div",
      { class: "field-row" },
      field("公的年金等に係る雑所得（円）", in_nenkin),
      field("その他の総合課税の所得（円）", in_sonota),
    ),
    ...bunri_els.map((b) => b.el),
    field("今年の退職所得の金額（円）", in_taishoku),
    h(
      "div",
      { class: "field-row" },
      field("新生命保険料（円）", in_shin_seimei),
      field("旧生命保険料（円）", in_kyu_seimei),
    ),
    h(
      "div",
      { class: "field-row" },
      field("新個人年金保険料（円）", in_shin_nenkin),
      field("旧個人年金保険料（円）", in_kyu_nenkin),
    ),
    field("介護医療保険料（円）", in_kaigo_iryo),
    h(
      "div",
      { class: "field-row" },
      field("地震保険料（円）", in_jishin),
      field("旧長期損害保険料（円）", in_kyu_choki),
    ),
    field("小規模企業共済等掛金（円）", in_shokibo),
    field("医療費控除の額（円）", in_iryohi),
    field("雑損控除の額（円）", in_zasson),
    field("ふるさと納税以外の寄附金控除の額（円）", in_kifukin_hoka),
    h(
      "div",
      { class: "field-row" },
      field("本人の障害者区分", in_honnin_shogaisha),
      field("本人のひとり親区分", in_honnin_hitorioya),
    ),
    in_honnin_kafu,
    in_honnin_kinro,
    field("家族の障害者の人数　一般（人）", in_shogai_ippan),
    field("家族の障害者の人数　特別（人）", in_shogai_tokubetsu),
    field(
      "家族の障害者の人数　同居特別（人）",
      in_shogai_dokyo,
      "上で数えた扶養親族のうち、障害者である人数を入れてください",
    ),
    h(
      "div",
      { class: "field-row" },
      field("所得のある特定親族（19〜22歳）①の合計所得金額（円）", in_tokutei_shotoku1),
      field("所得のある特定親族（19〜22歳）②の合計所得金額（円）", in_tokutei_shotoku2),
    ),
  );

  const result_area = h("div", { class: "result-area" });
  const guide = guide_box("給与収入を入力すると、限度額の目安が下に出ます。");

  const form = h(
    "section",
    { class: "form" },
    field("適用年分（寄附する年）", in_nen),
    field(
      "計算方式",
      in_houshiki,
      "簡易方式は法令の方式ではありません",
    ),
    field("給与収入（円）", in_kyuyo),
    field("社会保険料等の支払額（円）", in_shakai_hoken),
    field("配偶者", in_haigusha_umu),
    haigusha_wrap,
    field("扶養親族の人数　16歳未満（人）", in_16miman, "自分の扶養にしている人数。配偶者の扶養にしている子は数えません。住民税がかかるかどうかの判定に使うので、いる場合は必ず入れてください"),
    field("扶養親族の人数　一般（16〜18歳、人）", in_ippan_16_18),
    field("扶養親族の人数　特定（19〜22歳、人）", in_tokutei),
    field("扶養親族の人数　一般（23〜69歳、人）", in_ippan_23_69),
    field("扶養親族の人数　老人（70歳以上、人）", in_rojin),
    field("扶養親族の人数　同居老親等（70歳以上、人）", in_dokyo_rojin),
    details,
  );

  function recalc() {
    haigusha_wrap.hidden = in_haigusha_umu.value !== "ari";

    const kyuyo_shunyu = Number(String(in_kyuyo.value).replace(/[^0-9]/g, "") || 0);
    guide.hidden = kyuyo_shunyu > 0;
    if (kyuyo_shunyu <= 0) {
      result_area.replaceChildren();
      return;
    }

    const num = (el) => Number(String(el.value).replace(/[^0-9]/g, "") || 0);

    const haigusha =
      in_haigusha_umu.value === "ari"
        ? {
            nenrei: Number(in_haigusha_nenrei.value || 0),
            gokei_shotoku: num(in_haigusha_shotoku),
            shogaisha: null,
            dokyo_tokubetsu: false,
          }
        : null;

    const { list: fuyo_shinzoku, warn: shogai_warn } = build_fuyo_shinzoku(
      {
        miman16: read_ninzu(in_16miman),
        ippan_16_18: read_ninzu(in_ippan_16_18),
        ippan_23_69: read_ninzu(in_ippan_23_69),
        tokutei: read_ninzu(in_tokutei),
        rojin: read_ninzu(in_rojin),
        dokyo_rojin: read_ninzu(in_dokyo_rojin),
        tokutei_shotoku_list: [num(in_tokutei_shotoku1), num(in_tokutei_shotoku2)],
        shogai_ippan: read_ninzu(in_shogai_ippan),
        shogai_tokubetsu: read_ninzu(in_shogai_tokubetsu),
        shogai_dokyo_tokubetsu: read_ninzu(in_shogai_dokyo),
        haigusha,
      },
      pick_version(tables.shotokuzei["版"], Number(in_nen.value))["人的控除"],
    );

    const bunri = bunri_els
      .map((b) => ({
        kubun: b.key,
        shotoku_kingaku: num(b.in_shotoku),
        kazei_hyojun: num(b.in_kazei),
      }))
      .filter((b) => b.shotoku_kingaku > 0 || b.kazei_hyojun > 0);

    const input = {
      nen: Number(in_nen.value),
      shitei_toshi: false,
      kyuyo_shunyu,
      nenkin_zasshotoku: num(in_nenkin),
      jigyo_shotoku: num(in_jigyo),
      fudosan_shotoku: num(in_fudosan),
      sonota_sogo_shotoku: num(in_sonota),
      taishoku_shotoku_kingaku: num(in_taishoku),
      bunri,
      jinteki: {
        honnin_shogaisha: in_honnin_shogaisha.value || null,
        honnin_kafu: in_honnin_kafu.input.checked,
        honnin_hitorioya: in_honnin_hitorioya.value || null,
        honnin_kinro_gakusei: in_honnin_kinro.input.checked,
        haigusha,
        fuyo_shinzoku,
      },
      butsuteki: {
        shakai_hoken_ryo: num(in_shakai_hoken),
        shokibo_kyosai: num(in_shokibo),
        seimei_hokenryo: {
          shin_seimei: num(in_shin_seimei),
          kyu_seimei: num(in_kyu_seimei),
          shin_nenkin: num(in_shin_nenkin),
          kyu_nenkin: num(in_kyu_nenkin),
          kaigo_iryo: num(in_kaigo_iryo),
        },
        jishin_hokenryo: {
          jishin: num(in_jishin),
          kyu_chokiSongai: num(in_kyu_choki),
        },
        iryohi_kojo: num(in_iryohi),
        zasson_kojo: num(in_zasson),
        kifukin_kojo: num(in_kifukin_hoka),
      },
    };

    show_result(result_area, () => {
      const r = calc_furusato(input, tables);
      if (!r.ok) return message_box(r.riyu);
      const blocks = render_furusato_result(r, in_houshiki.value, tables);
      if (needs_16miman_kakunin(input, tables, r)) {
        blocks.unshift(
          warn_line("16歳未満の扶養親族が0人になっています。いる場合は人数を入れてください。住民税がかからず、限度額がなくなることがあります。"),
        );
      }
      if (input.butsuteki.shakai_hoken_ryo <= 0 && !r.kojo_nashi) {
        blocks.unshift(
          warn_line("社会保険料等が0円です。入れないと限度額が大きく出て、寄附しすぎになります。"),
        );
      }
      if (shogai_warn) {
        blocks.unshift(
          warn_line("障害者の人数が、対象になる扶養親族・配偶者の人数を超えています。超えた分は計算に入れていません。"),
        );
      }
      return blocks;
    });
  }

  const all_inputs = [
    in_nen,
    in_houshiki,
    in_kyuyo,
    in_shakai_hoken,
    in_haigusha_umu,
    in_haigusha_shotoku,
    in_haigusha_nenrei,
    in_16miman,
    in_ippan_16_18,
    in_ippan_23_69,
    in_tokutei,
    in_rojin,
    in_dokyo_rojin,
    in_jigyo,
    in_fudosan,
    in_nenkin,
    in_sonota,
    ...bunri_els.flatMap((b) => [b.in_shotoku, b.in_kazei]),
    in_taishoku,
    in_shin_seimei,
    in_kyu_seimei,
    in_shin_nenkin,
    in_kyu_nenkin,
    in_kaigo_iryo,
    in_jishin,
    in_kyu_choki,
    in_shokibo,
    in_iryohi,
    in_zasson,
    in_kifukin_hoka,
    in_honnin_shogaisha,
    in_honnin_hitorioya,
    in_shogai_ippan,
    in_shogai_tokubetsu,
    in_shogai_dokyo,
    in_tokutei_shotoku1,
    in_tokutei_shotoku2,
  ];
  for (const el of all_inputs) {
    el.addEventListener("input", recalc);
    el.addEventListener("change", recalc);
  }
  in_honnin_kafu.input.addEventListener("change", recalc);
  in_honnin_kinro.input.addEventListener("change", recalc);

  root.replaceChildren(
    page_title("ふるさと納税", "限度額の目安（計算方式を選べます）"),
    guide,
    form,
    result_area,
  );
  recalc();
}

/**
 * 逆算・按分の途中の金額を表示する。
 * 限度額そのものは1,000円未満切捨て済みだが、20%上限の逆算や3つの控除の内訳には
 * 円未満の端数が出る。法令の端数規定ではないので、画面では四捨五入して見せる。
 */
function format_en_marume(n) {
  return `${format_number(Math.round(n))}円`;
}

/** 所得割額の行に付ける補足（非課税・頭打ちを反映する前の額であることを示す） */
const SHOTOKUWARI_NOTE = {
  hikazei_honnin: "非課税なので、実際にはかかりません",
  hikazei_gendo: "非課税なので、実際にはかかりません",
  atamauchi: "実際には、合計所得金額（住民税）から非課税限度額を引いた額が上限です",
};

/** 限度額を出さないときの説明。nashi_riyu は calc_furusato が返す */
function furusato_nashi_bun(nashi_riyu, r) {
  const hikazei = r.engine.juminzei.hikazei;
  const jiko = "所得税が少し軽くなることはありますが、残りは自己負担です。";
  if (nashi_riyu === "hikazei_honnin") {
    return (
      `限度額はありません。障害者・寡婦・ひとり親で合計所得金額が${format_en(hikazei.honnin_joge)}以下のため、` +
      `住民税がかからず、寄附しても住民税からは引かれません。${jiko}`
    );
  }
  if (nashi_riyu === "hikazei_gendo") {
    return (
      `限度額はありません。合計所得金額が非課税の限度額（${format_en(hikazei.gendo_gaku)}）以下のため、` +
      `住民税の所得割がかからず、寄附しても住民税からは引かれません。${jiko}`
    );
  }
  if (nashi_riyu === "atamauchi") {
    return (
      `自己負担2,000円で収まる寄附額はありません。住民税の所得割が${format_en(r.atamauchi_gaku)}で頭打ちになる所得のため、` +
      `寄附しても住民税は減らないか、一部しか減りません。${jiko}`
    );
  }
  return "控除される寄附額はありません。";
}

/**
 * ふるさと納税の結果・計算過程・根拠を組み立てる。
 * houshiki は "seishiki"（正式方式＝法令どおり）か "kani"（簡易方式＝民間の近似）。
 * 計算そのものは常に両方式を出しているが、画面には選ばれたほうだけを表示する。
 */
function render_furusato_result(r, houshiki, tables) {
  const engine = r.engine;
  const kani = houshiki === "kani";
  const s = kani ? r.kani : r.seishiki;
  const houshiki_mei = kani ? "簡易方式" : "正式方式";
  const blocks = [];

  // ★適用年分・住民税の年度は必ず表示する（設計原則6）
  blocks.push(
    h(
      "p",
      { class: "block__lead" },
      `${r.tekiyo_nenbun_hyoji}　／　住民税：${r.juminzei_nendo_hyoji}`,
    ),
  );

  if (kani) {
    blocks.push(
      warn_line(
        "簡易方式で計算しています。法令の方式ではありません。",
      ),
    );
  }

  if (s.uchiwake && !s.uchiwake.jiko_futan_ni_osamaru) {
    blocks.push(
      warn_line(
        `限度額まで寄附すると、自己負担は2,000円ではなく約${format_en_marume(s.uchiwake.jiko_futan_jissai)}になります（下の内訳を見てください）。`,
      ),
    );
  }

  if (r.miseinen_chui) {
    blocks.push(
      warn_line(
        "本人が未成年者のときは住民税が非課税なので、この限度額は使えません（生活扶助を受けている場合も同じです）。",
      ),
    );
  }

  if (s.nashi_riyu !== null) {
    blocks.push(message_box(furusato_nashi_bun(s.nashi_riyu, r)));
  } else {
    blocks.push(
      result_card(`ふるさと納税の限度額（${houshiki_mei}）`, format_en(s.gendo_gaku)),
    );
  }

  const steps = [
    { label: "給与所得", value: format_en(engine.kyuyo_shotoku) },
    { label: "合計所得金額（所得税）", value: format_en(engine.gokei_shotoku_kingaku) },
    { label: "合計所得金額（住民税）", value: format_en(engine.gokei_shotoku_kingaku_juminzei) },
    { label: "所得控除の合計（所得税）", value: format_en(engine.shotokuzei.shotoku_kojo_gokei) },
    { label: "所得控除の合計（住民税）", value: format_en(engine.juminzei.shotoku_kojo_gokei) },
    {
      label: "課税総所得金額（所得税）",
      value: format_en(engine.shotokuzei.kazei_sogo_shotoku_kingaku),
    },
    {
      label: "課税総所得金額（住民税）",
      value: format_en(engine.juminzei.kazei_sogo_shotoku_kingaku),
    },
    // 人的控除差調整額を差し引くのは正式方式だけ。簡易方式は所得税ベースの課税総所得金額をそのまま使う
    ...(kani
      ? [
          {
            label: "割合表を引く金額",
            value: format_en(s.hikizuru_gaku),
            note: "課税総所得金額（所得税）。人的控除差調整額を差し引かないのが簡易方式です",
          },
        ]
      : [
          {
            label: "人的控除差調整額",
            value: format_en(engine.juminzei.jinteki_kojo_sa_chosei_gaku),
            note: "地方税法37条の2第11項1号",
          },
          {
            label: "割合表を引く金額",
            value: format_en(s.hikizuru_gaku),
            note: "課税総所得金額（住民税） − 人的控除差調整額",
          },
        ]),
    {
      label: "適用する割合",
      value: s.wariai_percent === null ? "―" : `${s.wariai_percent}％`,
      note: s.wariai_konkyo ?? "該当する号がありません",
    },
    {
      label: "所得割の非課税限度額",
      value: format_en(engine.juminzei.hikazei.gendo_gaku),
      note: `配偶者と扶養親族 ${engine.juminzei.hikazei.ninzu}人（16歳未満を含む）。合計所得金額（住民税）がこの額以下なら所得割はかかりません`,
    },
    {
      label: "住民税の所得割額（調整控除後）",
      value: format_en_marume(engine.juminzei.shotokuwari.gokei),
      note: SHOTOKUWARI_NOTE[s.nashi_riyu] ?? null,
    },
  ];

  // 限度額を出さないときは、上限の逆算を並べない（0円の行が並んで紛らわしい）
  if (s.nashi_riyu === null || s.nashi_riyu === "shougaku") {
    steps.push(
      {
        label: "上限A（特例控除20％からの逆算）",
        value: format_en_marume(s.joge.A),
        note: s.kimete === "A" ? "これが決め手です" : null,
      },
      {
        label: "上限B（寄附金額の30％）",
        value: format_en_marume(s.joge.B),
        note: s.kimete === "B" ? "これが決め手です" : null,
      },
      {
        label: "上限C（所得税の寄附金控除40％）",
        value: format_en_marume(s.joge.C),
        note: s.kimete === "C" ? "これが決め手です" : null,
      },
    );
  }

  if (s.uchiwake) {
    steps.push(
      { label: "所得税の軽減額", value: format_en_marume(s.uchiwake.shotokuzei) },
      { label: "住民税の基本分", value: format_en_marume(s.uchiwake.juminzei_kihon) },
      { label: "住民税の特例分", value: format_en_marume(s.uchiwake.juminzei_tokurei) },
      {
        label: "3つの控除の合計",
        value: format_en_marume(s.uchiwake.gokei),
        note: s.uchiwake.jiko_futan_ni_osamaru
          ? "「限度額 − 自己負担額」と一致します"
          : `「限度額 − 自己負担額」と一致しません。実際の自己負担は約${format_en_marume(s.uchiwake.jiko_futan_jissai)}です`,
      },
      { label: "限度額 − 自己負担額", value: format_en(s.uchiwake.taisho) },
    );
  }

  blocks.push(breakdown(steps));

  blocks.push(
    note_block("計算方式について", [
      "正式方式は法令どおりの計算です（地方税法37条の2第11項）。住民税の課税総所得金額から人的控除差調整額を差し引いた金額で割合表を引きます。",
      "簡易方式は民間のシミュレーターでよく使われる近似で、法令の方式ではありません。所得税の課税総所得金額でそのまま割合表を引きます。",
      "2つの方式で限度額が食い違うのは、所得税と住民税で控除額が違う3つ（生命保険料控除・地震保険料控除・ふるさと納税以外の寄附金控除）を入力したときと、配偶者特別控除・特定親族特別控除・ひとり親控除（父）があるときです。",
      "食い違うときは、多くの場合、正式方式のほうが大きく出て、その限度額まで寄附すると自己負担が2,000円を超えます。所得がおよそ2,400万円を超える人では逆になることがあります。",
      "上の「計算方式」で切り替えられます。",
    ]),
  );

  blocks.push(
    note_block(
      "ワンストップ特例について",
      [
        "ワンストップ特例を使っても限度額は変わりません。ただし寄附先が6団体以上になったときや、医療費控除などで確定申告をしたときは特例が無効になります。",
      ],
    ),
  );

  blocks.push(
    note_block("このツールでは扱わないもの（要相談）", [
      "本人が未成年者・生活扶助を受けている場合の住民税の非課税（入力欄がありません）",
      "国外に住む30〜69歳の扶養親族（非課税の人数に入らないことがあります）",
      "先物取引に係る雑所得等（地方税法附則35条の4）",
      "税額控除（住宅ローン控除・配当控除・外国税額控除等）",
      "ワンストップ特例そのものの計算（申請手続の要否のみ上に記載）",
      "分離課税の所得の取得費・特別控除・損益通算・繰越控除・軽減税率",
      "分離課税の所得や退職所得があり、所得控除が総所得金額を超える場合",
      "指定都市かどうか（限度額は変わりません）",
    ]),
  );

  if (r.chui.length > 0) blocks.push(note_block("注意", r.chui));

  blocks.push(
    note_block("根拠", [
      ...tables.furusato["出典"].map((s2) => s2["名称"]),
      `数値の最終確認日：${format_hizuke(tables.furusato["最終確認日"])}`,
    ]),
  );

  return blocks;
}

// ------------------------------------------------------------------ 相続税画面

/** 人数欄の値を読む（相続税用。read_ninzu と同型。上限は SOZOKUNIN_MAX） */
function read_sozokunin(el) {
  const n = Math.floor(Number(el.value) || 0);
  return Math.min(Math.max(n, 0), SOZOKUNIN_MAX);
}

async function render_sozokuzei() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let tables;
  try {
    tables = await load_sozokuzei_tables();
  } catch {
    root.replaceChildren(
      page_title("相続税"),
      message_box(
        "税率表を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても使えます。",
      ),
    );
    return;
  }

  // ---- 常時表示欄
  const in_bi = date_input(today_iso());
  const in_zaisan = money_input({ placeholder: "0" });
  const in_hokenkin = money_input({ placeholder: "0" });
  const in_taishokukin = money_input({ placeholder: "0" });
  const in_saimu = money_input({ placeholder: "0" });
  const in_haigusha = radio_input(
    [
      { value: "ari", label: "いる" },
      { value: "nashi", label: "いない" },
    ],
    "ari",
  );
  const in_jisshi = number_input({ min: 0, max: SOZOKUNIN_MAX, value: 0 });
  const in_yoshi = number_input({ min: 0, max: SOZOKUNIN_MAX, value: 0 });
  const in_mago_yoshi = number_input({ min: 0, max: SOZOKUNIN_MAX, value: 0 });
  const in_shibo_ko = number_input({ min: 0, max: 1, value: 0 });
  const in_daishu_mago = number_input({ min: 0, max: SOZOKUNIN_MAX, value: 0 });
  const in_sonzoku = number_input({ min: 0, max: SOZOKUNIN_MAX, value: 0 });
  const in_kyodai = number_input({ min: 0, max: SOZOKUNIN_MAX, value: 0 });
  const in_sofubo = select_input(
    [
      { value: "fubo", label: "父母（養父母を含む）" },
      { value: "sofubo", label: "祖父母（父母がいない場合）" },
    ],
    "fubo",
  );
  const in_gai = money_input({ placeholder: "0" });
  const in_gai_dare = select_input(
    [
      { value: "", label: "選んでください" },
      { value: "kasan", label: "孫（養子を含む）・兄弟姉妹・親族以外など（2割加算あり）" },
      { value: "nashi", label: "相続を放棄した子、相続人でない父母（2割加算なし）" },
      { value: "haigusha", label: "相続を放棄した配偶者" },
    ],
    "",
  );
  const gai_dare_wrap = h("div", { hidden: true }, field("その人はだれですか", in_gai_dare));

  const sonzoku_wrap = h("div", { hidden: true }, 
    field("父母または祖父母の人数（人）", in_sonzoku, "父母が1人でもいれば、父母だけを数えます（民法889条）"),
    field("それはだれですか", in_sofubo, "祖父母は2割加算の対象です（相続税法18条1項）"),
  );
  const kyodai_wrap = h("div", { hidden: true }, field("兄弟姉妹の人数（人）", in_kyodai));

  // ---- 「詳しく入力」の各欄。贈与財産の欄はラベルに対象期間を出す（相続開始日から決まる）
  const in_zoyo_3nen = money_input({ placeholder: "0" });
  const in_zoyo_choka = money_input({ placeholder: "0" });
  const in_zoyozei = money_input({ placeholder: "0" });

  const zoyo_3nen_field = field(
    "贈与財産の価額（円）",
    in_zoyo_3nen,
    "年110万円以下の贈与も入れます。相続時精算課税の贈与は入れられません（このツールでは計算できません）",
  );
  const zoyo_3nen_label = zoyo_3nen_field.querySelector(".field__label");
  const zoyo_choka_field = field("それより前の贈与（円）", in_zoyo_choka, "―");
  const zoyo_choka_label = zoyo_choka_field.querySelector(".field__label");
  const zoyo_choka_note = zoyo_choka_field.querySelector(".field__note");
  const zoyo_choka_wrap = h("div", { hidden: true }, zoyo_choka_field);

  const details = h(
    "details",
    { class: "details" },
    h("summary", {}, "詳しく入力"),
    zoyo_3nen_field,
    zoyo_choka_wrap,
    field("上記の贈与に課された贈与税額（円）", in_zoyozei),
  );

  const result_area = h("div", { class: "result-area" });
  const guide = guide_box("財産の評価額を入力すると、相続税の概算が下に出ます。");

  const form = h(
    "section",
    { class: "form" },
    field("相続開始日", in_bi),
    field(
      "財産の評価額（保険金・退職金を除く）（円）",
      in_zaisan,
      "相続税評価額を入力してください。評価そのものはこのツールでは行いません",
    ),
    field("生命保険金の合計額（円）", in_hokenkin, "相続人が受け取った分だけ。それ以外の人の分は下の欄に入れます"),
    field("死亡退職金の合計額（円）", in_taishokukin, "相続人が受け取った分だけ。それ以外の人の分は下の欄に入れます"),
    field(
      "相続人以外の人・相続を放棄した人が受け取った保険金・退職金（円）",
      in_gai,
      "非課税枠が使えず、全額が課税されます（相続税法3条1項・12条1項）。その人への生前贈与は計算に入りません",
    ),
    gai_dare_wrap,
    field("債務・葬式費用の合計額（円）", in_saimu),
    field("配偶者", in_haigusha),
    field(
      "子の人数（実子）（人）",
      in_jisshi,
      "相続を放棄した人も、ここから下の人数と「配偶者」に含めて入れてください（相続税法15条2項）",
    ),
    // 15条3項1号の「実子とみなす」養子は、この欄ではなく実子の欄に入れてもらう。
    // 入力欄を増やすより案内のほうが軽く、結果は同じになる（2割加算の対象にもならない）。
    field(
      "養子の人数（人）",
      in_yoshi,
      "特別養子と、配偶者の連れ子の養子は「子の人数（実子）」に入れてください（相続税法15条3項1号で実子とみなします）",
    ),
    field(
      "うち直系卑属（孫・ひ孫）の養子の人数（人）",
      in_mago_yoshi,
      "上の「養子の人数」に含めて数えてください。亡くなった方の孫・ひ孫を養子にしていれば2割加算の対象です（相続税法18条2項）",
    ),
    field(
      "先に亡くなった子の人数（人）",
      in_shibo_ko,
      "代襲相続。先に亡くなった子が2人以上いる場合は扱いません",
    ),
    field("その子（孫）の人数（人）", in_daishu_mago),
    sonzoku_wrap,
    kyodai_wrap,
    details,
  );

  /** 相続開始日から、子系統・直系尊属の人数欄の表示・非表示を切り替える */
  function apply_ninzu_visibility() {
    const jisshi = read_sozokunin(in_jisshi);
    const yoshi = read_sozokunin(in_yoshi);
    const shibo_ko = read_sozokunin(in_shibo_ko);
    const daishu_mago = read_sozokunin(in_daishu_mago);
    const sonzoku = read_sozokunin(in_sonzoku);

    const ko_kei = jisshi + yoshi + (shibo_ko > 0 ? daishu_mago : 0);
    sonzoku_wrap.hidden = ko_kei > 0;
    kyodai_wrap.hidden = !(ko_kei === 0 && sonzoku === 0);
  }

  /**
   * 相続開始日から、贈与財産欄のラベル・表示・補足を組み替える。
   *
   * ★この関数は data/sozokuzei.json の形に直接触るので、必ず show_result() の中から呼ぶ。
   *   外で呼ぶと、改正で版の形が変わった端末では例外がリスナ内で握り潰され、
   *   結果領域が一度も差し替えられない＝**直前の計算結果が残ったまま入力だけが変わる**
   *   （セキュリティ診断の中-1。過去に同型が2回出ている）。
   */
  function apply_zoyo_labels() {
    const bi = /^\d{4}-\d{2}-\d{2}$/.test(in_bi.value) ? in_bi.value : today_iso();
    // 収録範囲の外は版を選べない。ラベルを組み替えず既定のままにする
    // （組み替えると minus_years が「0年2月1日」のような日付を作る。同 低-3）
    if (bi < tables.sozokuzei["収録開始日"]) return;
    const version =
      pick_version(tables.sozokuzei["版"], Number(bi.slice(0, 4))) ?? tables.sozokuzei["版"][0];
    const kikan = zoyo_kasan_kikan(bi, version["贈与加算"]);

    zoyo_3nen_label.textContent =
      `贈与財産の価額（${format_hizuke(kikan.san_nen_mae)}〜${format_hizuke(bi)}）（円）`;
    zoyo_choka_wrap.hidden = !kikan.choka_kikan_ari;
    zoyo_choka_label.textContent =
      `それより前の贈与（${format_hizuke(kikan.kikan_kaishi)}〜${format_hizuke(kikan.choka_owari)}）（円）`;
    zoyo_choka_note.textContent =
      "上の欄とは別に入れます（上の欄に含めません）。" +
      (kikan.choka_kojo_ari ? "合計額から100万円を控除して加算します" : "");
  }

  function recalc() {
    apply_ninzu_visibility(); // DOM の hidden を切り替えるだけ。data には触らない

    const num = (el) => Number(String(el.value).replace(/[^0-9]/g, "") || 0);
    const zaisan = num(in_zaisan);
    const hokenkin = num(in_hokenkin);
    const taishokukin_gaku = num(in_taishokukin);

    const input = {
      sozoku_kaishi_bi: in_bi.value,
      zaisan,
      hokenkin,
      taishokukin: taishokukin_gaku,
      saimu: num(in_saimu),
      zoyo_3nen: num(in_zoyo_3nen),
      zoyo_choka: num(in_zoyo_choka),
      zoyozei: num(in_zoyozei),
      gai_kingaku: num(in_gai),
      gai_kasan:
        { kasan: true, nashi: false, haigusha: "haigusha" }[in_gai_dare.value] ?? null,
      kosei: {
        haigusha: in_haigusha.value === "ari",
        jisshi: read_sozokunin(in_jisshi),
        yoshi: read_sozokunin(in_yoshi),
        mago_yoshi: read_sozokunin(in_mago_yoshi),
        shibo_ko: read_sozokunin(in_shibo_ko),
        daishu_mago: read_sozokunin(in_daishu_mago),
        chokkei_sonzoku: read_sozokunin(in_sonzoku),
        sonzoku_sofubo: in_sofubo.value === "sofubo",
        kyodai: read_sozokunin(in_kyodai),
      },
    };

    gai_dare_wrap.hidden = input.gai_kingaku <= 0;

    const minyuryoku =
      zaisan <= 0 && hokenkin <= 0 && taishokukin_gaku <= 0 && input.gai_kingaku <= 0;
    guide.hidden = !minyuryoku;
    if (minyuryoku) {
      apply_zoyo_labels();
      result_area.replaceChildren();
      return;
    }

    show_result(result_area, () => {
      apply_zoyo_labels();
      const r = calc_sozokuzei(input, tables);
      return r.ok ? render_sozokuzei_result(r, tables) : message_box(r.riyu);
    });
  }

  const all_inputs = [
    in_bi,
    in_zaisan,
    in_hokenkin,
    in_taishokukin,
    in_saimu,
    in_haigusha,
    in_jisshi,
    in_yoshi,
    in_mago_yoshi,
    in_shibo_ko,
    in_daishu_mago,
    in_sonzoku,
    in_sofubo,
    in_kyodai,
    in_gai,
    in_gai_dare,
    in_zoyo_3nen,
    in_zoyo_choka,
    in_zoyozei,
  ];
  for (const el of all_inputs) {
    el.addEventListener("input", recalc);
    el.addEventListener("change", recalc);
  }

  root.replaceChildren(
    page_title("相続税", "概算（評価額は入力値です）"),
    guide,
    form,
    result_area,
  );
  recalc();
}

/** 相続税の結果・計算過程・根拠を組み立てる */
function render_sozokuzei_result(r, tables) {
  const blocks = [];

  blocks.push(
    result_card("相続税の総額（概算）", format_en(r.sogaku), [
      { label: "課税価格の合計額", value: format_en(r.kazei_kakaku_gokei) },
      { label: "基礎控除額", value: format_en(r.kiso_kojo) },
      { label: "課税遺産総額", value: format_en(r.kazei_isan) },
      { label: "相続人の数（相続税法15条2項）", value: `${r.ninzu}人` },
    ]),
  );

  blocks.push(warn_line("入力した評価額に基づく概算です。このツールは財産を評価しません。"));

  if (r.haigusha_nomi) {
    blocks.push(warn_line("相続人は配偶者1人として計算しています。子や父母、兄弟姉妹がいるときは人数を入れてください。"));
  }
  if (r.daishu_nashi) {
    blocks.push(warn_line("先に亡くなった子に、代襲する孫はいないものとして計算しています。孫がいるときは人数を入れてください。"));
  }
  if (r.niju_mibun) {
    blocks.push(
      warn_line(
        "孫・ひ孫の養子と、代襲する孫の両方が入っています。同じ人が両方に当たるときは、このツールでは計算できません（人数を二重に数え、税額が少なく出ます）。",
      ),
    );
  }
  if (r.zoyozei_mushi) {
    blocks.push(warn_line("贈与財産の価額が0円のため、贈与税額は差し引いていません。"));
  }
  if (r.haigusha_ari) {
    blocks.push(warn_line("配偶者の税額軽減は、申告期限までに遺産の分割が済んでいることが前提です（相続税法19条の2第2項）。"));
  }

  if (r.yoshi_seigen_tekiyo) {
    // ★人数が2つ出る。基礎控除・総額は制限後（15条2項）、納付額は実際に取得する人（17条・18条）。
    //   同じ画面に違う人数が並ぶので、どちらが何に効くのかを必ず添える。
    blocks.push(
      warn_line(
        `基礎控除額と相続税の総額は、養子の数の制限（相続税法15条2項）を当てた${r.ninzu}人で計算しています。`,
      ),
    );
    blocks.push(
      warn_line(
        `納付額は、民法上の相続人${r.shutoku_ninzu}人で按分しています。制限で数に入らなかった養子も財産を取得し、孫・ひ孫の養子であれば2割加算の対象です（相続税法17条・18条）。`,
      ),
    );
  }
  // 相続人が1人しかいなければ「誰が受けたか」の前提を置く必要がない（説明する相手がいない）
  if (r.zoyo_kasan > 0 && r.shutoku_ninzu > 1) {
    blocks.push(
      warn_line(
        `贈与は『${r.pattern1.kasan_uke_label}1人が受けたもの』として計算しています（相続税法19条は人ごとの規定のため）。`,
      ),
    );
    if (r.pattern1.zoyozei_hikirenai > 0 || r.pattern2?.zoyozei_hikirenai > 0) {
      // 相続人が増えるとその1人の取り分が小さくなり、贈与税額を引ききれずに納付総額が増える。
      // 総額は1円も変わらないのに納付総額だけ動くので、理由を書かないと画面が説明できない。
      blocks.push(
        warn_line(
          "その1人の取り分に対して贈与税額が大きいため、引ききれない分があります。引ききれない贈与税額は還付されません（相続税法19条1項）。",
        ),
      );
    }
  }

  // ★配偶者がいないときは「配偶者が」と書かない。pattern1 は「全員が法定相続分どおりに
  //   取得した場合」であって、配偶者の有無で計算は変わらない（見出しだけが変わる）。
  blocks.push(
    result_card(
      r.haigusha_ari
        ? "配偶者が法定相続分を取得した場合の納付総額"
        : "法定相続分どおりに取得した場合の納付総額",
      format_en(r.pattern1.nofu_sogaku),
      r.pattern1.meisai.map((m) => ({ label: m.label, value: format_en(m.nofu) })),
    ),
  );
  if (r.pattern2) {
    blocks.push(
      result_card(
        "配偶者が取得しない場合の納付総額",
        format_en(r.pattern2.nofu_sogaku),
        r.pattern2.meisai.map((m) => ({ label: m.label, value: format_en(m.nofu) })),
      ),
    );
  }

  const steps = [
    { label: "相続人の数（相続税法15条2項）", value: `${r.ninzu}人` },
    { label: "基礎控除額", value: format_en(r.kiso_kojo) },
    {
      label: "課税価格の合計額",
      value: format_en(r.kazei_kakaku_gokei),
      note: "千円未満切捨て（国税通則法118条1項）",
    },
    { label: "課税遺産総額", value: format_en(r.kazei_isan) },
  ];
  for (const m of r.kazei_isan_meisai) {
    steps.push({
      label: `${m.label}の法定相続分に応ずる取得金額`,
      value: format_en(m.shutoku),
      note: `税額 ${format_en(Math.floor(m.zei))}`,
    });
  }
  steps.push({
    label: "相続税の総額",
    value: format_en(r.sogaku),
    note:
      "各相続人等の納付すべき税額は、取得した課税価格の割合で按分し、百円未満を切り捨てます（国税通則法119条1項）",
  });

  blocks.push(breakdown(steps));

  blocks.push(
    // 配偶者の税額軽減の注記は、配偶者がいるときだけ出す（いないのに配偶者の話を出さない）。
    // ?? [] は、古いデータがキャッシュに残った端末でこの画面ごと落とさないため。
    note_block("この計算について", [
      ...tables.sozokuzei["共通の注記"],
      ...(r.haigusha_ari ? (tables.sozokuzei["配偶者がいる場合の注記"] ?? []) : []),
    ]),
    note_block("このツールでは扱わないもの（要相談）", tables.sozokuzei["扱わないもの"]),
    note_block("根拠", [
      `適用：${r.tekiyo_hyoji}`,
      "相続税法12条・13条・15条・16条・17条・18条・19条・19条の2、民法900条・901条、国税通則法118条1項・119条1項",
      ...tables.sozokuzei["出典"].map((s) => s["名称"]),
      `数値の最終確認日：${format_hizuke(tables.sozokuzei["最終確認日"])}`,
    ]),
  );

  return blocks;
}

// ---------------------------------------------------------------- リンク集画面

async function render_link_shu() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let data;
  try {
    data = await load_link_shu();
  } catch {
    root.replaceChildren(
      page_title("リンク集"),
      message_box(
        "リンク集を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても一覧を見られます。",
      ),
    );
    return;
  }

  root.replaceChildren(
    page_title("リンク集", "税額表・社会保険料率等"),
    // ★適用年度を必ず出す（設計原則6）。危ないのはリンク切れではなく、古いページが正常に開くこと
    ...data["分類"].map((k) =>
      h("section", { class: "block" },
        h("h2", { class: "block__title" }, k["見出し"]),
        h("div", { class: "links" },
          k["リンク"].map((l) =>
            h("a", {
              class: "link",
              href: l["url"],
              target: "_blank",
              rel: "noopener noreferrer",
            },
              h("span", { class: "link__head" },
                h("span", { class: "link__name" }, l["名称"]),
                h("span", { class: "link__year" }, l["適用年度"]),
              ),
              h("span", { class: "link__from" }, l["提供元"]),
              l["補足"] && h("span", { class: "link__note" }, l["補足"]),
            ),
          ),
        ),
      ),
    ),
    note_block("この一覧について", data["注記"]),
    // ★リンク集の最終更新日を画面に出す（設計原則6）
    h("p", { class: "updated" }, `このリンク集の最終更新日：${format_hizuke(data["最終更新日"])}`),
  );
}

// ------------------------------------------------------ 報酬の源泉徴収画面

/**
 * 報酬・料金等の源泉徴収。
 *
 * ★この画面の主役は税額ではなく「源泉徴収が必要かどうか」なので、
 *   結果カードの見出しは常に「源泉徴収が必要です／不要です／この画面では判定できません」の
 *   3値のどれかにし、税額はその下に置く。
 *   止まった経路を「不要」と読み違えると、関与先の前で徴収漏れが起きる。
 */
async function render_hoshu_gensen() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  let tables;
  try {
    tables = await load_hoshu_gensen_tables();
  } catch {
    root.replaceChildren(
      page_title("報酬の源泉徴収"),
      message_box(
        "区分表を読み込めませんでした。通信できる場所で一度開くと、以後は電波がなくても使えます。",
      ),
    );
    return;
  }

  const data = tables.hoshu_gensen;
  const hantei_setting = data["判定"];

  const in_bi = date_input(today_iso());
  const in_saki = radio_input(
    hantei_setting["支払先"].map((s) => ({ value: s.key, label: s["呼称"] })),
    "kojin",
  );
  const in_sha = radio_input(
    hantei_setting["支払者"].map((s) => ({ value: s.key, label: s["呼称"] })),
    "kojin-igai",
  );
  const in_kubun = select_group_input();
  // ★チェック欄にしない。未チェックが「いいえ」と同じ意味になり、
  //   6号を選んだだけで（質問に答える前に）「源泉徴収は不要です」と出てしまう。
  //   既定を持たないラジオにして、答えるまで結論を出さない
  const in_bar = radio_input(
    [
      { value: "yes", label: "はい（経営者、または派遣する事業者が支払う）" },
      { value: "no", label: "いいえ（それ以外の者が支払う）" },
    ],
    null,
  );
  const in_kingaku = money_input({ placeholder: "0" });
  const in_kyuyo = money_input({ placeholder: "0" });

  // 選んだ区分に合わせて出し入れするので、要素の参照を持っておく
  //
  // ★例示は必ず画面に出す。data には最初から持たせていたのに描いていなかったため、
  //   「弁護士・税理士…など」の「など」に誰が入るのかが、聞かないと分からない状態になっていた。
  //   関与先の前で開く画面なので、その場で読めなければ意味がない
  const kubun_reiji = h("p", { class: "field__note" }, "");
  const kubun_note = h("div", {});
  const bar_field = h(
    "div",
    { hidden: true },
    field(hantei_setting["バー等の経営者"]["質問"], in_bar),
  );
  const kingaku_field_el = field("1回に支払うべき金額（円）", in_kingaku, "―");
  const kingaku_label = kingaku_field_el.querySelector(".field__label");
  const kingaku_note = kingaku_field_el.querySelector(".field__note");
  const kyuyo_field = h(
    "div",
    { hidden: true },
    field(
      "その月中に支払う給与等の額（円）",
      in_kyuyo,
      "同じ人に給与も支払っている場合。支払っていなければ0",
    ),
  );
  const kingaku_block = h("div", { hidden: true }, kingaku_field_el, kyuyo_field);
  const result_area = h("div", { class: "result-area" });
  const guide = guide_box("");

  // 号ごとにまとめた選択肢を作る（2号・4号は控除の有無で分かれるため、号だけでは引けない）
  function kubun_groups(version) {
    const groups = [];
    for (const k of version["区分"]) {
      // 条文名は選択欄の直下の補足に出しているので、見出しは号だけにする
      // （8つの見出しすべてで「第2号（所法204条1項2号）」と繰り返すと、行が長いだけで何も足さない）
      const midashi = k["号"] === null ? "そのほか" : `第${k["号"]}号`;
      let g = groups.find((x) => x.見出し === midashi);
      if (!g) {
        g = { 見出し: midashi, options: [] };
        groups.push(g);
      }
      g.options.push({ value: k.key, label: k["呼称"] });
    }
    return groups;
  }

  // 版が変わったら選択肢も入れ替える。版を足したときに旧版の選択肢が残らないようにする
  let filled_version = pick_hoshu_version(data["版"], in_bi.value) ?? data["版"][0];
  in_kubun.fill(kubun_groups(filled_version), "2-a");

  function recalc() {
    show_result(result_area, () => {
      const version = pick_hoshu_version(data["版"], in_bi.value);
      if (version && version !== filled_version) {
        filled_version = version;
        in_kubun.fill(kubun_groups(version), in_kubun.value);
      }
      const kubun = version ? pick_kubun(version, in_kubun.value) : null;

      // 選んだ区分に合わせて入力欄を組み替える
      const reiji = kubun?.["例示"] ?? "";
      // 「どれにも当たらない」で「含まれるもの」と書くと意味が逆に読める
      const reiji_midashi = kubun?.["種別"] === "課税" ? "含まれるもの" : "たとえば";
      kubun_reiji.textContent = reiji ? `${reiji_midashi}：${reiji}` : "";
      kubun_reiji.hidden = !reiji;
      kubun_note.replaceChildren(kubun?.["注記"] ? warn_line(kubun["注記"]) : "");
      bar_field.hidden = kubun?.["号"] !== 6;
      const kingaku_iru = kubun?.["計算する"] === true;
      kingaku_block.hidden = !kingaku_iru;
      kyuyo_field.hidden = !kingaku_iru || !needs_kyuyo_nyuryoku(kubun);
      if (kingaku_iru) {
        const tsuki_tani = kubun["控除"]?.["単位"] === "その月";
        kingaku_label.textContent = tsuki_tani
          ? "その月中に支払う報酬の合計（円）"
          : "1回に支払うべき金額（円）";
        kingaku_note.textContent = tsuki_tani
          ? "控除がその月単位で働くため、その月に支払う報酬をまとめて入れます"
          : "請求書1通の額。消費税等が区分されているときは、消費税等を含めない額にできます";
      }

      const input = {
        shiharai_bi: in_bi.value,
        shiharaisaki: in_saki.value,
        shiharaisha: in_sha.value,
        kubun_key: in_kubun.value,
        // 未回答は true でも false でもない値のまま渡す（判定側が「未回答」として扱う）
        bar_keieisha:
          in_bar.value === "yes" ? true : in_bar.value === "no" ? false : null,
        kingaku: parse_number(in_kingaku.value),
        kyuyo_gaku: parse_number(in_kyuyo.value),
      };

      const r = calc_hoshu_gensen(input, tables);
      if (!r.ok) {
        guide.hidden = true;
        return message_box(r.riyu);
      }

      // 金額の入力を待つ間も、判定だけは先に出す（この画面の主役は判定のため）。
      // ただし税額と計算過程は出さない。0円と表示すると「税額は0」と読める
      const machi = r.kubun?.["計算する"] === true && input.kingaku <= 0;
      guide.hidden = !machi;
      if (machi) guide.textContent = "金額を入力すると、税額が下に出ます。";
      return render_hoshu_gensen_result(r, input, data, machi);
    });
  }

  for (const el of [in_bi, in_saki, in_sha, in_kubun, in_bar, in_kingaku, in_kyuyo]) {
    el.addEventListener("input", recalc);
    el.addEventListener("change", recalc);
  }

  // ★例示は field の「中」に入れる。外に置くと、直後の warn_line が
  //   margin-top: -1rem で食い込んできて、例示の最後の行に重なる
  //   （.warn の負の余白は .field の下余白を詰めるためのもので、間に要素があると崩れる）
  const kubun_field = field(
    "支払の中身はどれですか",
    in_kubun,
    "所得税法204条1項に挙がっている1号から8号までが対象です",
  );
  kubun_field.append(kubun_reiji);

  const form = h("section", { class: "form" },
    field("支払う年月日", in_bi, "適用する税率と区分表は、この日で決まります"),
    field("支払先はどれですか", in_saki),
    field("支払者（関与先）はどれですか", in_sha),
    kubun_field,
    kubun_note,
    bar_field,
    kingaku_block,
  );

  root.replaceChildren(
    page_title("報酬の源泉徴収", "源泉徴収が必要かどうかと、その税額"),
    guide,
    form,
    result_area,
  );
  recalc();
}

/**
 * 報酬の源泉徴収の結果・計算過程・根拠を組み立てる。
 * `machi` は金額の入力待ち。判定は出すが、税額と計算過程は出さない。
 */
function render_hoshu_gensen_result(r, input, data, machi = false) {
  const blocks = [];

  // ★見出しは必ず3値のどれか。税額はその下に置く。
  //   「計算しない」を「不要」と読ませないための、この画面でいちばん大事な1行
  const midashi = {
    [HANTEI.必要]: "源泉徴収が必要です",
    [HANTEI.不要]: "源泉徴収は不要です",
    [HANTEI.判定不可]: "この画面では判定できません",
  }[r.hantei];

  const subs = [{ label: "支払年月日", value: format_hizuke(input.shiharai_bi) }];
  if (r.kubun && r.kubun["号"] !== null) {
    subs.push({ label: "該当する号", value: `第${r.kubun["号"]}号` });
    subs.push({ label: "支払の中身", value: r.kubun["呼称"] });
  }

  const zeigaku_wo_dasu = r.zeigaku !== null && !machi;
  blocks.push(
    result_card(midashi, zeigaku_wo_dasu ? format_en(r.zeigaku) : "―", subs),
  );

  if (!zeigaku_wo_dasu && r.hantei === HANTEI.必要 && !machi) {
    blocks.push(
      warn_line(
        r.keisan_shinai_riyu ??
          "金額を入力すると、税額が出ます。源泉徴収が不要という意味ではありません。",
      ),
    );
  }

  if (r.hantei_riyu) {
    blocks.push(note_block("判定の理由", [r.hantei_riyu]));
  }

  // 税額の計算過程
  if (r.keisan && zeigaku_wo_dasu) {
    const z = r.keisan.zeiritsu;
    const kr = r.keisan;
    // 合計の率は calc 側で組んだものを出すだけ（★ここで復興の率だけから組むと令和9年に10.11%と出る）
    const gokei_ritsu = (kubun) => format_ritsu(kr.gokei_ritsu_percent[kubun], 2);
    // 「＋防衛特別所得税1%＋復興特別所得税1.1%」。防衛の無い年は復興だけ
    const fuka_note =
      (kr.boei_ritsu_percent > 0 ? `＋防衛特別所得税${kr.boei_ritsu_percent}%` : "") +
      `＋復興特別所得税${kr.fukko_ritsu_percent}%`;
    const steps = [];

    if (r.keisan.kojo > 0 || r.kubun["控除"]) {
      steps.push({
        label: "源泉徴収の対象にする金額",
        value: format_en(r.keisan.kingaku),
        note: "消費税等は含めるのが原則。請求書で区分されているときは含めない金額にできます",
      });
      steps.push({
        label: r.kubun["控除"]["呼称"],
        value: format_en(r.keisan.kojo),
        note: needs_kyuyo_nyuryoku(r.kubun)
          ? `${format_en(r.kubun["控除"]["金額"])} − その月中の給与等 ${format_en(r.keisan.kyuyo_gaku)}（所令322条）`
          : "所得税法施行令322条",
      });
      steps.push({
        label: "差し引いた残額",
        value: format_en(r.keisan.zangaku),
        note: r.keisan.zangaku === 0 ? "残額がないため税額は0円です" : null,
      });
      steps.push({
        label: "税率",
        value: `${gokei_ritsu("基本")}%`,
        note: `所得税${z["基本パーセント"]}%（所法205条2号）${fuka_note}`,
      });
    } else {
      steps.push({
        label: "源泉徴収の対象にする金額",
        value: format_en(r.keisan.kingaku),
        note: "消費税等は含めるのが原則。請求書で区分されているときは含めない金額にできます",
      });
      steps.push({
        label: `${format_en(z["区切り金額"])}以下の部分`,
        value: `${format_en(Math.min(r.keisan.kingaku, z["区切り金額"]))} × ${gokei_ritsu("基本")}%`,
        note: `所得税${z["基本パーセント"]}%（所法205条1号）${fuka_note}`,
      });
      if (r.keisan.chouka_ari) {
        steps.push({
          label: `${format_en(z["区切り金額"])}を超える部分`,
          value: `${format_en(r.keisan.kingaku - z["区切り金額"])} × ${gokei_ritsu("超過")}%`,
          note: `所得税${z["超過パーセント"]}%（所法205条1号かっこ書き）${fuka_note}`,
        });
      }
    }

    steps.push({
      label: `源泉徴収する${kr.zeimoku_meisho}`,
      value: format_en(r.zeigaku),
      note:
        kr.boei_ritsu_percent > 0
          ? "所得税・防衛特別所得税・復興特別所得税の合計額で、1円未満を切り捨てます（防衛財源確保法5条の29第2項）"
          : "所得税と復興特別所得税の合計額で、1円未満を切り捨てます（復興財確法31条2項）",
    });
    blocks.push(breakdown(steps));
    if (kr.nen_matagi_chui) {
      blocks.push(note_block("年をまたぐ支払（要確認）", [kr.nen_matagi_chui]));
    }
  }

  // 対象にする金額の範囲。★税額より、ここを読ませたい
  if (r.chui.length > 0) {
    blocks.push(
      note_block(
        "源泉徴収の対象にする金額の範囲",
        r.chui.map((c) => c["文"]),
      ),
    );
  }

  // 区分の注記は入力欄のすぐ上に出しているので、ここでは繰り返さない

  blocks.push(note_block("根拠", [r.konkyo]));
  blocks.push(note_block("この画面について", data["注記"]));
  blocks.push(
    h(
      "p",
      { class: "updated" },
      `区分表の最終確認日：${format_hizuke(data["最終確認日"])}`,
    ),
  );

  return blocks;
}

// ------------------------------------------------------------ 更新の確認画面

/**
 * 改正を反映したことを知らせたとき、職員が自分の端末で照合するための画面（判断ログ D-25）。
 *
 * ★連絡手段の名前（チャットワーク・Teams 等）をこの画面に書かない。
 *   手段が変わるたびに src/ が変わり、版が上がって全端末の再配信が要るため。
 *   具体的な連絡先は手順書（docs/配布手順書.md）だけに置く。
 *
 * ★「アプリの版」と「数値表の日付」は別々の合格条件として見せる。
 *   数値表（data/*.json）は network-first なので、この画面を開いた時点で最新に入れ替わる。
 *   一方ロジック（src/ 配下）は版付き cache-first なので、次に起動し直すまで古いままでありうる（D-16）。
 *   日付だけを見せると「日付は最新なのに旧ロジックで計算している」状態を反映済みと誤読させる。
 */
async function render_koushin() {
  back_link.hidden = false;
  root.replaceChildren(message_box("読み込んでいます…"));

  // 1つ読めなくても画面は出す（電波の悪い場所で開くのが主な用途のため）
  const rows = await Promise.all(
    KOUSHIN_ICHIRAN.map(async (t) => {
      try {
        const json = await load_data(t.file);
        const hizuke = json[t.key];
        return {
          file: t.file,
          name: typeof json["名称"] === "string" ? json["名称"] : t.file,
          // 決め打ったキーが無い＝差し替えでキー名が変わった。別の日付で代用しない
          hizuke: typeof hizuke === "string" ? hizuke : null,
          yomenai: false,
        };
      } catch {
        return { file: t.file, name: t.file, hizuke: null, yomenai: true };
      }
    }),
  );

  const hizuke_cell = (r) => {
    if (r.yomenai) return "未取得";
    if (r.hizuke === null) return "日付が読めません";
    return format_hizuke(r.hizuke);
  };

  root.replaceChildren(
    page_title("更新の確認", "この端末に入っている内容"),
    h("section", { class: "block" },
      result_card("アプリの版", APP_VERSION),
      h("p", { class: "block__lead" },
        "計算のしかた（ロジック）の版です。数値表だけの改正では変わりません。",
      ),
    ),
    h("section", { class: "block" },
      h("h2", { class: "block__title" }, "数値表の日付"),
      h("table", { class: "schedule" },
        h("thead", {},
          h("tr", {},
            h("th", { class: "schedule__th" }, "数値表"),
            h("th", { class: "schedule__th schedule__th--num" }, "日付"),
          ),
        ),
        h("tbody", {},
          rows.map((r) =>
            h("tr", {},
              h("td", { class: "schedule__year" },
                h("span", {}, r.name),
                h("span", { class: "schedule__note" }, `data/${r.file}.json`),
              ),
              h("td", {
                class: r.hizuke === null ? "schedule__num schedule__num--muted" : "schedule__num",
              }, hizuke_cell(r)),
            ),
          ),
        ),
      ),
    ),
    note_block("見かた", [
      "事務所からのお知らせには、更新した数値表の名称と日付が書いてあります。同じ日付がここに出ていれば、この端末に反映されています。",
      "お知らせに「アプリの版」が書かれているときは、上の版と見比べてください。違っていたら、アプリをいったん閉じて開き直してください。",
      "「未取得」の行は、通信できる場所で一度この画面を開くと入ります。",
      "「日付が読めません」と出ているときは、数値表の差し替えでキー名が変わっている可能性があります。計算せずに事務所へ知らせてください。",
    ]),
  );
}

// ------------------------------------------------------------------ ルータ

const ROUTES = {
  "/": render_menu,
  "/taishokukin": render_taishokukin,
  "/genka-shokyaku": render_genka_shokyaku,
  "/inshizei": render_inshizei,
  "/toroku-menkyozei": render_toroku_menkyozei,
  "/entaizei": render_entaizei,
  "/gengo": render_gengo,
  "/furusato": render_furusato,
  "/sozokuzei": render_sozokuzei,
  "/hoshu-gensen": render_hoshu_gensen,
  "/link-shu": render_link_shu,
  "/hojinzei-hayami": render_hojinzei_hayami,
  "/koushin": render_koushin,
};

function route() {
  const path = location.hash.replace(/^#/, "") || "/";
  const render = ROUTES[path] ?? render_menu;
  window.scrollTo(0, 0);
  render();
}

window.addEventListener("hashchange", route);
route();

// service worker の登録（file:// では動かないため、失敗しても画面は使える）
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
