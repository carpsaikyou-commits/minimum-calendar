/* ============ データの引き継ぎ（ホーム画面に追加し直す・機種変更） ============
   記録はこの端末の中で暗号化してから預ける。鍵は引き継ぎコードからこの端末の中で作り、サーバーには送らない。
   コードは24時間有効。新しい端末（アイコン）で読みこみ終わると、預けた記録はサーバーから消す。
   古い端末の記録は、発行しても変わらない（消さない・書きかえない）。 */
(function(){
var XF_ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
var XF_LEN = 12;
var XF_MAX = 16000000;   /* 預けられる大きさ（暗号化後の文字数）。写真が多くてもふつうは収まる */
var XF_BEFORE_KEY = "mm-before-transfer";   /* 置きかえる前の記録の控え（写真なし） */
var xfBusy = false;
if(!$("xferAcc")) return;
function xfSupported(){ return !!(window.crypto && crypto.subtle && window.TextEncoder && window.TextDecoder && window.fetch && window.Blob);}
function xfStatus(m){ $("xfStatus").textContent = m || "";}
function xfError(m){ $("xfError").textContent = m || "";}
function xfNewCode(){
var out = "", buf = new Uint8Array(32);
while(out.length < XF_LEN){
crypto.getRandomValues(buf);
for(var i = 0; i < buf.length && out.length < XF_LEN; i++) if(buf[i] < 248) out += XF_ALPHA.charAt(buf[i] % 31);
}
return out;
}
function xfNorm(s){
s = String(s || "").replace(/[０-９Ａ-Ｚａ-ｚ]/g, function(ch){ return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);});
return s.toUpperCase().replace(/[^A-Z0-9]/g, "");
}
function xfFormat(c){ return c.slice(0, 4) + "-" + c.slice(4, 8) + "-" + c.slice(8);}
function xfDerive(code){
var enc = new TextEncoder();
return crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveBits"]).then(function(base){
return crypto.subtle.deriveBits({name: "PBKDF2", salt: enc.encode("minimum-money-transfer-v1"), iterations: 150000, hash: "SHA-256"}, base, 512);
}).then(function(bits){
var b = new Uint8Array(bits), id = "";
for(var i = 0; i < 32; i++) id += ("0" + b[i].toString(16)).slice(-2);
return crypto.subtle.importKey("raw", b.slice(32, 64), {name: "AES-GCM"}, false, ["encrypt", "decrypt"]).then(function(key){ return {id: id, key: key};});
});
}
function xfPipe(bytes, Stream){
return new Response(new Blob([bytes]).stream().pipeThrough(new Stream("gzip"))).arrayBuffer().then(function(b){ return new Uint8Array(b);});
}
function xfB64(bytes){
var s = "", CH = 0x8000;
for(var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
return btoa(s);
}
function xfUnB64(str){
var bin = atob(str), out = new Uint8Array(bin.length);
for(var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
return out;
}
/* 形式：「MMX1」＋IV（12バイト）＋AES-GCM（先頭1バイトが圧縮の有無） */
function xfSeal(key, text){
var raw = new TextEncoder().encode(text);
var z = typeof CompressionStream === "function"?
xfPipe(raw, CompressionStream).then(function(g){ return {flag: 1, b: g};}, function(){ return {flag: 0, b: raw};}):
Promise.resolve({flag: 0, b: raw});
return z.then(function(p){
var plain = new Uint8Array(p.b.length + 1);
plain[0] = p.flag; plain.set(p.b, 1);
var iv = crypto.getRandomValues(new Uint8Array(12));
return crypto.subtle.encrypt({name: "AES-GCM", iv: iv}, key, plain).then(function(ct){
ct = new Uint8Array(ct);
var out = new Uint8Array(16 + ct.length);
out.set([77, 77, 88, 49], 0); out.set(iv, 4); out.set(ct, 16);
return xfB64(out);
});
});
}
function xfOpen(key, str){
var b = xfUnB64(str);
if(b.length < 33 || b[0] !== 77 || b[1] !== 77 || b[2] !== 88 || b[3] !== 49) return Promise.reject(new Error("format"));
return crypto.subtle.decrypt({name: "AES-GCM", iv: b.slice(4, 16)}, key, b.slice(16)).then(function(pt){
pt = new Uint8Array(pt);
var body = pt.slice(1);
if(pt[0] === 1){
if(typeof DecompressionStream !== "function") throw {msg: "この端末のブラウザでは読みこめません。iOSを最新にしてからお試しください。"};
return new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer().then(function(x){ return new Uint8Array(x);});
}
return body;
}).then(function(bytes){ return new TextDecoder().decode(bytes);});
}
function xfCall(path, id, body){
var opts = {method: "POST", credentials: "same-origin", cache: "no-store", headers: {"x-transfer-id": id}};
if(body != null){ opts.body = body; opts.headers["content-type"] = "text/plain;charset=UTF-8";}
return fetch(path, opts);
}
function xfSummary(d){
var es = (d && Array.isArray(d.entries))? d.entries: [];
var photos = 0, last = "";
es.forEach(function(e){ if(e && e.photo) photos++; if(e && typeof e.date === "string" && e.date > last) last = e.date;});
var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(last);
return {n: es.length, photos: photos, last: m? Number(m[1]) + "年" + Number(m[2]) + "月" + Number(m[3]) + "日": ""};
}
function xfDesc(s){ return "明細 " + s.n + "件" + (s.photos? "（写真 " + s.photos + "枚）": "") + (s.last? "・いちばん新しい明細 " + s.last: "");}
function xfRead(k){ try { return localStorage.getItem(k);} catch(e){ return null;}}

/* --- 1. 今の端末で、引き継ぎコードを発行（この端末の記録は変えない） --- */
$("xfIssue").addEventListener("click", function(){
if(xfBusy) return;
xfError("");
if(!xfSupported()){ xfError("この端末のブラウザでは引き継ぎコードを使えません。アカウントにログインして引き継いでください。"); return;}
var data = buildPayload(false);
if(!hasUsefulData(data)){ xfError("この端末には、引き継ぐ記録がありません。"); return;}
var pack = {kind: "minimum-money-transfer", v: 1, createdAt: new Date().toISOString(), data: data, prefs: {textSize: xfRead("mm-text-size") || "", onboarded: xfRead("mm-onboarded") || ""}};
var code = xfNewCode();
xfBusy = true; $("xfIssue").disabled = true; $("xfOut").hidden = true;
xfStatus("コードを作っています…");
xfDerive(code).then(function(k){
return xfSeal(k.key, JSON.stringify(pack)).then(function(sealed){
if(sealed.length > XF_MAX) throw {msg: "写真が多く、記録が大きすぎるため、コードで引き継げません。アカウントにログインして引き継いでください。"};
return xfCall("/api/transfer/put", k.id, sealed);
});
}).then(function(res){
return res.json().catch(function(){ return {};}).then(function(b){
if(res.status === 429) throw {msg: "短い時間に何度も発行されました。1時間ほど待ってからお試しください。"};
if(res.status !== 200 || !b || !b.ok) throw {msg: (b && b.error) || "コードを発行できませんでした。"};
return b;
});
}).then(function(b){
var exp = new Date(b.expiresAt || Date.now() + 24 * 3600 * 1000);
$("xfCode").textContent = xfFormat(code);
$("xfOutNote").textContent = xfDesc(xfSummary(data)) + "。有効期限：" + (exp.getMonth() + 1) + "月" + exp.getDate() + "日 " + ("0" + exp.getHours()).slice(-2) + ":" + ("0" + exp.getMinutes()).slice(-2) + "まで";
$("xfOut").hidden = false;
xfStatus("");
}).catch(function(e){
xfStatus("");
xfError((e && e.msg) || "通信できませんでした。電波のよい場所で、もう一度お試しください。");
}).then(function(){ xfBusy = false; $("xfIssue").disabled = false;});
});
$("xfCopy").addEventListener("click", function(){
var t = $("xfCode").textContent;
function ok(){ toast("コードをコピーしました");}
function fallback(){
try {
var r = document.createRange(); r.selectNodeContents($("xfCode"));
var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
if(document.execCommand("copy")) ok(); else toast("コードを長押ししてコピーしてください");
} catch(e){ toast("コードを長押ししてコピーしてください");}
}
if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, fallback); else fallback();
});

/* --- 2. 新しい端末（アイコン）で、コードから読みこむ --- */
function xfDone(id){
return Promise.race([
xfCall("/api/transfer/delete", id).catch(function(){}),
new Promise(function(r){ setTimeout(r, 4000);})
]);
}
function xfApply(pack, id){
var incoming = pack.data;
var cur = buildPayload(false);
var curUseful = hasUsefulData(cur);
if(curUseful && sameContent(incoming)){
xfBusy = false; xfStatus(""); xfDone(id);
toast("この端末の記録は、すでに同じ内容です");
return;
}
if(curUseful && !window.confirm("この端末の記録を、引き継ぐ記録に置きかえます。\n\nこの端末：" + xfDesc(xfSummary(cur)) + "\n引き継ぐ記録：" + xfDesc(xfSummary(incoming)) + "\n\n置きかえる前の記録（写真なし）は、この端末に控えとして残します。よろしいですか？")){
xfBusy = false; xfStatus("やめました。コードは有効期限まで使えます。");
return;
}
saveEnabled = false; syncSuspend = true;
var str = JSON.stringify(incoming), photosDropped = false;
try { localStorage.setItem(LS_KEY, str);}
catch(e){
/* 写真が大きく保存しきれないときは、写真を除いて保存する（明細・設定は欠かさない） */
try {
var lite = JSON.parse(str);
(lite.entries || []).forEach(function(en){ if(en && en.photo){ en.photo = null; photosDropped = true;}});
str = JSON.stringify(lite);
localStorage.setItem(LS_KEY, str);
} catch(e2){
saveEnabled = true; syncSuspend = false; xfBusy = false; xfStatus("");
xfError("この端末の保存容量が足りず、引き継げませんでした。この端末の記録はそのままです。");
return;
}
}
try { localStorage.setItem(LS_BACKUP_KEY, str);} catch(e3){}
if(curUseful){
try { var prev = JSON.parse(JSON.stringify(cur)); (prev.entries || []).forEach(function(en){ if(en) en.photo = null;}); prev.replacedAt = new Date().toISOString(); localStorage.setItem(XF_BEFORE_KEY, JSON.stringify(prev));} catch(e4){}
}
/* 書きこめたかを確かめる */
var back = parseStored(xfRead(LS_KEY));
if(!back || !hasUsefulData(back) || (back.entries || []).length !== (incoming.entries || []).length){
try { localStorage.setItem(LS_KEY, JSON.stringify(cur)); localStorage.setItem(LS_BACKUP_KEY, JSON.stringify(cur));} catch(e7){}
saveEnabled = true; syncSuspend = false; xfBusy = false; xfStatus("");
xfError("保存を確かめられませんでした。もう一度お試しください。");
return;
}
var p = pack.prefs || {};
try {
if(p.textSize === "large" || p.textSize === "normal") localStorage.setItem("mm-text-size", p.textSize);
if(p.onboarded) localStorage.setItem("mm-onboarded", String(p.onboarded));
localStorage.setItem("mm-welcome-closed", "1");
} catch(e5){}
try { sessionStorage.setItem("mm-xfer-done", JSON.stringify({n: (incoming.entries || []).length, photosDropped: photosDropped}));} catch(e6){}
xfStatus("引き継ぎました。画面を読みこみ直しています…");
xfDone(id).then(function(){ location.reload();});
}
$("xfForm").addEventListener("submit", function(ev){
ev.preventDefault();
if(xfBusy) return;
xfError(""); xfStatus("");
if(!xfSupported()){ xfError("この端末のブラウザでは引き継ぎコードを使えません。アカウントにログインして引き継いでください。"); return;}
var code = xfNorm($("xfInput").value);
if(code.length !== XF_LEN || code.split("").some(function(ch){ return XF_ALPHA.indexOf(ch) < 0;})){
xfError("コードは英字と数字の12文字です（例：ABCD-EFGH-JKMN）。もう一度ご確認ください。");
return;
}
xfBusy = true;
xfStatus("記録を読みこんでいます…");
var kid = null;
xfDerive(code).then(function(k){
kid = k;
return xfCall("/api/transfer/get", k.id);
}).then(function(res){
if(res.status === 404) throw {msg: "コードが見つかりません。入力ちがいか、有効期限（24時間）が過ぎた可能性があります。古いアイコンで、もう一度発行してください。"};
if(res.status === 429) throw {msg: "試行回数が多すぎます。1時間ほど待ってからお試しください。"};
if(res.status !== 200) throw {msg: "読みこめませんでした。もう一度お試しください。"};
return res.text();
}).then(function(str){ return xfOpen(kid.key, str);
}).then(function(text){
var pack = JSON.parse(text);
if(!pack || pack.kind !== "minimum-money-transfer" || !pack.data || typeof pack.data !== "object" || Array.isArray(pack.data)) throw {msg: "読みこんだ記録の形式が正しくありません。"};
xfApply(pack, kid.id);
}).catch(function(e){
xfBusy = false; xfStatus("");
xfError((e && e.msg) || "読みこめませんでした。通信状態を確かめて、もう一度お試しください。");
});
});
/* はじめての案内カードから、引き継ぎの欄をひらく */
var wlx = $("wlXfer");
if(wlx) wlx.addEventListener("click", function(){
var el = $("xferAcc");
while(el){
if(el.classList && el.classList.contains("acc")){
var head = el.firstElementChild;
if(head && head.classList.contains("acc-head") && head.nextElementSibling && head.nextElementSibling.hidden) head.click();
}
el = el.parentElement;
}
setTimeout(function(){ $("xferAcc").scrollIntoView({block: "start", behavior: "smooth"}); setTimeout(function(){ try { $("xfInput").focus({preventScroll: true});} catch(e){}}, 400);}, 60);
});
/* 引き継いだあとの読みこみ直しで、ひとこと知らせる */
try {
var done = sessionStorage.getItem("mm-xfer-done");
if(done){
sessionStorage.removeItem("mm-xfer-done");
var o = JSON.parse(done) || {};
setTimeout(function(){ toast(o.photosDropped? "引き継ぎました（容量の都合で写真は除きました）": "記録を引き継ぎました（明細 " + (o.n || 0) + "件）");}, 500);
}
} catch(e){}
})();
