/* 休みポイント：スマホの画面（index.html）とパソコンの画面（kanri.html）で共通に使うもの。
   日付・祝日・ポイントの計算と、データベース（Firebase）の読み書き。
   ポイントの決まりを変えるときは、下の RULE を直す（社労士さんの確認で変わるかもしれない所）。 */
(function(){
"use strict";

/* ================== 決まり（ここを直せば数え方が変わる） ================== */
const RULE = {
  startYear: 2027,          /* 最初の年。今日がこの年より前なら、この年の画面を出す */
  subtractHolidays: true,   /* 祝日の数を、はじめのポイントから引く */
  blockOver: true,          /* のこりより多くは送れない */
  selfWork: false,          /* 日曜・祝日に仕事に出た分は、事務所だけが入れる（2026-12-23 k さん：日報とつながないので、本人が押す形はやめた。
                               事務員さんが日報を見て入れる）。true にすると、祝日だけは本人もスマホから送れる形に戻る（日曜は、いつも事務所だけ） */
  full: 1, half: 0.5        /* 1日と半日のポイント */
};
/* 2027年の祝日（内閣府の発表どおり。3/22 は春分の日の振替休日）。データベースに祝日が入っていない年は、ここを使う */
const HOLIDAYS_BUILTIN = { 2027: {
  "2027-01-01":"元日","2027-01-11":"成人の日","2027-02-11":"建国記念の日","2027-02-23":"天皇誕生日","2027-03-21":"春分の日",
  "2027-03-22":"振替休日","2027-04-29":"昭和の日","2027-05-03":"憲法記念日","2027-05-04":"みどりの日","2027-05-05":"こどもの日",
  "2027-07-19":"海の日","2027-08-11":"山の日","2027-09-20":"敬老の日","2027-09-23":"秋分の日","2027-10-11":"スポーツの日",
  "2027-11-03":"文化の日","2027-11-23":"勤労感謝の日" } };

/* ================== 小さい道具 ================== */
const WD = ["日","月","火","水","木","金","土"];
const pad = n => String(n).padStart(2, "0");
const ymd = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const dt = ds => new Date(ds + "T00:00:00");
const isSun = ds => dt(ds).getDay() === 0;
const dl = ds => { const d = dt(ds); return (d.getMonth() + 1) + "/" + d.getDate() + "（" + WD[d.getDay()] + "）"; };
/* 「1月10日（日）」の形（何日の何曜日かを、はっきり見せる所で使う） */
const dlong = ds => { const d = dt(ds); return (d.getMonth() + 1) + "月" + d.getDate() + "日（" + WD[d.getDay()] + "）"; };
const fmt = n => Number.isInteger(n) ? String(n) : (Math.round(n * 10) / 10).toFixed(1);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const hd = a => a === RULE.half ? "半日" : "1日";
const today = () => ymd(new Date());
const YEAR = Math.max(RULE.startYear, new Date().getFullYear());
/* 送った時間（サーバーの時間。数字）を「6/12 17:40」の形に */
const stamp = ms => { if(!ms) return "…"; const d = new Date(ms); return (d.getMonth() + 1) + "/" + d.getDate() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };

/* ================== データ（読みこんだもの） ================== */
const D = { people:{}, hol:{}, holFromDb:false, rec:{}, devlock:{}, ready:{} };

/* ================== 計算。のこり＝はじめ − 祝日 ＋ 日曜・祝日に出た − 使った ================== */
const isHol = ds => !!D.hol[ds] && !isSun(ds);                       /* ポイントから引く祝日（日曜と重なる日はのぞく） */
const holN = () => RULE.subtractHolidays ? Object.keys(D.hol).filter(isHol).length : 0;
const holIn = m => Object.keys(D.hol).filter(d => isHol(d) && dt(d).getMonth() === m).length;
const canPick = ds => ds.slice(0, 4) === String(YEAR) && !isSun(ds) && !D.hol[ds];   /* 休みを送れる日 */
/* カレンダーの赤い日（日曜・祝日）。この日に仕事に出ると、ポイントが増える */
const isRed = ds => isSun(ds) || !!D.hol[ds];
const redName = ds => isSun(ds) ? "日曜" : "祝日";
/* 事務所が入れた記録か（「送った人」が事務所）。本人のスマホからは取り消せない */
const OFFICE = "事務所";
const byOffice = r => !!r && r.by === OFFICE;
/* その記録が、今の決まりで数えてよいものか。
   「休み」は、日曜でも祝日でもない日だけ。
   「出た」は、事務所が入れたものだけ数える（日曜でも祝日でも）。
   本人が送ったものは、RULE.selfWork が true の時だけ、祝日の分を数える（今は false なので、数えない） */
const valid = r => r && r.d && (r.k === "work" ? (byOffice(r) ? isRed(r.d) : RULE.selfWork && isHol(r.d)) : (!D.hol[r.d] && !isSun(r.d)));
const live = r => valid(r) && !r.x;
const listOf = (recs) => Object.keys(recs || {}).map(id => Object.assign({id}, recs[id]));
const recsOf = pid => listOf(D.rec[pid]).map(r => Object.assign(r, {pid}));
const sumIn = (list, k, m) => list.filter(r => r.k === k && live(r) && (m == null || dt(r.d).getMonth() === m)).reduce((a, r) => a + (r.amt || 0), 0);
const startOf = pid => { const p = D.people[pid], v = p && p.start && p.start[YEAR]; return typeof v === "number" ? v : null; };
const usedOf = (pid, m) => sumIn(recsOf(pid), "rest", m);
const backOf = (pid, m) => sumIn(recsOf(pid), "work", m);
const remainOf = pid => { const s = startOf(pid); return s == null ? null : s - holN() + backOf(pid) - usedOf(pid); };
/* スマホの大きい数字の分け方。base＝ふつうののこり、plus＝日曜・祝日に出て増えた分、total＝合わせた数（＝remainOf）。
   休みを使うと base から先にへる。base が 0 になったら plus がへる。増えた分がない時・はじめが未入力の時は null */
const splitOf = pid => { const re = remainOf(pid), bk = backOf(pid); if(re == null || !(bk > 0)) return null;
  const base = Math.max(0, re - bk), plus = re - base; return plus > 0 ? {base, plus, total: re} : null; };
/* その人が日曜・祝日に出た日（取り消していないもの）。日付の新しい順 */
const workDays = pid => recsOf(pid).filter(r => r.k === "work" && live(r)).sort((a, b) => b.d.localeCompare(a.d));
const restOn = (pid, ds) => recsOf(pid).find(r => r.d === ds && r.k === "rest" && live(r));
const workOn = (pid, ds) => recsOf(pid).find(r => r.d === ds && r.k === "work" && live(r));
/* 使っている人を、並び順 → 名前の順に */
const peopleList = (all) => Object.keys(D.people).map(id => Object.assign({id}, D.people[id]))
  .filter(p => p && p.name && (all || p.active !== false))
  .sort((a, b) => ((a.sort || 0) - (b.sort || 0)) || String(a.name).localeCompare(String(b.name), "ja"));

/* ================== データベース ================== */
let db = null, auth = null;
function hasConfig(){ const c = window.KYUKA_CONFIG; return !!(c && c.firebase && c.firebase.apiKey && c.firebase.databaseURL); }
/* name を付けると、別のつなぎ口になる。事務所の画面は "kanri" でつなぐ
   （同じスマホ・パソコンでスマホの画面と事務所の画面を両方開いても、ログインがまざらないように） */
function init(name){
  if(!hasConfig() || typeof firebase === "undefined") return false;
  const cfg = window.KYUKA_CONFIG.firebase;
  const app = name ? firebase.initializeApp(cfg, name) : firebase.initializeApp(cfg);
  db = app.database(); auth = app.auth();
  return true;
}
const TS = () => firebase.database.ServerValue.TIMESTAMP;
/* 読みこみ。変わるたびに cb を呼ぶ。who が "all" なら全員分の記録（事務所用）、人のキーならその人の記録だけ、
   何もなければ記録は読まない（スマホは、名前が決まってから watchRec で自分の分だけ読む） */
function watch(cb, who){
  db.ref("people").on("value", s => { D.people = s.val() || {}; D.ready.people = true; cb(); });
  db.ref("holidays/" + YEAR).on("value", s => {
    const v = s.val(); D.holFromDb = !!v; D.hol = v || HOLIDAYS_BUILTIN[YEAR] || {}; D.ready.hol = true; cb(); });
  if(who === "all") db.ref("rec/" + YEAR).on("value", s => { D.rec = s.val() || {}; D.ready.rec = true; cb(); });
  else if(who) watchRec(cb, who);
}
let recRef = null;
/* onDenied：読むのを止められた時（事務所がスマホの登録をはずした時など）に呼ぶ */
function watchRec(cb, pid, onDenied){
  if(recRef) recRef.off();
  D.ready.rec = false;
  recRef = db.ref("rec/" + YEAR + "/" + pid);
  recRef.on("value", s => { D.rec = {}; D.rec[pid] = s.val() || {}; D.ready.rec = true; cb(); },
            () => { if(onDenied) onDenied(); });
}
function watchDevlock(cb){ db.ref("devlock").on("value", s => { D.devlock = s.val() || {}; D.ready.devlock = true; cb(); }); }
function watchConnected(cb){ db.ref(".info/connected").on("value", s => cb(!!s.val())); }

/* 記録の名札（キー）は「日付_種類_回数」。同じ名札は1回しか作れない決まり（守り）なので、
   2台から同時に送っても、同じ日の記録が2つにはならない */
function nextKey(recs, d, k){
  const pre = d + "_" + k + "_";
  const n = Object.keys(recs || {}).filter(id => id.indexOf(pre) === 0).length;
  return pre + (n + 1);
}
/* 送る前に、その人の記録を読み直してから確かめる（画面が古くても、まちがって送らないように） */
function freshRecs(pid){ return db.ref("rec/" + YEAR + "/" + pid).once("value").then(s => listOf(s.val()).map(r => Object.assign(r, {pid}))); }
const err = (code, msg) => Object.assign(new Error(msg), {code});

/* 休みを送る。dates＝休む日の並び、amt＝1か0.5 */
function sendRest(pid, dates, amt, by, dev){
  const p = D.people[pid];
  if(!p) return Promise.reject(err("noperson", "名前が見つかりません。"));
  return freshRecs(pid).then(list => {
    const isLive = (d, k) => list.some(r => r.d === d && r.k === k && live(r));
    const bad = dates.filter(d => !canPick(d));
    if(bad.length) throw err("baddate", dl(bad[0]) + " は送れない日です。");
    const dup = dates.filter(d => isLive(d, "rest"));
    if(dup.length) throw err("dup", dl(dup[0]) + " は、もう送ってあります。");
    const s = startOf(pid);
    if(s == null) throw err("nostart", YEAR + "年のポイントは、まだ入っていません。事務所に聞いてください。");
    const remain = s - holN() + sumIn(list, "work") - sumIn(list, "rest"), pts = dates.length * amt;
    if(RULE.blockOver && remain < pts) throw err("over", "ポイントが足りません。のこりは " + fmt(remain) + " ポイントです。");
    const cur = {}, up = {}; list.forEach(r => { cur[r.id] = r; });
    dates.forEach(d => { up[nextKey(cur, d, "rest")] = {d, amt, k:"rest", at:TS(), by, dev, name:p.name}; });
    return db.ref("rec/" + YEAR + "/" + pid).update(up).then(() => ({pts, remain: remain - pts}));
  });
}
/* 日曜・祝日に仕事に出た分を入れる（ポイントが増える）。
   office が true ＝ 事務所が入れる（日曜でも祝日でもよい）。false ＝ 本人がスマホから送る（祝日だけ） */
function sendWork(pid, d, amt, by, dev, office){
  const p = D.people[pid];
  if(!p) return Promise.reject(err("noperson", "名前が見つかりません。"));
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(d)) || ymd(dt(d)) !== d || d.slice(0, 4) !== String(YEAR)) return Promise.reject(err("baddate", YEAR + "年の日付を入れてください。"));
  if(amt !== RULE.full && amt !== RULE.half) return Promise.reject(err("badamt", "1日か半日をえらんでください。"));
  if(office ? !isRed(d) : !isHol(d)) return Promise.reject(err("baddate", office ? dlong(d) + " は、日曜でも祝日でもありません。" : "祝日ではありません。"));
  if(!office && !RULE.selfWork) return Promise.reject(err("office", "祝日に出た分は、事務所が入れます。"));
  if(d > today()) return Promise.reject(err("future", office ? "まだ来ていない日です。出たあとで入れます。" : "まだ来ていない祝日です。出たあとで送ります。"));
  return freshRecs(pid).then(list => {
    if(list.some(r => r.d === d && r.k === "work" && live(r))) throw err("dup", dl(d) + " は、もう" + (office ? "入っています。" : "送ってあります。"));
    const cur = {}, up = {}, rec = {d, amt, k:"work", at:TS(), by, name:p.name}; list.forEach(r => { cur[r.id] = r; });
    if(dev) rec.dev = dev;
    up[nextKey(cur, d, "work")] = rec;
    return db.ref("rec/" + YEAR + "/" + pid).update(up);
  });
}

