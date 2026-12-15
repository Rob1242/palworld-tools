const NAME_TO_ASSET = {};
Object.entries(BREEDING_PALS_DATA).forEach(([asset, info]) => {
  if(info.jp_name) NAME_TO_ASSET[info.jp_name] = asset;
});

function palChip(name, count, passives){
  const asset = NAME_TO_ASSET[name];
  const info = asset ? BREEDING_PALS_DATA[asset] : null;
  const icon = info && info.icon ? `<img src="${info.icon}" alt="">` : `<img alt="">`;
  const countTag = count ? `<span class="pc-count">×${count}</span>` : "";
  const link = asset
    ? `<a class="rm-link" href="palworld_palbox.html?target=${encodeURIComponent(asset)}${passives && passives.length ? '&passives=' + encodeURIComponent(passives.join(',')) : ''}" target="_blank" rel="noopener">配合ロードマップで検索 →</a>`
    : `<span class="rm-disabled">(このツール未登録)</span>`;
  const hasCombatData = info && info.dex_id && COMBAT_PAL_DATA.some(p => p.dex_id === info.dex_id);
  const dpsLink = hasCombatData
    ? `<a class="rm-link" href="palworld_combat.html?id=${encodeURIComponent(info.dex_id)}" target="_blank" rel="noopener">戦闘最適化で見る →</a>`
    : "";
  // 入手時期を必ず添える。ボスの推奨レベルより後にしか手に入らないパルを
  // 勧めている箇所が実際に3つあった(塔3のゴリガイア=野生Lv35、塔4のヒグルミ=
  // 野生に出ない、レイドLv30のアズルーナ=野生Lv50)。編成自体は正しいので
  // 差し替えず、いつ揃うのかが分かる状態にする。
  return `<span class="pal-chip">${icon}<span class="pc-name">${name}</span>${obtainBadge(info && info.tier)}${countTag}${link}${dpsLink}</span>`;
}

function passiveTags(list){
  if(!list || !list.length) return "";
  return `<div class="passive-tags">${list.map(p => `<span class="passive-tag">${p}</span>`).join("")}</div>`;
}

function weakBadges(list){
  return list.map(t => `<span class="type-badge type-${t}">${t}</span>`).join(" ");
}

function dropChips(drops){
  return (drops||[]).map(d => `
    <span class="field-drop">${d.icon ? `<img src="${d.icon}" alt="">` : ""}${d.jp_name}<span class="fd-rate">×${d.qty}${d.rate !== "100%" ? " " + d.rate : ""}</span></span>
  `).join("");
}

// 難易度ごとのレベル。1つ目(通常)は名前を省く
function rewardLevels(key){
  return BOSS_REWARD_DATA[key].map((r, i) => `${i ? " / " + r.label + " " : ""}Lv.${r.level}`).join("");
}

function rewardBox(key){
  return `<div class="subhead">討伐報酬</div>` + BOSS_REWARD_DATA[key].map(r => `
    <div class="archetype-box">
      <div class="archetype-title">${r.label}(Lv.${r.level})</div>
      <div class="field-drops">${dropChips(r.drops)}</div>
      ${r.once && r.once.length ? `<div class="archetype-note">初回だけ</div><div class="field-drops">${dropChips(r.once)}</div>` : ""}
      ${r.any && r.any.length ? `<div class="archetype-note">次のうちどれか1つ</div><div class="field-drops">${dropChips(r.any)}</div>` : ""}
      ${r.egg_boss_rate ? `<div class="archetype-note">このボスのタマゴももらえる(${r.egg_boss_rate}でボス個体)</div>` : ""}
    </div>`).join("");
}


