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
  full: 1, half: 0.5,       /* 1日と半日のポイント */
  dayH: 7                   /* 1日の仕事の時間（2027年1月から7時間）。日報を読んで「1日／半日」のめやすを出す時だけ使う（7時間以上＝1日、その半分以上＝半日） */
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
const D = { people:{}, hol:{}, holFromDb:false, minDays:{}, coDays:{}, rec:{}, devlock:{}, viewers:{}, ready:{} };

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
   本人が送ったものは、RULE.selfWork が true の時だけ、祝日の分を数える（今は false なので、数えない）。
   skip の印が付いた記録は、「日報の一覧で『入れない』にした」という印だけの記録。ポイントにも、記録の表にも、スマホにも出さない（下の skipWork を見る） */
const valid = r => r && r.d && !r.skip && (r.k === "work" ? (byOffice(r) ? isRed(r.d) : RULE.selfWork && isHol(r.d)) : (!D.hol[r.d] && !isSun(r.d)));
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
  db.ref("holidays/minDays/" + YEAR).on("value", s => { D.minDays = s.val() || {}; cb(); });
  db.ref("holidays/coDays/" + YEAR).on("value", s => { D.coDays = s.val() || {}; cb(); });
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
  /* 今ある番号のいちばん大きいもの＋1。数ではなく番号で見る（「入れない」の印 _skip は番号ではないので、数えない。印を消したあとも番号が重ならない） */
  const n = Object.keys(recs || {}).reduce((m, id) => { if(id.indexOf(pre) !== 0) return m; const v = Number(id.slice(pre.length)); return v > m ? v : m; }, 0);
  return pre + (n + 1);
}
/* 送る前に、その人の記録を読み直してから確かめる（画面が古くても、まちがって送らないように） */
function freshRecs(pid){ return db.ref("rec/" + YEAR + "/" + pid).once("value").then(s => listOf(s.val()).map(r => Object.assign(r, {pid}))); }
const err = (code, msg) => Object.assign(new Error(msg), {code});

/* 休みを送る。dates＝休む日の並び、amt＝1か0.5。
   yk＝送る前に、本人の画面に「有給で休む申し込みになります」と出した日（"2027-01-08,2027-01-12" の形）。本人に見せた記録としてのこす */