/* 取り消す。記録は消さずに「いつ・だれが」を足す */
function cancelRec(pid, rid, by){ return db.ref("rec/" + YEAR + "/" + pid + "/" + rid + "/x").set({at:TS(), by}); }

/* ================== このスマホの番号と、1人の名前は1台のスマホだけ ================== */
function store(key, val){
  try{
    if(val === undefined) return localStorage.getItem(key);
    if(val === null) localStorage.removeItem(key); else localStorage.setItem(key, val);
  }catch(e){}
  return val;
}
function deviceId(){
  let v = store("kyuka.dev");
  if(!v){ v = "d" + Math.floor(Math.random() * 9e8 + 1e8); store("kyuka.dev", v); }
  return v || "d0";
}
function deviceOs(){ const u = navigator.userAgent || ""; return /iPhone|iPad|iPod/.test(u) ? "iPhone" : /Android/.test(u) ? "Android" : "PC"; }
/* その名前を、このスマホで使ってよいか。まだだれも登録していなければ、このスマホを登録する。
   スマホの見分けは、Firebase がこのスマホに付けた番号（uid）でする。守り（ルール）も同じ番号を見るので、
   登録したスマホだけが、その人の記録を読んだり送ったりできる。
   返すもの：{ok:true} か {ok:false, os:登録してあるスマホの種類} */