// ---- 手持ちで編成を計算(palworld_combat.html)へのつながり ----
// 計算例は scripts/build_boss_team_examples.mjs が画面と同じ計算で作る(game_data/boss_team_examples.js)
function teamCalcBlock(id){
  const ex = (typeof BOSS_TEAM_EXAMPLES !== "undefined") ? BOSS_TEAM_EXAMPLES[id] : null;
  const diff = ex ? ex.diff : "normal";
  const button = `<a class="calc-link" href="palworld_combat.html#boss=${id}&diff=${diff}">自分の手持ちで編成を計算</a>`;
  if(!ex) return `<div class="subhead">手持ちで計算</div><p class="section-lead">${button}</p>`;
  const diffLabel = ex.diff === "hard" ? (id.startsWith("raid-") ? "極" : "ハード") : "通常";
  const forms = ex.forms.map((f, fi) => `
    ${ex.forms.length > 1 ? `<div class="archetype-note"><b>第${fi + 1}形態(${f.types_en.map(t => ELEMENT_JP[t] || t).join("・") || "属性なし"})</b></div>` : ""}
    ${f.results.map((r, i) => `
      <div class="archetype-note">${i + 1}. <img src="${r.icon}" alt="" style="width:20px;height:20px;vertical-align:middle;"> <b>${r.name}</b>
        + ${r.supports.map(s => s.name).join("・") || "支援なし"}
        → ${r.killed ? `理論値 約${r.seconds}秒` : `600秒で約${r.frac}%`}${r.base.length ? `<br>拠点パル: ${r.base.join("、")}` : ""}</div>`).join("")}`).join("");
  return `<div class="subhead">手持ちで計算</div><p class="section-lead">${button}</p>
    <div class="archetype-box"><div class="archetype-title">最大育成での計算例(ソロ・${diffLabel})</div>${forms}
      <div class="archetype-note">全部がうまく決まった時の理論値で、実戦ではこれより長くかかります。プレイヤーが火矢・毒矢・銃を当て続ける事が前提です(支援にアグニドラ・ブッサソリ・ボルゼクスがいる時)。全種Lv80・★4・個体値100・ソウル攻撃+60%で計算しています。${id.startsWith("raid-") ? "拠点パルは15体で、同じ種族を何体でも置けるとしています。" : ""}${ex.rough ? "ムーンロードは手・頭・本体のHPの合計で、目安が粗いです。" : ""}</div></div>`;
}
const ELEMENT_JP = { Fire:"炎", Water:"水", Electricity:"雷", Earth:"地", Leaf:"草", Ice:"氷", Dragon:"竜", Dark:"闇", Normal:"無" };

