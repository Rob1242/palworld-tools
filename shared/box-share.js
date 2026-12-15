// 共有パルボックス(Firestore)・バックアップから受け取る個体の検査と、合言葉の形式。
// パルボックス(pages/palbox.js)と戦闘最適化(pages/combat_tower.js)が同じ物を使う。写しを作らない。

const SHARED_ROOM_CODE_KEY = "palworldSharedRoomCode"; // 他のページでも同じキーで合言葉を覚える(base_planner_v2 と共通)

// 合言葉はgenerateRoomCode()と同じ文字種6桁のみを許可する。Firestoreの.doc()は
// "/"区切りを含む文字列を複数階層のパスとして解釈してしまうため、入力をここで
// 厳密な形式にそろえておくことで、意図しないコレクション/ドキュメントへの
// アクセスパスが組み立てられる余地を無くす。
const ROOM_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;


// ソウル強化の段階 {hp,attack,defense,craftSpeed}(各0〜20の整数。1段階+3%・最大+60%)。
// 無い・オブジェクトでない・数値でない項目がある物は「未登録」(undefined)。範囲外の数値は0〜20に丸める。
const SOUL_MAX = 20;
function sanitizeSouls(s){
  if(!s || typeof s !== "object") return undefined;
  const out = {};
  for(const k of ["hp", "attack", "defense", "craftSpeed"]){
    if(typeof s[k] !== "number" || !Number.isFinite(s[k])) return undefined;
    out[k] = Math.min(SOUL_MAX, Math.max(0, Math.round(s[k])));
  }
  return out;
}

// 共有ボックスと個人バックアップの中身はFirestore上にあり、合言葉さえ知っていれば
// 誰でも書き換えられる。ゲーム本来はパッシブ4個・技3個までなので、それを大きく超える
// 配列や極端に長い文字列が入っていたら、受け取った時点で切り詰める。
// (5万個のパッシブを持つ個体を置かれると、それを開いた人の画面が10秒以上固まることを
//  2026-08の検証で確認したため。表示側ではなく取り込み口で止める)
const MAX_PASSIVES = 4;
const MAX_ACTIVE_SKILLS = 3;
const MAX_NICKNAME_LEN = 100;
function sanitizeUntrustedInstance(inst){
  if(!inst || typeof inst !== "object") return null;
  const arr = (v, n) => Array.isArray(v) ? v.slice(0, n).map(x => String(x).slice(0, 100)) : [];
  // 数値のはずのフィールドは必ず数値にする。個体値などは normalizeIvs() が
  // 「ivs.hp || 0」で通すだけなので、文字列が入っているとそのまま描画に流れてしまう
  // (2026-08の検証でIV4項目すべてでタグが生成されることを確認済み)。
  const num = (v, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : 0;
  };
  const ivs = inst.ivs && typeof inst.ivs === "object" ? inst.ivs : {};
  const out = {
    ...inst,
    uid: String(inst.uid || "").slice(0, 100),
    nickname: typeof inst.nickname === "string" ? inst.nickname.slice(0, MAX_NICKNAME_LEN) : "",
    passives: arr(inst.passives, MAX_PASSIVES),
    activeSkills: arr(inst.activeSkills, MAX_ACTIVE_SKILLS),
    ivs: {
      hp: num(ivs.hp, 0, 100), melee: num(ivs.melee, 0, 100),
      shot: num(ivs.shot, 0, 100), defense: num(ivs.defense, 0, 100),
      // 旧スキーマ(attack)も数値化して残す。normalizeIvs()が参照するため。
      ...(ivs.attack !== undefined ? { attack: num(ivs.attack, 0, 100) } : {}),
    },
    level: inst.level == null ? null : num(inst.level, 0, 9999),
    rank: inst.rank == null ? null : num(inst.rank, 0, 99),
    isAlpha: !!inst.isAlpha,
    sex: ["male","female","unknown"].includes(inst.sex) ? inst.sex : "unknown",
  };
  // undefined のまま持たせない(Firestore は undefined の項目を書き込めない)
  const souls = sanitizeSouls(inst.souls);
  if(souls) out.souls = souls; else delete out.souls;
  return out;
}
function sanitizeUntrustedInstances(list){
  return (Array.isArray(list) ? list : []).map(sanitizeUntrustedInstance).filter(Boolean);
}