function sendRest(pid, dates, amt, by, dev, yk){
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
    dates.forEach(d => { const rec = up[nextKey(cur, d, "rest")] = {d, amt, k:"rest", at:TS(), by, dev, name:p.name}; if(yk) rec.yk = yk; });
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
/* ---- どこで開いているか（名前をえらぶ前に見る。2026-12-25）----
   LINE の中・iPhone の Safari・ホーム画面のアイコンは、同じスマホでも、覚える場所（uid）が別になる。
   LINE や Safari で名前をえらんで、あとからアイコンで開くと「ほかのスマホで使っています」と出て入れない（12/25 に2人）。
   だから、新しく名前をえらぶのは、アイコン（Android と PC は、ふつうのブラウザも）だけにする。もう登録してあるスマホは、どこで開いていても止めない。
   返すもの："ok"＝名前をえらんでよい／"line"＝LINE の中／"ios"＝iPhone・iPad で、アイコンから開いていない。
   うまく見分けられない iPhone のために、住所の最後に ?here=1 を付けて1回開くと、その場所では止めない（事務所が、こまった人にだけ送る） */
if(/[?&]here=1(&|$)/.test(location.search)) store("kyuka.here", "1");
function openedIn(){
  const u = navigator.userAgent || "";
  if(store("kyuka.here") === "1" || navigator.standalone === true) return "ok";
  try{ if(window.matchMedia && matchMedia("(display-mode: standalone)").matches) return "ok"; }catch(e){}
  if(/\bLine\//i.test(u)) return "line";
  if(/iPhone|iPad|iPod/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return "ios";   /* iPad は、自分を Mac と名のる */
  return "ok";
}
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

/* ================== 役員用の画面（yakuin.html。見るだけ）を見られる人（2026-12-25） ==================
   k さん「ほかのアプリの通知の設定みたいに、事務所側でオン・オフのスイッチでいい」→ 名前ごとのスイッチ。
   事務所が名前をオンにする → その人が自分のスマホで名前を押す → そのスマホで、全員の休みが見られる（読むだけ）。
   置き場：viewers/{id}＝{name, on, phone:{uid, os, at}}。phone は、はじめに名前を押したスマホ（1人1台。かえる時は、事務所がはずす）
           viewuid/{uid}＝id（守りが「このスマホは、だれか」を引くための物）
   オフにすると、その場で見られなくなる。もう一度オンにすると、同じスマホでそのまま見られる */
function watchViewers(cb, onErr){ db.ref("viewers").on("value", v => { D.viewers = v.val() || {}; D.ready.viewers = true; cb(); }, onErr || (() => {})); }
const myView = () => Object.keys(D.viewers).find(id => ((D.viewers[id] || {}).phone || {}).uid === myUid()) || null;
/* 名前を押した時。先に押したスマホがあれば、守りが止める */
function claimView(id){ return db.ref("viewers/" + id + "/phone").set({uid:myUid(), os:deviceOs(), at:TS()}); }
function linkView(id){ return db.ref("viewuid/" + myUid()).set(id); }
/* 全員の記録を読む（オンの人のスマホだけ）。止められたら onDenied。返すもの＝読むのをやめる時に呼ぶ */
function watchAll(cb, onDenied){
  const r = db.ref("rec/" + YEAR); let on = true;                                    /* やめたあとに届いた物は、使わない */
  r.on("value", v => { if(!on) return; D.rec = v.val() || {}; D.ready.rec = true; cb(); },
                () => { if(!on) return; on = false; D.rec = {}; D.ready.rec = false; if(onDenied) onDenied(); });
  return () => { on = false; r.off(); D.rec = {}; D.ready.rec = false; };
}
/* ここから事務所用 */
const viewerList = () => Object.keys(D.viewers).map(id => Object.assign({id}, D.viewers[id])).sort((a, b) => (a.sort || 0) - (b.sort || 0));
function setViewOn(id, on){ return db.ref("viewers/" + id + "/on").set(on); }
function addViewer(name){ return db.ref("viewers").push({name, on:false, sort:Date.now()}); }
function dropViewPhone(id){ return db.ref("viewers/" + id + "/phone").remove(); }
function delViewer(id){ return db.ref("viewers/" + id).remove(); }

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

/* ================== 月ごとの最低出勤日数 ==================
   会社の年間休日カレンダー（社労士さんと決めて、届ける物）で決まる、「この月は、最低これだけは出勤する」という日数。事務所が入れる。
   置き場：holidays/minDays/{年}/m01〜m12。祝日と同じ置き場の中なので、読むのはログインした人みんな、書くのは事務所だけ（今の守りのまま）。
   入っていない月は null（スマホには何も出さない） */
const mKey = m => "m" + pad(m);
const minOf = m => { const v = Number((D.minDays || {})[mKey(m)]); return v > 0 ? v : null; };      /* m は 1〜12 */
/* その月の、日曜でも祝日でもない日の数（＝出勤できる日の数。最低出勤日数は、これより多くできない） */
const workableIn = m => { let n = 0; const last = new Date(YEAR, m, 0).getDate(); for(let d = 1; d <= last; d++) if(!isRed(YEAR + "-" + pad(m) + "-" + pad(d))) n++; return n; };
function setMinDays(obj){ return db.ref("holidays/minDays/" + YEAR).set(obj && Object.keys(obj).length ? obj : null); }
/* ---- 会社の年間休日カレンダーの「休みの日」（日曜・祝日のほかの分。2027年は42日）----
   置き場：holidays/coDays/{年}/m01〜m12 ＝ "2,9,23" のように、その月の日にちをカンマでならべた文字。事務所が「祝日・出勤日数」で入れる。
   使い道は2つだけ：①有給の印を、カレンダーの「出勤日」に休んだ日にだけつける（sortRests）②事務所の「日ごとの表」で、その列に色をつける。
   スマホの画面には出さない（k さんの決まり：よつばカレンダーは見せない。スマホは計算に使うだけ）。
   入っていない月は、今までどおり（日付の古い順に会社の休み→有給） */
const coList = (m, tbl) => { const v = (tbl || D.coDays || {})[mKey(m)]; return typeof v === "string" && v ? v.split(",").map(Number).filter(n => n > 0) : []; };
const isCo = (ds, tbl) => { const d = dt(ds); return !isRed(ds) && coList(d.getMonth() + 1, tbl).indexOf(d.getDate()) >= 0; };
/* 最低出勤日数と、会社の休みの日を、いっしょに保存する（かたほうだけ変わって、数が合わなくなるのをふせぐ） */
function setCal(minObj, coObj){ const up = {}; up["minDays/" + YEAR] = minObj && Object.keys(minObj).length ? minObj : null; up["coDays/" + YEAR] = coObj && Object.keys(coObj).length ? coObj : null;
  return db.ref("holidays").update(up); }

/* ================== 休みの振り分け（会社の休み／有給） ==================
   決まり（2026-12-23 k さん「はい」）。送り方は今までのまま。アプリが、決まりどおりに自動で分ける。
   ・月ごとの「会社の休みの数」＝ その月の出勤できる日 − 最低出勤日数
   ・月ごとに見る。その月に使える会社の休み ＝ 前の月までののこり ＋ その月の会社の休みの数 ＋ その月に日曜・祝日に出た分（＋）
   ・その月に休んだ日を、日付の古い順に見ていく。会社の休みがのこっていれば「会社の休み」。なければ「有給」
     ただし、会社カレンダーの休みの日（coDays）に休んだ分は、先に「会社の休み」にする（有給は、出勤する日にしか使えないため。12/24）。
     日数は変わらない。有給の印がつく日が、カレンダーの出勤日のほうに寄るだけ
   ・使わなかった会社の休みは、次の月にまわる（日曜・祝日に出た分は、出た月から使える。同じ月なら、出た日より前の休みにも使える。前の月には戻らない）
   ・有給を使い切ったあとは、「会社が足した休み」（ex。付与した日数 − 有給の日数）を使う（2026-12-25）
     ・どれも足りない分は「そのほか」（ov）。先の月の会社の休みを先に使う形なので、事務所に知らせる
   ・有給の日数が入っていない人は、会社の休みをこえた分を全部「有給」と数える（のこりは出せない）
   日付の古い順に見るので、だれが・いつ計算しても、同じ答えになる。
   12か月ぶんの最低出勤日数がそろっていない年は、振り分けない（null を返す。画面は、振り分けなしの形のまま）
   日付の古い順なので、前の日の休みをあとから足したり、「出た」を取り消したり、最低出勤日数を変えたりすると、
   「有給」の印がつく日が入れかわることがある。その時は、やる前に画面で見せる（paidUp で、有給に変わる日を出す） */
/* 有給をもらう日（基準日）。よつばは、毎年1月1日。年のとちゅうでもらう人だけ、事務所が日付を入れる（people/{人}/ykd/{年}＝"2027-04-01"）。
   もらう日より前の休みは、有給に数えない */
const ykDayOf = pid => { const p = D.people[pid], v = p && p.ykd && p.ykd[YEAR]; return /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? v : YEAR + "-01-01"; };
const paidOf = pid => { const p = D.people[pid], v = p && p.yk && p.yk[YEAR]; return typeof v === "number" ? v : null; };
/* 付与した日数（2026-12-25 k さん）：スマホのポイントに入れてある日数。有給が15日以上の人は 15、15日より少ない人は有給と同じ日数（2026-12-25）。事務所が、人ごとに変えられる。
     はじめ ＝ 祝日 ＋ 会社の休み（1年） ＋ 付与した日数（例：16 ＋ 42 ＋ 15 ＝ 73）。データに入れてあるのは「はじめ」だけなので、ここで引いて出す。
   有給の日数（yk）は、勤続年数で決まる本当の日数。スマホには出さない。
     付与のほうが多い分は「会社が足した休み」（ex）。付与のほうが少ない分は、スマホに出ていない有給（有給ののこりとして、事務所の画面に出る） */
const GRANT = 15;
const baseOf = () => holN() + (minAll() ? quotaYear() : 42);
const grantOf = pid => { const s = startOf(pid); return s == null ? null : s - baseOf(); };
/* tbl＝ためしに見る時の最低出勤日数の表（{m01:20, …}）。なければ、今入っている数 */
const minIn = (m, tbl) => { if(!tbl) return minOf(m); const v = tbl[mKey(m)]; return typeof v === "number" && v > 0 ? v : null; };
const minAll = tbl => { for(let m = 1; m <= 12; m++) if(minIn(m, tbl) == null) return false; return true; };
const quotaOf = (m, tbl) => Math.max(0, workableIn(m) - minIn(m, tbl));          /* その月の、会社の休みの数（m は 1〜12） */
const quotaYear = tbl => { let n = 0; for(let m = 1; m <= 12; m++) n += quotaOf(m, tbl); return n; };
/* extra＝まだ送っていない休み（[{d, amt}]）。スマホで「えらんだ日を送ったら、どうなるか」を先に見せるために足す。
   opt.omit＝ないものとして見る記録の id（取り消す前に見る）。opt.min＝ためしに見る最低出勤日数の表、opt.co＝ためしに見る会社の休みの日の表（保存する前に見る） */
function sortRests(pid, extra, opt){
  const tbl = opt && opt.min, omit = opt && opt.omit, cot = opt && opt.co;
  if(!minAll(tbl)) return null;
  const evs = recsOf(pid).filter(r => live(r) && r.id !== omit).map(r => ({id:r.id, d:r.d, k:r.k, amt:r.amt, at:r.at || 0}))
    .concat((extra || []).map(x => ({id:null, d:x.d, k:"rest", amt:x.amt, at:Infinity})))
    .sort((a, b) => a.d.localeCompare(b.d) || a.at - b.at);
  const ykDay = ykDayOf(pid), paid = paidOf(pid), by = {}, list = [], byM = Array.from({length:12}, () => ({co:0, pd:0, ex:0, ov:0}));
  const gr = grantOf(pid), exAll = paid == null || gr == null ? 0 : Math.max(0, gr - paid);
  let bank = 0, pdLeft = paid, exLeft = exAll, co = 0, pd = 0, ex = 0, ov = 0;
  const wkM = Array(12).fill(0), restM = Array.from({length:12}, () => []);          /* 月ごとの、日曜・祝日に出た分と、休み */
  evs.forEach(e => { const m0 = dt(e.d).getMonth(); if(e.k === "work") wkM[m0] += e.amt; else restM[m0].push(e); });
  for(let m0 = 0; m0 < 12; m0++){
    bank += quotaOf(m0 + 1, tbl) + wkM[m0];                                          /* その月までの、会社の休み（出た分もふくむ）を足す */
    const rs = restM[m0]; if(!rs.length) continue;
    rs.filter(e => isCo(e.d, cot)).concat(rs.filter(e => !isCo(e.d, cot))).forEach(e => {   /* 会社カレンダーの休みの日の分が先。あとは日付の古い順 */
      const c = Math.min(bank, e.amt); bank -= c; let rem = e.amt - c;
      const p = e.d < ykDay ? 0 : pdLeft == null ? rem : Math.min(pdLeft, rem); if(pdLeft != null) pdLeft -= p; rem -= p;
      const x = Math.min(exLeft, rem); exLeft -= x; rem -= x;
      const it = {id:e.id, d:e.d, amt:e.amt, co:c, pd:p, ex:x, ov:rem}; list.push(it); if(e.id) by[e.id] = it;
      co += c; pd += p; ex += x; ov += rem; byM[m0].co += c; byM[m0].pd += p; byM[m0].ex += x; byM[m0].ov += rem;
    });
  }
  list.sort((a, b) => a.d.localeCompare(b.d));
  const coYear = quotaYear(tbl) + evs.filter(e => e.k === "work").reduce((a, e) => a + e.amt, 0);
  return {by, list, co, pd, ex, exAll, ov, paid, pdLeft, coYear, coLeft: coYear - co, byM};
}
/* before から after で、有給が増える休み（[{d, pd（増える日数）}]）。before が null（まだ振り分けていない）なら、after の有給が全部 */
function paidUp(before, after){
  if(!after) return [];
  const was = {}; if(before) before.list.forEach(i => { if(i.id) was[i.id] = i.pd; });
  return after.list.map(i => ({d:i.d, pd:i.pd - (i.id && was[i.id] || 0)})).filter(x => x.pd > 0);
}
/* 年5日の決まり：有給が10日以上ある人は、年に5日は有給で休む。あと何日か（対象でない人・もう5日とった人は 0） */
const five = so => !so || so.paid == null || so.paid < 10 ? 0 : Math.max(0, 5 - so.pd);

/* ================== 日報を読む（読むだけ。日報には何も書かない） ==================
   日報アプリ（yotsuba-nippo）のデータから、「日曜・祝日に日報が出ている人」を見つける。事務所の画面だけが使う。
   読む所：nippo（どの月があるか）／nippo/{YYYY-MM}/rows（その年の、今月までの月）／master/workers（名簿。名前が合わない人に気づくため）。
   使う項目：行の d（日付）・n（名前）・h（時間の区分ごとの時間）・off（休みの行）・late/early（遅刻・早退）。名簿の name・kubun・active。
   日報の側でこの形を変える時は、ここも直す（プロジェクトの「日報_連携アプリ向けの説明」「日報_守り（ルール）の約束」に書いてある） */
const NIPPO = String((window.KYUKA_CONFIG && window.KYUKA_CONFIG.nippo && window.KYUKA_CONFIG.nippo.db) || "").replace(/\/+$/, "");
const NP = { state:"idle", days:{}, jisha:null, latest:"", at:0, err:"" };   /* state：idle＝まだ／loading＝読んでいる／ok＝読めた／ng＝読めなかった */
const N_WORK = ["平日工場","平日現場","休日工場","休日現場"], N_OT = ["工場残業","現場残業"], N_MOVE = ["移動行き","移動帰り"];
const normName = s => { s = String(s == null ? "" : s); try{ s = s.normalize("NFKC"); }catch(e){} return s.replace(/\s+/g, ""); };   /* 名前のくらべ方：空白と、全角・半角のちがいは見ない */
const nget = p => fetch(NIPPO + "/" + p, {cache:"no-store"}).then(r => { if(!r.ok) throw new Error("nippo " + r.status); return r.json(); });
const arrOf = x => (Array.isArray(x) ? x : Object.keys(x || {}).map(k => x[k])).filter(Boolean);   /* 日報の行は配列。すき間（null）は捨てる */
let npSeq = 0;
function loadNippo(){
  if(!NIPPO || typeof fetch !== "function"){ NP.state = "ng"; NP.err = "nourl"; return Promise.resolve(NP); }
  const seq = ++npSeq, y = String(YEAR), nowM = today().slice(0, 7);
  NP.state = "loading";
  return nget("nippo.json?shallow=true").then(ms => {
    const all = Object.keys(ms || {}).filter(m => /^\d{4}-\d{2}$/.test(m)).sort();
    const want = all.filter(m => m.slice(0, 4) === y && m <= nowM);
    return Promise.all([
      Promise.all(want.map(m => nget("nippo/" + m + "/rows.json"))),
      nget("master/workers.json").catch(() => null)          /* 名簿が読めなくても、一覧は出す（名前が合わない人の知らせだけ出なくなる） */
    ]).then(res => ({latest: all.length ? all[all.length - 1] : "", months: res[0], workers: res[1]}));
  }).then(got => {
    if(seq !== npSeq) return NP;                              /* あとから読み直しが始まっていたら、古い方は使わない */
    const days = {}, num = v => Number(v) || 0;
    got.months.forEach(rows => arrOf(rows).forEach(r => {
      if(r.off || !r.n || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.d || ""))) return;      /* 休みの行・名前や日付のない行は見ない */
      const h = r.h || {}, sum = ks => ks.reduce((a, k) => a + num(h[k]), 0);
      const all = Object.keys(h).reduce((a, k) => a + num(h[k]), 0), w = sum(N_WORK), ot = sum(N_OT), mv = sum(N_MOVE);
      const key = normName(r.n) + "|" + r.d, o = days[key] || (days[key] = {name:String(r.n), d:r.d, work:0, ot:0, move:0, etc:0, n:0});
      o.work += Math.max(0, w - num(r.late) - num(r.early)); o.ot += ot; o.move += mv; o.etc += Math.max(0, all - w - ot - mv); o.n++;
    }));
    let jisha = null;
    if(got.workers){ jisha = {}; arrOf(got.workers).forEach(w => { if(w.name && w.kubun === "自社" && w.active !== false) jisha[normName(w.name)] = 1; }); }
    NP.days = days; NP.jisha = jisha; NP.latest = got.latest; NP.at = Date.now(); NP.err = ""; NP.state = "ok";
    return NP;
  }).catch(e => { if(seq === npSeq){ NP.state = "ng"; NP.err = String((e && e.message) || e); } return NP; });
}
/* 日報の一覧で「入れない」にした印（事務所だけ）。
   置き場は、その人の記録（rec）の中。名札は「日付_work_skip」。形は「出た」の記録に、取り消しずみ（x）と skip の印を付けたもの。
   こうしてあるのは、今の守り（ルール）のまま置けて、その人の記録と同じ鍵で守られるから。valid が false を返すので、どこにも数えない。
   amt は守り（ルール）の決まりで要るので 1 を入れてあるが、意味はない。「一覧に戻す」は、この記録を消す（事務所だけができる） */
const skipKey = d => d + "_work_skip";
const skipOn = (pid, ds) => { const r = (D.rec[pid] || {})[skipKey(ds)]; return r && r.skip ? r : null; };
function skipWork(pid, d){
  const p = D.people[pid];
  if(!p) return Promise.reject(err("noperson", "名前が見つかりません。"));
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(d)) || d.slice(0, 4) !== String(YEAR) || !isRed(d)) return Promise.reject(err("baddate", "日曜か祝日の日付ではありません。"));
  return db.ref("rec/" + YEAR + "/" + pid + "/" + skipKey(d)).set({d, amt:RULE.full, k:"work", at:TS(), by:OFFICE, name:p.name, skip:true, x:{at:TS(), by:OFFICE}});
}
function unskipWork(pid, d){ return db.ref("rec/" + YEAR + "/" + pid + "/" + skipKey(d)).remove(); }