// ---- 塔ボス(全10体、ストーリー進行の勢力リーダー戦) ----
const TOWER_BOSSES = [
  { order:1, names:"ゾーイ＆エレパンダ", tower:"レイン密猟団の塔", coord:"111,-431",
    element:"雷", weak:["地"], resist:["水","雷"],
    mechanic:"特別なフェーズ変化は無いが、レベルの割に種族値が高めに設定されているとされる。",
    moves:[],
    teams:[{ title:"基本編成", members:[
        {name:"キツネビ", note:"パートナースキルの火傷(継続ダメージ)で確実に削る"},
        {name:"ポチムネ", note:"Lv15で地属性の弱点技を習得。キツネビと交代しながら運用"}
      ], tip:"大技の予兆が見えたらパルを一旦スフィアに戻して回避。" }],
    note:"正式版以降、塔の出現レベルが下がって難易度は低め。Lv15前後から挑戦しやすい。" },

  { order:2, names:"リリィ＆リリクイン", tower:"パル愛護団体の塔", coord:"36,-311",
    element:"草", weak:["炎"], resist:["草","地"],
    mechanic:"リリクインが定期的に自己回復するため、時間制限内に押し切るスピードが重要。",
    moves:[
      { name:"フォグ攻撃", desc:"赤い霧は接触ダメージ、紫の霧はポイズンフォグ(確定毒)。", dodge:"どちらの霧にも近づかず、範囲外から攻撃する。" }
    ],
    teams:[{ title:"基本編成", members:[
        {name:"カレッパ", count:2, note:"フレアアロー→スプリットファイアーのループで回転率良く攻撃"}
      ] }],
    note:"回復ギミックがあるので長引かせない立ち回りが大事。" },

  { order:3, names:"アクセル＆ボルゼクス", tower:"永炎の同志の塔", coord:"-588,-519",
    element:"竜/雷", weak:["氷","地"], resist:["水","雷","闇","竜"],
    mechanic:"二重弱点(氷・地)の複合属性。前のボスたちよりステータス・技威力が明確に上がる。",
    moves:[],
    teams:[{ title:"基本編成", members:[
        {name:"ゴリガイア", count:2, note:"ゴリランブルコンボ→ロックバースト→ストーンキャノンの順で運用"}
      ], tip:"プレイヤーは三連弓+毒矢で追加のダメージソースにできる。" }],
    note:"" },

  { order:4, names:"マーカス＆ホルス", tower:"自警団の塔", coord:"556,335",
    element:"炎", weak:["水"], resist:["炎","草","氷"],
    mechanic:"ボスが飛行するため、地上を狙う技だと当たらないことがある。空中の相手に安定して当てられる技を選ぶ。",
    moves:[
      { name:"鳳凰翔波", desc:"火のトルネードを飛ばした後、追撃のダッシュが来る危険な固有技。", dodge:"トルネードが見えたらすぐ距離を取る。パルで受けさせる場合はダッシュが来る前に一度スフィアへ戻す。" }
    ],
    teams:[{ title:"基本編成", members:[
        {name:"ヒグルミ", count:2, note:"釣りで入手できる水属性、強力な水技を習得"},
        {name:"モモンパ", count:2, note:"蘇生パッシブ持ちで保険枠として同行" }
      ] }],
    note:"立ち回りが良ければLv30程度からでも狙えるとされる。" },

  { order:5, names:"ヴィクター＆ゼノグリフ", tower:"遺伝子研究部隊の塔", coord:"-148,447",
    element:"闇", weak:["竜"], resist:["闇"],
    mechanic:"HPが50%を切ると距離を詰めるテレポートを多用するようになり、機動力が急上昇する。",
    moves:[
      { name:"ディザスターディバイン / ディザスターディバインⅡ", desc:"ダッシュの後に光弾のバラマキが飛んでくる。", dodge:"フィールドの柱を盾にして遮る。" }
    ],
    teams:[{ title:"基本編成", members:[
        {name:"アズルーナ", count:3, note:"釣りで入手できる竜属性。Lv50で強力な竜技を習得"},
        {name:"モモンパ", count:2, note:"蘇生パッシブ" }
      ], tip:"グライダー系のパル(エアムルグ等)を連れて行くと再配置がしやすい。" }],
    note:"" },

  { order:6, names:"サヤ＆セレムーン", tower:"月下衆の塔", coord:"-597,205",
    element:"闇/無", weak:["竜"], resist:[],
    mechanic:"耐性が一切無い代わりに攻撃が速く避けにくい。HP50%を切ると足場のくぼみに毒の沼が発生し、パルが誤って踏み込みやすくなる。ここまでの塔ボスの中でも屈指の難関とされる。単純なレベル上げより、パッシブ厳選・ソウル強化などパルの底上げが要求される場面。",
    moves:[
      { name:"ムーンビーム", desc:"プレイヤー/パルを狙うビーム。", dodge:"カメラが左にオフセットしているため、反時計回りにロールし続けると見失いにくい。" },
      { name:"ホーリーバースト", desc:"地面が青白く光った直後、複数の柱状の攻撃が突き上がる広範囲技。", dodge:"発光を確認したらすぐその場から離れる、またはパルを回収する。" }
    ],
    teams:[{ title:"基本編成", members:[
        {name:"アズルーナ", count:3, note:"手術台で「勇敢」「せっかち」等のパッシブを付与、Lv60推奨"},
        {name:"モモンパ", note:"蘇生パッシブ"},
        {name:"オドロクロ", note:"パートナースキルで無属性ダメージを軽減。ボスが無属性技を多用するため相性が良い"}
      ], tip:"プレイヤー装備は耐寒プラスチールアーマー系+テラシールド、武器はブーストガン/三連弓+毒矢/ボルテックスビーター/テラプリズマ。食事はツノガミのロコモコ(攻撃+20%)が候補。どうしても厳しければグレイシャル等の伝説級パルを別途捕獲するのも一つの手。" }],
    note:"耐性ゼロ・高難度。焦らずパルの育成を先に済ませるのが近道。" },

  { order:7, names:"ビョルン＆ヒョウガオー", tower:"天落の塔", coord:"-1294,-1668",
    element:"氷", weak:["炎"], resist:["氷","竜"],
    mechanic:"隠れる遮蔽物が無い正面勝負のフィールド。極寒エリアのため耐寒装備かそれに準ずるアクセサリが無いと不利。",
    moves:[],
    teams:[{ title:"基本編成", members:[
        {name:"メラドーン", count:2, note:"釣りで入手できる炎属性アタッカー"},
        {name:"ヒグルミ", note:"炎弱点特化の技構成"},
        {name:"マグピス", note:"炎属性パルをバフする"},
        {name:"モモンパ", note:"蘇生パッシブ"}
      ], tip:"装備は耐寒ヘクソライトアーマー系+アドバンスドシールド、武器はブーストガン/三連弓+毒矢/テラプリズマ、アクセサリにボルカイザーの守護札等。食事はグランモスカレーかツノガミのロコモコ。" }],
    note:"" },

  { order:8, names:"アウリ＆シャオロン", tower:"盟約の塔", coord:"-423,-1425",
    element:"竜/水", weak:["雷","氷"], resist:["炎","水","闇","竜"],
    mechanic:"HP50%前後でフィールドが水没するステージに変化し、その後さらに水位が下がるタイミングで固有技「天変之渦」(渦潮による大ダメージの広範囲攻撃)が来る。水没ステージでは足場の関係で、プレイヤーとパルが同じ攻撃をまとめて受けやすくなる点に注意。",
    moves:[
      { name:"天変之渦", desc:"水位が下がる直前に発動する渦潮の広範囲攻撃、非常に高威力。", dodge:"水位が下がり始めたらフィールド端まで下がり、パルを一旦回収する。" }
    ],
    teams:[{ title:"基本編成", members:[
        {name:"グレイシャル", count:2, note:"氷属性、ダブルブリザードスパイク等を習得させて運用"},
        {name:"モモンパ", count:2, note:"蘇生パッシブ"}
      ], tip:"ボスは水属性のため火傷は乗らないが、毒(三連弓+毒矢)は有効。グライダー(エアムルグ)で立ち位置の調整がしやすい。装備はヘクソライトアーマー系+アドバンスドシールド、食事はツノガミのロコモコ。" }],
    note:"" },

  { order:9, names:"禁断の研究所", tower:"(4ウェーブのガントレット形式)", coord:"-1997,1627",
    element:"パルごとに異なる", weak:["パルごとに異なる"], resist:[],
    mechanic:"単一のボスペアではなく、魔改造(強化)された過去の塔ボスパル2体が1ウェーブに登場し、それが4ウェーブ連続で続く形式。捕獲不可。",
    moves:[],
    teams:[{ title:"ウェーブ別弱点", members:[], tip:`
      <div class="info-grid">
        <div>ウェーブ1: 魔改造エレパンダ(雷)<b>→弱点:地</b> / 魔改造リリクイン(草)<b>→弱点:炎</b></div>
        <div>ウェーブ2: 魔改造ボルゼクス(竜/雷)<b>→弱点:氷+地(二重)</b> / 魔改造ホルス(炎)<b>→弱点:水</b></div>
        <div>ウェーブ3: 魔改造ゼノグリフ(闇)<b>→弱点:竜</b> / 魔改造セレムーン(闇/無、耐性なし)<b>→弱点:竜</b></div>
        <div>ウェーブ4: 魔改造ヒョウガオー(氷)<b>→弱点:炎</b> / 魔改造シャオロン(竜/水)<b>→弱点:雷+氷(二重)</b></div>
      </div>` }],
    strategy:"各ウェーブ、2体を分散して削るより片方に集中攻撃した方が速い。範囲攻撃(ホーリーバースト・フロストアウト等)は両方に当てられて効率が良い。",
    teamMembers:[
      {name:"グレイシャル", note:"伝説+氷帝+冷静沈着+脳筋、ホーリーバースト/フロストアウト/水柱噴出"},
      {name:"ネプティオス", note:"伝説+ヌシ+冷静沈着+脳筋、タラソニックレーザー/水柱噴出/フロストアウト"},
      {name:"アイギルガ", note:"シールド系パッシブでタンク役"},
      {name:"モモンパ", count:2, note:"蘇生パッシブ"}
    ],
    note:"倒したパルは世界樹エリアの特定の像(チョロゾウ像)で全回復できるとされ、挑戦の合間に回復できる。" },

  { order:10, names:"ゼナーラ＆ゼロヴァース", tower:"？？？(最終ボス)", coord:"-1993,1350",
    element:"属性なし", weak:["属性なし(全属性等倍、状態異常も無効)"], resist:[],
    mechanic:"2フェーズ制、10分の時間制限。弱点は属性ではなく「胸部」という部位で、ゼナーラが吸収された箇所を狙う必要があるが命中させるのが難しい(グランドラーを手持ちに入れると、弱点部位に続けて当てた時の威力が上がる)。フェーズ2はHP50%で移行。",
    moves:[
      { name:"追尾弾のバラマキ(P1)", desc:"ホーミング性能を持つ弾を連続で撃ってくる、最も回避しにくいとされる技。", dodge:"距離を詰めながらロールし続けるしかなく、完全回避は難しい。" },
      { name:"隕石(P1)", desc:"着弾地点にマーカーが出る範囲攻撃。", dodge:"マーカーの外へ移動する。" },
      { name:"中央チャージ攻撃(P1)", desc:"広範囲攻撃だが、攻撃で怯ませる(スタッガー)ことで中断可能。", dodge:"割り込みで攻撃を当てるとダメージを稼ぐチャンスになる。" },
      { name:"回転ビーム(P2)", desc:"ピンク色の回転するビーム。", dodge:"避けきれない場合は回転方向に合わせてロールし、先にパルを回収しておく。" },
      { name:"空中レーザー乱射(P2)", desc:"複数方向からのレーザー。", dodge:"タイミングよく前転または横移動で回避。" },
      { name:"車輪突進(P2)", desc:"本体の突進と、それに追従する車輪状の攻撃が同時に来る。", dodge:"本体と車輪、両方の軌道を見て避ける必要がある。" },
      { name:"重力波(P2)", desc:"中央から広がる波状攻撃。", dodge:"連続ヒット技で早めにスタッガーさせるか、プレイヤーの武器で妨害する。" },
      { name:"タイムアップ間際の大技(P2)", desc:"制限時間が近づくと放たれる、ほぼ即死級の大技。", dodge:"この技が来る前に決着をつける前提で立ち回る。" }
    ],
    teams:[{ title:"基本編成", members:[
        {name:"グレイシャル", count:2, note:"伝説+氷帝+冷静沈着+脳筋。ライドしてスキル3種を撃った後、下馬して通常攻撃のループへ。ダメージを受けすぎる前に控えのグレイシャルへ交代"},
        {name:"アイギルガ", note:"シールドでタンク役"},
        {name:"モモンパ", count:2, note:"蘇生パッシブ"}
      ], tip:"装備はエンシェントアーマー系一式、武器はメガブーストガン・ドローンランチャー・ビームランチャー(戦闘開始前に設置)。プラズマライフルを使うならゼノルーダやモノクローナを連れて行くとプレイヤーの与ダメージが伸びる。" }],
    note:"ストーリー最終ボス。属性なし・状態異常無効という特殊仕様で、戦闘中にスフィアで捕まえる事はできない。倒すと始まるミッションをクリアすると、ゼロヴァースのタマゴがもらえる(1.1で追加)。" }
];