function myUid(){ return (auth && auth.currentUser && auth.currentUser.uid) || ""; }
/* その名前の登録のようす。{ok:true}＝このスマホの登録／{ok:false, free:true}＝だれも登録していない／{ok:false, os}＝ほかのスマホの登録 */
function checkName(pid){
  const uid = myUid();
  return db.ref("devlock/" + pid).once("value").then(s => { const v = s.val(); return v ? {ok: !!uid && v.uid === uid, os: v.os || ""} : {ok:false, free:true}; });
}
/* 名前をえらんで「はい」を押した時だけ呼ぶ。だれも登録していなければ、このスマホを登録する */
function claimName(pid){
  const ref = db.ref("devlock/" + pid), uid = myUid();
  return checkName(pid).then(r => !r.free ? r :
    ref.set({dev:deviceId(), uid, os:deviceOs(), at:TS()}).then(() => ({ok:true}), () => checkName(pid).then(x => x.free ? {ok:false, os:""} : x)));
}

/* ---------- 新しい版が出ていたら、自動で読みこみ直す ----------
   スマホやパソコンは、前に読んだ画面を10分ほど覚えている。直したものがすぐ出るように、「今の版」を毎回聞きに行く。
   APP_V は、この core.js を読みこんだ時の「?v=…」。version.json の v とちがえば、新しい住所（?v=新しい版）で読みこみ直す */