/* 日報で、日曜・祝日に出ている人。
   todo＝まだ決めていない分（日付の古い順）／done＝もう入れてある分／skipped＝「入れない」にした分／
   lost＝日報の名簿では自社なのに、休みポイントの名簿にいない人（名前が合っていない・足しわすれ）。
   hint＝めやす（仕事の時間が dayH 以上＝1、その半分以上＝0.5、それより少ない＝0）。決めるのは事務所の人 */
function nippoCands(){
  const act = {}, any = {}, td = today(), y = String(YEAR), todo = [], done = [], skipped = [], lost = {};
  Object.keys(D.people).forEach(id => { const p = D.people[id]; if(!p || !p.name) return; any[normName(p.name)] = 1; if(p.active !== false) act[normName(p.name)] = {id, name:p.name}; });
  Object.keys(NP.days || {}).forEach(k => {
    const o = NP.days[k]; if(o.d.slice(0, 4) !== y || o.d > td || !isRed(o.d)) return;
    const nn = normName(o.name), p = act[nn];
    if(!p){ if(NP.jisha && NP.jisha[nn] && !any[nn] && !(lost[nn] && lost[nn].d <= o.d)) lost[nn] = {name:o.name, d:o.d}; return; }
    const w = workOn(p.id, o.d), r1 = v => Math.round(v * 10) / 10, work = r1(o.work);
    (w ? done : skipOn(p.id, o.d) ? skipped : todo).push({pid:p.id, pname:p.name, d:o.d, work, ot:r1(o.ot), move:r1(o.move), etc:r1(o.etc), rec:w || null,
      hint: work >= RULE.dayH ? RULE.full : work >= RULE.dayH / 2 ? RULE.half : 0});
  });
  const srt = (a, b) => a.d.localeCompare(b.d) || a.pname.localeCompare(b.pname, "ja");
  return {todo: todo.sort(srt), done: done.sort(srt), skipped: skipped.sort(srt), lost: Object.keys(lost).map(k => lost[k]).sort((a, b) => a.d.localeCompare(b.d))};
}