function renderTowerBosses(){
  const list = document.getElementById("towerList");
  list.innerHTML = TOWER_BOSSES.map(b => {
    const moves = (b.moves||[]).map(m => `
      <div class="move-item"><b>${m.name}</b>: ${m.desc}<br><span class="dodge">回避: ${m.dodge}</span></div>
    `).join("");
    const teams = (b.teams||[]).map(t => `
      <div class="archetype-box">
        <div class="archetype-title">${t.title}</div>
        <div class="pal-chips">${(t.members||[]).map(m => palChip(m.name, m.count)).join("")}</div>
        ${(t.members||[]).some(m=>m.note) ? `<div class="archetype-note">${(t.members||[]).filter(m=>m.note).map(m=>`<b>${m.name}</b>: ${m.note}`).join("<br>")}</div>` : ""}
        ${t.tip ? `<div class="archetype-note">${t.tip}</div>` : ""}
      </div>
    `).join("");
    const extraTeam = b.teamMembers ? `
      <div class="archetype-box">
        <div class="archetype-title">推奨パル</div>
        <div class="pal-chips">${b.teamMembers.map(m => palChip(m.name, m.count)).join("")}</div>
        <div class="archetype-note">${b.teamMembers.filter(m=>m.note).map(m=>`<b>${m.name}</b>: ${m.note}`).join("<br>")}</div>
      </div>
    ` : "";
    return `
    <div class="boss-card" id="tower-${b.order}">
      <div class="boss-head" data-toggle="tower-${b.order}">
        <span class="boss-order">${b.order}</span>
        <div class="boss-name-wrap">
          <div class="boss-name">${b.names}</div>
          <div class="boss-sub">${b.tower}${b.coord ? " ・座標 " + b.coord : ""}</div>
        </div>
        <div class="boss-meta">
          <span class="boss-lv">${rewardLevels("tower-" + b.order)}</span>
          ${weakBadges(b.weak)}
        </div>
        <span class="boss-chevron">▶</span>
      </div>
      <div class="boss-body">
        <div class="weak-row">
          <div><span class="wr-label">敵の属性</span>${b.element}</div>
          ${b.resist && b.resist.length ? `<div><span class="wr-label">耐性</span>${weakBadges(b.resist)}</div>` : ""}
        </div>
        ${b.mechanic ? `<p class="section-lead">${b.mechanic}</p>` : ""}
        ${moves ? `<div class="subhead">固有技と回避法</div>${moves}` : ""}
        ${b.strategy ? `<p class="section-lead">${b.strategy}</p>` : ""}
        <div class="subhead">推奨パル編成</div>
        ${teams}${extraTeam}
        ${b.order <= 8 ? teamCalcBlock("tower-" + b.order) : ""}
        ${rewardBox("tower-" + b.order)}
        ${b.note ? `<p class="section-lead" style="margin-top:10px;">${b.note}</p>` : ""}
      </div>
    </div>`;
  }).join("");
}