const APP_V = (() => { const s = (document.currentScript && document.currentScript.src) || ""; const m = /[?&]v=([^&#]+)/.exec(s); return m ? m[1] : ""; })();
function checkUpdate(canReload){
  if(!APP_V || typeof fetch !== "function") return;
  fetch("version.json?t=" + Date.now(), {cache:"no-store"}).then(r => r.ok ? r.json() : null).then(j => {
    const nv = j && j.v; if(!nv || nv === APP_V) return;
    let tried = ""; try{ tried = sessionStorage.getItem("kyuka.upd") || ""; }catch(e){}
    if(tried === nv) return;                              /* 同じ版で2回は読みこみ直さない（くり返しを防ぐ） */
    if(canReload && !canReload()) return;                 /* 入力のとちゅうなら、今はやめておく */
    try{ sessionStorage.setItem("kyuka.upd", nv); }catch(e){}
    location.replace(location.pathname + "?v=" + encodeURIComponent(nv));
  }).catch(() => {});
}

window.KY = { APP_V, checkUpdate, RULE, WD, YEAR, D, pad, ymd, dt, isSun, dl, dlong, fmt, esc, hd, today, stamp,
  isHol, isRed, redName, holN, holIn, canPick, valid, live, recsOf, startOf, usedOf, backOf, remainOf, splitOf, workDays, restOn, workOn, peopleList, sumIn,
  OFFICE, byOffice,
  hasConfig, init, watch, watchRec, watchDevlock, watchConnected, TS, sendRest, sendWork, cancelRec, nextKey,
  store, deviceId, deviceOs, myUid, checkName, claimName, HOLIDAYS_BUILTIN,
  get db(){ return db; }, get auth(){ return auth; } };
})();