/* 2回続けて押した時に大きくなるのを止める（style.css の touch-action だけでは止まらない iPhone のため） */
document.addEventListener("dblclick", e => { if(!/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) e.preventDefault(); }, {passive:false});
/* 指2本で大きくするのも止める（スマホの画面だけ。事務所の画面＝body.pc は、そのまま） */
const isPc = () => !!(document.body && document.body.classList.contains("pc"));
["gesturestart","gesturechange"].forEach(n => document.addEventListener(n, e => { if(!isPc()) e.preventDefault(); }, {passive:false}));
document.addEventListener("touchmove", e => { if(e.touches && e.touches.length > 1 && e.cancelable && !isPc()) e.preventDefault(); }, {passive:false});

window.KY = { APP_V, checkUpdate, openedIn, watchViewers, myView, claimView, linkView, watchAll, viewerList, setViewOn, addViewer, dropViewPhone, delViewer, NP, loadNippo, nippoCands, skipWork, unskipWork, skipOn, minOf, workableIn, setMinDays, mKey, coList, isCo, setCal, paidOf, minAll, quotaOf, quotaYear, sortRests, paidUp, five, GRANT, baseOf, grantOf, ykDayOf, RULE, WD, YEAR, D, pad, ymd, dt, isSun, dl, dlong, fmt, esc, hd, today, stamp,
  isHol, isRed, redName, holN, holIn, canPick, valid, live, recsOf, startOf, usedOf, backOf, remainOf, splitOf, workDays, restOn, workOn, peopleList, sumIn,
  OFFICE, byOffice,
  hasConfig, init, watch, watchRec, watchDevlock, watchConnected, TS, sendRest, sendWork, cancelRec, nextKey,
  store, deviceId, deviceOs, myUid, checkName, claimName, HOLIDAYS_BUILTIN,
  get db(){ return db; }, get auth(){ return auth; } };
})();