// ---- レイドボス(召喚の祭壇、5系統) ----
const RAID_BOSSES = [
  { id:"bellanoir", name:"ベラノワール", element:"闇", weak:["竜"], phase:"フェーズ変化なし。レイドボスの中では最もHPが低く難易度も低いとされ、最初に挑む入門枠。",
    caution:"固有技「ナイトメアレイ」は横方向への追尾性があるため、正面に立ち続けず後方に下がるように回避する。",
    archetypes:[
      { title:"竜統一編成(定番)", members:[
          {name:"アズルーナ", note:"竜属性の主力候補"},
          {name:"ボルゼクス", note:"竜/雷複合、汎用性が高い"}
        ], passives:["伝説","脳筋","神龍"], note:"特別な厳選は不要とされる、入門向けの難易度。" }
    ] },

  { id:"bellanoir_libero", name:"ベラルージュ(通常/極)", element:"闇 → 氷(HP10%以下でフェーズ移行、HPが一部回復)", weak:["竜(第1フェーズ)","炎(第2フェーズ)"],
    phase:"フェーズ移行時に攻撃力が大幅上昇・防御力が低下する。前半は弱点の竜属性、後半は氷弱点への対応が必要。",
    caution:"固有技「ナイトメアブルーム」はベラノワールの技よりさらに高威力。発動を確認したら即座に後方へ退避する。",
    archetypes:[
      { title:"竜統一編成(王道)", members:[
          {name:"アズルーナ", note:""}, {name:"ボルゼクス", note:""}
        ], passives:["伝説","脳筋","神龍"], note:"前半の弱点を安定して突ける定番パターン。後半の氷弱点はプレイヤーがライドパルの属性を切り替えて補うか、1編成で通すなら竜属性のまま押し切る運用が多い。" },
      { title:"グレイシャドウ物量編成(力技)", members:[
          {name:"グレイシャドウ", count:15, note:""}
        ], passives:["伝説","魔女","脳筋"], note:"属性相性より生ステータスで押し切る戦法。「魔女」パッシブ(闇・氷ダメージ+30%)をベラノワール討伐個体などから継承させるのがコツとされる。複数のYouTube動画で実践例が確認できる、コミュニティで人気の力技。" }
    ] },

  { id:"blazamut_ryu", name:"ボルドラゴ(通常/極)", element:"竜/炎 → 雷(第2フェーズ、防御力が大幅上昇)", weak:["水(第1フェーズ)","地(第2フェーズ)"],
    phase:"状態異常耐性が高く設定されており(スタンが入りにくい)、長期戦になりやすい。",
    caution:"固有技「マグナクラッシュ」は回避が難しく、シールドでガードして受ける判断も有効とされる。",
    archetypes:[
      { title:"地属性統一編成", members:[
          {name:"ゴリガイア", note:""}
        ], passives:["伝説","脳筋","地帝"], note:"弱点は第1フェーズ(竜/炎)が水、第2フェーズ(雷)が地。地は第1フェーズにも等倍で通るので、防御力が上がる第2フェーズに合わせて地属性で統一すると戦いやすい。竜に強い氷は、炎に弱められて等倍になる。" }
    ] },

  { id:"xenolord", name:"ゼノドラン(通常/極)", element:"竜/闇", weak:["氷(フェーズ変化なし、一貫して氷のみ)"],
    phase:"HPが一定割合減ると雑魚パルを大量召喚し、隕石の広範囲攻撃も継続的に飛んでくるため拠点パルの被害が大きくなりやすい。他のレイドボスより難易度は高めと評価されている。",
    caution:"雑魚パルの召喚とセットで隕石が降るため、拠点パルが分散して各個撃破されないよう配置に注意。",
    archetypes:[
      { title:"氷統一物量編成(定番)", members:[
          {name:"ヒョウガオー", count:15, note:""}
        ], passives:["伝説","脳筋","氷帝"], note:"弱点が氷のみと明確なため、氷属性を大量投入する物量戦がコミュニティの定番。YouTubeでは「ヒョウガオー50体」のような極端な物量編成の実践例もある。代わりの氷パルではグレイシャルの名前も挙がる。" }
    ] },

  { id:"hartalis", name:"レジェンディア(通常/極)", element:"草/水 → 無(第2フェーズ)", weak:["雷","闇"],
    phase:"2フェーズ制。戦闘中に2回バリアが展開され、1回目が炎属性なら2回目は雷属性(またはその逆)というように、破壊できる属性が交互に切り替わる。",
    caution:"バリアは対応する属性の攻撃でしか壊せず、放置すると一切ダメージが通らなくなる。炎と雷、両方の攻撃手段を用意しておく必要がある。",
    archetypes:[
      { title:"雷統一編成(現状の主流)", members:[
          {name:"ボルゼクス", count:15, note:""}
        ], passives:["伝説","脳筋","雷帝"], note:"レジェンディアはまだ新しいボスで、コミュニティの「この1体」という決定版はまだ固まっていない。パッシブ構成も情報源によって「冷静沈着」「無限のスタミナ」を推す声もあり幅がある。拠点パルの実用体数は15体程度で運用する攻略記事が複数見られる。" }
    ] }
];

function renderRaidBosses(){
  const list = document.getElementById("raidList");
  list.innerHTML = RAID_BOSSES.map(b => `
    <div class="boss-card" id="raid-${b.id}">
      <div class="boss-head" data-toggle="raid-${b.id}">
        <span class="boss-order">${weakBadges(b.weak.map(w=>w.replace(/[（(].*/,"")).filter(w=>["炎","水","雷","地","草","氷","竜","闇","無"].includes(w)))}</span>
        <div class="boss-name-wrap">
          <div class="boss-name">${b.name}</div>
          <div class="boss-sub">敵属性: ${b.element}</div>
        </div>
        <div class="boss-meta"><span class="boss-lv">${rewardLevels("raid-" + b.id)}</span></div>
        <span class="boss-chevron">▶</span>
      </div>
      <div class="boss-body">
        ${b.phase ? `<p class="section-lead" style="margin-top:12px;">${b.phase}</p>` : ""}
        ${b.caution ? `<div class="caveat"><b>注意</b>: ${b.caution}</div>` : ""}
        <div class="subhead">拠点パル編成パターン</div>
        ${b.archetypes.map(a => `
          <div class="archetype-box">
            <div class="archetype-title">${a.title}</div>
            <div class="pal-chips">${a.members.map(m => palChip(m.name, m.count, a.passives)).join("")}</div>
            ${passiveTags(a.passives)}
            ${a.note ? `<div class="archetype-note">${a.note}</div>` : ""}
          </div>
        `).join("")}
        ${teamCalcBlock("raid-" + b.id)}
        ${rewardBox("raid-" + b.id)}
      </div>
    </div>
  `).join("");
  document.getElementById("moonlordLevel").textContent = rewardLevels("raid-moonlord");
  document.getElementById("moonlordRewards").innerHTML = rewardBox("raid-moonlord");
  document.getElementById("moonlordCalc").innerHTML = teamCalcBlock("raid-moonlord");
}

// ---- フィールドボス(アルファ個体、全92体) ----
function fieldCard(b){
  const drops = dropChips(b.drops);
  return `
    <div class="field-card">
      <div class="field-head">
        <img src="${b.icon}" alt="">
        <div>
          <div class="field-name">${b.jp_name}</div>
          ${b.title_jp ? `<div class="field-title">${b.title_jp}</div>` : ""}
        </div>
        <div class="field-meta">
          <div class="field-lv">Lv.${b.level}</div>
          <button class="field-coord" data-x="${b.x}" data-y="${b.y}">座標コピー</button>
        </div>
      </div>
      <div>${weakBadges(b.types)}</div>
      ${drops ? `<div class="field-drops">${drops}</div>` : ""}
    </div>`;
}

function renderFieldBosses(){
  const list = document.getElementById("fieldList");
  const q = (document.getElementById("fieldSearch").value || "").trim();
  const sort = document.getElementById("fieldSort").value;
  let items = FIELD_BOSS_DATA.filter(b => !q || b.jp_name.includes(q) || (b.title_jp||"").includes(q));
  if(sort === "level") items = items.slice().sort((a,c) => a.level - c.level);
  else if(sort === "level_desc") items = items.slice().sort((a,c) => c.level - a.level);
  else if(sort === "name") items = items.slice().sort((a,c) => a.jp_name.localeCompare(c.jp_name, "ja"));
  list.innerHTML = items.length ? items.map(fieldCard).join("") : `<div class="field-empty">該当するフィールドボスがありません。</div>`;
}

document.getElementById("fieldSearch").addEventListener("input", renderFieldBosses);
document.getElementById("fieldSort").addEventListener("change", renderFieldBosses);
document.getElementById("fieldList").addEventListener("click", e => {
  const btn = e.target.closest(".field-coord");
  if(!btn) return;
  const text = `x:${btn.dataset.x}, y:${btn.dataset.y}`;
  navigator.clipboard?.writeText(text).then(() => {
    const orig = btn.textContent;
    btn.textContent = "コピーしました";
    setTimeout(() => { btn.textContent = orig; }, 1200);
  });
});

renderTowerBosses();
renderRaidBosses();
renderFieldBosses();

document.addEventListener("click", e => {
  const head = e.target.closest("[data-toggle]");
  if(!head) return;
  const card = head.closest(".boss-card");
  card.classList.toggle("open");
});

document.querySelectorAll(".mode-tab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".mode-tab").forEach(t => t.classList.remove("active"));
    tab.classList.add("active");
    const mode = tab.dataset.mode;
    document.getElementById("towerView").style.display = mode === "tower" ? "block" : "none";
    document.getElementById("raidView").style.display = mode === "raid" ? "block" : "none";
    document.getElementById("fieldView").style.display = mode === "field" ? "block" : "none";
  });
});
