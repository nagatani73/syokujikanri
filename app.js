(() => {
"use strict";
const $ = (id) => document.getElementById(id);
const showOnly = (id) => ["loading", "auth", "app"].forEach((x) => { $(x).hidden = x !== id; });

if (!window.supabase) {
  $("loading").textContent = "読み込みに失敗しました。通信環境を確認して、開き直してください。";
  return;
}
const db = window.supabase.createClient(APP_CONFIG.SUPABASE_URL, APP_CONFIG.SUPABASE_KEY);

/* ---------- 新しい版が出ていたら自動で切り替える ---------- */
const VERSION = Number(new URL(document.currentScript.src).searchParams.get("v"));
$("version").textContent = `版 ${VERSION}`;
async function checkUpdate() {
  try {
    if ($("food-name").value) return; // 入力中は切り替えない
    const res = await fetch(`./index.html?t=${Date.now()}`, { cache: "no-store" });
    const m = res.ok && (await res.text()).match(/app\.js\?v=(\d+)/);
    const tried = new URLSearchParams(location.search).get("v");
    if (m && Number(m[1]) > VERSION && tried !== m[1] && !$("food-name").value && !$("password").value) location.replace(`./?v=${m[1]}`);
  } catch { /* 通信できないときは今の版のまま使う */ }
}
checkUpdate();

/* ---------- 共通 ---------- */
const NUTRI = ["kcal", "protein", "fat", "carbs"];
const UNITS = ["人前", "個", "袋", "本", "枚", "杯", "g"];
const MEALS = ["朝", "昼", "夜", "間食"];
const WD = "日月火水木金土";
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const r1 = (n) => Math.round(n * 10) / 10;
const kcalText = (n) => Math.round(n).toLocaleString("ja-JP");
const gText = (n) => r1(n).toLocaleString("ja-JP");
const toNum = (s) => {
  const t = String(s).normalize("NFKC").replace(/,/g, "").trim();
  return t === "" ? NaN : Number(t);
};
const normalize = (s) => s.normalize("NFKC").toLowerCase().replace(/[\s・]/g, "")
  .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const amountText = (a, u) => `${Number(a)}${u}`;
const baseOf = (u) => (u === "g" ? 100 : 1);
const scale = (v, amount, unit) =>
  Object.fromEntries(NUTRI.map((k) => [k, r1(Number(v[k]) * amount / baseOf(unit))]));
const sum = (rows) => rows.reduce((t, r) => { NUTRI.forEach((k) => { t[k] += Number(r[k]); }); return t; },
  { kcal: 0, protein: 0, fat: 0, carbs: 0 });

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const today = () => ymd(new Date());
const shortDate = (s) => { const d = parse(s); return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`; };
const dayLabel = (s) => (s === today() ? "今日 " : "") + shortDate(s);

let toastTimer;
function toast(msg, undo) {
  const t = $("toast"), b = t.querySelector("button");
  t.querySelector("span").textContent = msg;
  b.hidden = !undo;
  b.onclick = () => { t.hidden = true; undo(); };
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 6000 : 4000);
}
function dbError(error) {
  console.error(error);
  if (["PGRST204", "PGRST205", "42P01", "42703"].includes(error.code)) toast("保存先の準備が必要です。最新の schema.sql を Supabase で実行してください。");
  else if (/fetch|network|load failed/i.test(error.message || "")) toast("通信できませんでした。電波を確認して、もう一度お試しください。");
  else toast("うまくいきませんでした。もう一度お試しください。");
}
// 二度押しで二重に記録されないようにする
async function busy(btn, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try { await fn(); } finally { btn.disabled = false; }
}

/* ---------- 状態 ---------- */
const mealByTime = () => { const h = new Date().getHours(); return h >= 4 && h < 10 ? "朝" : h >= 10 && h < 15 ? "昼" : h >= 15 && h < 17 ? "間食" : "夜"; };
const state = { user: null, tab: "record", date: today(), meal: mealByTime(), hiddenAt: 0, knownToday: today(), logs: [], menus: [], mode: "week", sumDate: today() };
const form = { unit: "人前", hints: [], filled: false, edited: false, };

/* ---------- ログイン ---------- */
function authMessage(error) {
  const c = error.code || "", m = error.message || "";
  if (c === "invalid_credentials" || /invalid login/i.test(m)) return "メールアドレスかパスワードが違います。";
  if (c === "user_already_exists" || /already registered/i.test(m)) return "このメールアドレスは登録済みです。「ログイン」を押してください。";
  if (c === "email_not_confirmed") return "メールの確認がまだです。Supabase の「Confirm email」をオフにしてください。";
  if (c === "weak_password") return "パスワードが簡単すぎます。もっと長くしてください。";
  if (c === "email_address_invalid" || c === "validation_failed") return "メールアドレスの形を確認してください。";
  if (/rate_limit/.test(c)) return "回数が多すぎます。少し待ってからお試しください。";
  if (/fetch|network|load failed/i.test(m)) return "通信できませんでした。電波を確認して、もう一度お試しください。";
  return "うまくいきませんでした。もう一度お試しください。";
}
$("auth-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const btn = e.submitter || e.target.querySelector("[value=login]");
  busy(btn, async () => {
    $("auth-msg").textContent = "";
    const cred = { email: $("email").value.trim(), password: $("password").value };
    const { data, error } = btn.value === "signup" ? await db.auth.signUp(cred) : await db.auth.signInWithPassword(cred);
    if (error) $("auth-msg").textContent = authMessage(error);
    else if (!data.session) $("auth-msg").textContent = "Supabase の「Confirm email」がオンになっているようです。オフにしてから、もう一度登録してください。";
    else $("password").value = "";
  });
});
$("logout").onclick = async () => {
  if (!confirm("ログアウトしますか？")) return;
  await db.auth.signOut({ scope: "local" });
};
db.auth.onAuthStateChange((_ev, session) => {
  const user = session ? session.user : null;
  if (user && state.user && user.id === state.user.id) return;
  state.user = user;
  state.logs = []; state.menus = [];
  if (!user) { showOnly("auth"); return; }
  setTimeout(start, 0);
});
function start() {
  state.date = state.sumDate = state.knownToday = today();
  setMeal(mealByTime());
  resetForm(); renderMenus();
  showOnly("app");
  openTab("record");
  loadMenus();
}

/* ---------- タブ ---------- */
function openTab(tab) {
  state.tab = tab;
  ["record", "summary", "menu"].forEach((t) => { $("tab-" + t).hidden = t !== tab; });
  document.querySelectorAll(".tabs button").forEach((b) =>
    b.dataset.tab === tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  window.scrollTo(0, 0);
  if (tab === "record") loadDay();
  if (tab === "summary") loadSummary();
  if (tab === "menu") renderMenus();
}
document.querySelectorAll(".tabs button").forEach((b) => { b.onclick = () => openTab(b.dataset.tab); });
$("quick-all").onclick = () => openTab("menu");
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { state.hiddenAt = Date.now(); return; }
  checkUpdate();
  if (!state.user) return;
  if (Date.now() - state.hiddenAt > 30 * 60 * 1000) setMeal(mealByTime()); // しばらくぶりなら時間帯に合わせ直す
  const t = today();
  if (t !== state.knownToday) { // 日付が変わっていたら今日に合わせる
    if (state.date === state.knownToday) state.date = t;
    if (state.sumDate === state.knownToday) state.sumDate = t;
    state.knownToday = t;
  }
  if (state.tab === "record") loadDay();
  if (state.tab === "summary") loadSummary();
  if (state.tab === "menu") renderMenus();
  loadMenus();
});

/* ---------- 表示部品 ---------- */
const totalHtml = (cap, t) => `<div class="total num"><div class="cap">${cap}</div>
  <div class="kcal">${kcalText(t.kcal)}<small>kcal</small></div>
  <div class="pfc"><div>たんぱく質<b>${gText(t.protein)}g</b></div><div>脂質<b>${gText(t.fat)}g</b></div><div>炭水化物<b>${gText(t.carbs)}g</b></div></div></div>`;
const pfcLine = (t) => `た ${gText(t.protein)}g・脂 ${gText(t.fat)}g・炭 ${gText(t.carbs)}g`;
function renderLogs(box, logs, reload) {
  const row = (l) => `<div class="row num"><div class="main"><b>${esc(l.name)}</b>
    <div class="sub">${esc(amountText(l.amount, l.unit))}・${kcalText(l.kcal)} kcal<br>${pfcLine(l)}</div></div>
    <select data-id="${l.id}" aria-label="${esc(l.name)}の区分">${l.meal ? "" : `<option value="">なし</option>`}${
      MEALS.map((m) => `<option${m === l.meal ? " selected" : ""}>${m}</option>`).join("")}</select>
    <button class="del" data-id="${l.id}" aria-label="${esc(l.name)}の記録を削除">削除</button></div>`;
  box.innerHTML = [...MEALS, null].map((m) => {
    const g = logs.filter((l) => (l.meal || null) === m);
    return g.length ? `<div class="group num"><span>${m || "区分なし"}</span><span>${kcalText(sum(g).kcal)} kcal</span></div>${g.map(row).join("")}` : "";
  }).join("") || `<p class="note">まだ記録がありません。</p>`;
  box.querySelectorAll("select").forEach((s) => {
    s.onchange = () => busy(s, async () => {
      const { error } = await db.from("meal_logs").update({ meal: s.value }).eq("id", s.dataset.id);
      if (error) dbError(error);
      reload();
    });
  });
  box.querySelectorAll(".del").forEach((b) => {
    b.onclick = () => busy(b, async () => {
      const log = logs.find((l) => l.id === b.dataset.id);
      const { error } = await db.from("meal_logs").delete().eq("id", log.id);
      if (error) return dbError(error);
      reload();
      toast(`「${log.name}」を削除しました`, async () => {
        const { error: e2 } = await db.from("meal_logs").insert(log);
        if (e2) dbError(e2);
        reload();
      });
    });
  });
}

/* ---------- 記録 ---------- */
$("meal").innerHTML = MEALS.map((m) => `<button data-meal="${m}">${m}</button>`).join("");
function setMeal(m) {
  state.meal = m;
  $("meal").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.meal === m));
}
$("meal").querySelectorAll("button").forEach((b) => { b.onclick = () => setMeal(b.dataset.meal); });
async function fetchLogs(from, to) {
  const { data, error } = await db.from("meal_logs").select("*")
    .gte("eaten_on", from).lte("eaten_on", to).order("created_at");
  if (error) { dbError(error); return null; }
  return data;
}
async function loadDay() {
  const d = state.date;
  $("day-label").textContent = dayLabel(d);
  $("day-input").value = d;
  renderMenus();
  const logs = await fetchLogs(d, d);
  if (!logs || d !== state.date || !state.user) return;
  state.logs = logs;
  $("day-total").outerHTML = totalHtml("この日の合計", sum(logs)).replace('class="total', 'id="day-total" class="total');
  renderLogs($("day-list"), logs, loadDay);
}
function setDate(d) {
  state.date = d;
  $("day-total").innerHTML = $("day-list").innerHTML = `<p class="note">読み込み中…</p>`;
  loadDay();
}
$("day-prev").onclick = () => setDate(addDays(state.date, -1));
$("day-next").onclick = () => setDate(addDays(state.date, 1));
$("day-input").onchange = (e) => { if (e.target.value) setDate(e.target.value); };
$("day-input").onclick = (e) => { try { e.target.showPicker(); } catch { /* 対応していない端末は標準の動きに任せる */ } };

async function addLog(name, unit, amount, per) {
  const date = state.date, meal = state.meal;
  const { data, error } = await db.from("meal_logs")
    .insert({ user_id: state.user.id, eaten_on: date, meal, name, unit, amount, ...scale(per, amount, unit) }).select("id").single();
  if (error) { dbError(error); return false; }
  if (state.tab === "record") loadDay();
  toast(`${dayLabel(date)}の${meal}に「${name}」を記録しました`, async () => {
    const { error: e2 } = await db.from("meal_logs").delete().eq("id", data.id);
    if (e2) dbError(e2);
    if (state.tab === "record") loadDay();
  });
  return true;
}

/* 食べ物の検索：マイメニュー → 内蔵の目安データ */
const FOOD_LIST = window.FOODS.map(([names, unit, kcal, protein, fat, carbs, ...hints]) => ({
  name: names.split("|")[0], keys: names.split("|").map(normalize), unit, kcal, protein, fat, carbs, hints,
  amount: hints[0] ? hints[0][1] : baseOf(unit), menu: false,
}));
/* 名前からの推測：似た料理 → 料理の種類、の順に探し、具と大盛りなどのぶんを調整する */
const words = (s) => s.split("|").map(normalize);
const KINDS = window.FOOD_KINDS.map(([w, name, unit, kcal, protein, fat, carbs, amount]) => ({ keys: words(w), name, unit, kcal, protein, fat, carbs, amount, hints: [] }));
const EXTRAS = window.FOOD_EXTRAS.map(([w, ...v]) => ({ keys: words(w), v }));
const SIZES = [["特盛|メガ", 1.6], ["大盛り|大盛|ビッグ", 1.3], ["小盛り|小盛|少なめ|ミニ", 0.7], ["ハーフ", 0.5]].map(([w, r]) => [words(w), r]);
const NOT_FOOD_END = words("なし|かき|もも|たこ|いか|みず|のり|水"); // 別の意味になりやすい短いことば
function estimate(text) {
  let q = normalize(text).replace(/[()「」【】\[\]]/g, ""), rate = 1;
  for (const [ws, r] of SIZES) for (const w of ws) if (q.includes(w) && q !== w) { q = q.replace(w, ""); rate *= r; }
  const set = normalize("定食");
  if (q.endsWith(set)) { // 定食は、おかず＋ごはん200g＋味噌汁
    const main = estimate(q.slice(0, -set.length)) || { unit: "人前", amount: 1, kcal: 320, protein: 20, fat: 20, carbs: 14, from: "" };
    const n = main.unit === "個" && main.kcal < 100 ? 5 : main.amount; // 餃子や唐揚げは5個ぶん
    const t = scale(main, n, main.unit), add = [357, 8, 2, 79];
    return { name: text, unit: "人前", amount: 1, hints: [], from: "定食",
      ...Object.fromEntries(NUTRI.map((k, i) => [k, r1((t[k] + add[i]) * rate)])) };
  }
  let best = null, bestKey = "";
  const consider = (test) => FOOD_LIST.forEach((f) => f.keys.forEach((k) => {
    if (k.length > 1 && k.length > bestKey.length && test(k)) { best = f; bestKey = k; }
  }));
  consider((k) => q === k || (q.endsWith(k) && !NOT_FOOD_END.includes(k)));
  if (!best) {
    for (const kind of KINDS) {
      const k = kind.keys.find((w) => (/^[ぁ-ゖー]{1,2}$/.test(w) ? q.endsWith(w) : q.includes(w))); // 短いことばは名前の最後だけ見る
      if (k) { best = kind; bestKey = k; break; }
    }
    const byKind = best, kindKey = bestKey;
    // 種類のことばが名前の最後でなければ、名前に含まれる料理のほうを優先する
    if (!best || !q.endsWith(kindKey)) {
      best = null; bestKey = "";
      consider((k) => k.length > 2 && q.includes(k));
      if (!best) { best = byKind; bestKey = kindKey; }
    }
  }
  if (!best) return null;
  const v = Object.fromEntries(NUTRI.map((k) => [k, best[k]]));
  let amount = best.amount;
  if (best.unit === "g") amount = rate === 1 ? amount : Math.round(amount * rate / 10) * 10;
  else {
    const rest = q.replace(bestKey, "");
    if (best.kcal >= 40) for (const x of EXTRAS) {
      if (!x.keys.some((w) => rest.includes(w))) continue;
      const cut = Math.min(1, best.kcal * 0.4 / x.v[0]); // 小さい食べ物に具を足しすぎない
      NUTRI.forEach((k, i) => { v[k] += x.v[i] * cut; });
    }
    NUTRI.forEach((k) => { v[k] = r1(v[k] * rate); });
    v.kcal = Math.round(v.kcal);
  }
  return { ...v, name: text, unit: best.unit, amount, hints: best.hints, from: best.name };
}
const menuFoods = () => state.menus.map((m) => ({
  ...m, amount: Number(m.amount), keys: [normalize(m.name)], menu: true,
  hints: (FOOD_LIST.find((f) => f.unit === m.unit && f.keys.includes(normalize(m.name))) || { hints: [] }).hints,
}));
function search(text) {
  const q = normalize(text);
  if (!q) return { exact: null, near: [] };
  const all = [...menuFoods(), ...FOOD_LIST];
  const score = (f) => Math.min(...f.keys.map((k) =>
    k === q ? 0 : k.startsWith(q) ? 1 : k.includes(q) ? 2 : k.length > 1 && q.includes(k) ? 3 + 1 / k.length : 9));
  return {
    exact: all.find((f) => f.keys.includes(q)) || null,
    near: all.map((f) => [score(f), f]).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0]).slice(0, 6).map(([, f]) => f),
  };
}

$("basis").innerHTML = UNITS.map((u) => `<option value="${u}">${baseOf(u)}${u}あたり</option>`).join("");
function resetForm() {
  $("food-name").value = "";
  Object.assign(form, { filled: false, edited: false, hints: [] });
  NUTRI.forEach((k) => { $("n-" + k).value = ""; });
  $("suggest").innerHTML = ""; $("food-note").textContent = "";
  $("detail").hidden = true;
}
function setUnit(unit, amount) {
  form.unit = unit;
  $("basis").value = unit;
  $("amount-unit").textContent = unit;
  $("amount").value = amount;
  renderAmount();
}
function chipList() {
  if (form.unit === "人前") return [["半分", 0.5], ["1人前", 1], ["1.5倍", 1.5], ["2倍", 2]];
  if (form.unit === "g") {
    const seen = new Set(form.hints.map((h) => h[1]));
    return [...form.hints.map(([n, g]) => [`${n} ${g}g`, g]), ...[50, 100, 150, 200].filter((g) => !seen.has(g)).map((g) => [`${g}g`, g])];
  }
  return [0.5, 1, 2, 3, 4].map((n) => [`${n}${form.unit}`, n]);
}
function renderAmount() {
  const now = toNum($("amount").value);
  $("amount-chips").innerHTML = chipList().map(([t, v]) => `<button data-v="${v}" aria-pressed="${v === now}">${esc(t)}</button>`).join("");
  $("amount-chips").querySelectorAll("button").forEach((b) => { b.onclick = () => { $("amount").value = b.dataset.v; renderAmount(); }; });
  $("amount-hint").textContent = form.unit === "g" ? form.hints.map(([n, g]) => `${n}＝約${g}g`).join("、") : "";
  renderPreview();
}
function readForm() {
  const per = Object.fromEntries(NUTRI.map((k) => [k, toNum($("n-" + k).value)]));
  return { name: $("food-name").value.trim(), amount: toNum($("amount").value), unit: form.unit, per };
}
function renderPreview() {
  const f = readForm();
  const per = Object.fromEntries(NUTRI.map((k) => [k, f.per[k] >= 0 ? f.per[k] : 0]));
  const t = scale(per, f.amount > 0 ? f.amount : 0, f.unit);
  $("preview").innerHTML = `<div>食べた量の合計</div><b class="num">${kcalText(t.kcal)} kcal</b>
    <div class="num">たんぱく質 ${gText(t.protein)}g　脂質 ${gText(t.fat)}g　炭水化物 ${gText(t.carbs)}g</div>`;
}
function fill(f) {
  NUTRI.forEach((k) => { $("n-" + k).value = Number(f[k]); });
  form.hints = f.hints;
  form.filled = true; form.edited = false;
  setUnit(f.unit, f.amount);
  $("food-note").textContent = f.from ? `「${f.from}」をもとにした推測です。違うときは、近いものを選ぶか数値を直してください。` : f.menu ? "マイメニューの値を入れました。" : "目安の値を入れました。数値は直せます。";
}
function renderSuggest(near) {
  const box = $("suggest");
  box.innerHTML = near.map((f, i) => {
    const t = scale(f, f.amount, f.unit);
    return `<button data-i="${i}"><b>${f.menu ? "★ " : ""}${esc(f.name)}</b><span class="num">${esc(amountText(f.amount, f.unit))}<br>${kcalText(t.kcal)} kcal</span></button>`;
  }).join("");
  box.querySelectorAll("button").forEach((b) => {
    b.onclick = () => {
      const f = near[b.dataset.i];
      $("food-name").value = f.name;
      box.innerHTML = "";
      fill(f);
    };
  });
}
$("food-name").addEventListener("input", () => {
  const text = $("food-name").value;
  if (!text.trim()) return resetForm(); // 名前を消したら最初からやり直し
  const { exact, near } = search(text);
  renderSuggest(near.filter((f) => f !== exact));
  $("detail").hidden = false;
  if (form.edited) return; // 自分で直した数値は消さない
  const guess = exact || estimate(text);
  if (guess) return fill(guess);
  if (form.filled || !$("amount").value) {
    NUTRI.forEach((k) => { $("n-" + k).value = ""; });
    form.hints = []; form.filled = false;
    setUnit("人前", 1);
  }
  $("food-note").textContent = near.length
    ? "近いものを上から選ぶか、下に栄養成分を入力してください。"
    : "名前から推測できませんでした。パッケージなどの栄養成分を入力してください。";
});
$("food-name").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) e.target.blur(); });
$("amount").addEventListener("input", renderAmount);
$("basis").addEventListener("change", (e) => {
  form.edited = true;
  setUnit(e.target.value, baseOf(e.target.value));
});
NUTRI.forEach((k) => $("n-" + k).addEventListener("input", () => { form.edited = true; renderPreview(); }));

function validForm() {
  const f = readForm();
  const bad = (msg, id) => { toast(msg); $(id).focus(); return null; };
  if (!f.name) return bad("食事名を入力してください", "food-name");
  if (!(f.amount > 0 && f.amount < 100000)) return bad("食べた量を数字で入力してください", "amount");
  for (const k of NUTRI) {
    if (k !== "kcal" && $("n-" + k).value.trim() === "") { f.per[k] = 0; continue; }
    if (!(f.per[k] >= 0 && f.per[k] < 100000)) return bad(k === "kcal" ? "カロリーを数字で入力してください" : "栄養成分を数字で入力してください", "n-" + k);
  }
  return f;
}
$("save-log").onclick = (e) => {
  const f = validForm();
  if (f) busy(e.currentTarget, async () => { if (await addLog(f.name, f.unit, f.amount, f.per)) { resetForm(); window.scrollTo(0, 0); } });
};
$("save-menu").onclick = (e) => {
  const f = validForm();
  if (f) busy(e.currentTarget, async () => {
    const { error } = await db.from("my_menus").upsert(
      { user_id: state.user.id, name: f.name, unit: f.unit, amount: f.amount, ...f.per },
      { onConflict: "user_id,name,unit,amount" });
    if (error) return dbError(error);
    await loadMenus();
    toast(`「${f.name} ${amountText(f.amount, f.unit)}」をマイメニューに保存しました`);
  });
};

/* ---------- マイメニュー ---------- */
async function loadMenus() {
  const { data, error } = await db.from("my_menus").select("*").order("created_at", { ascending: false });
  if (error) return dbError(error);
  if (!state.user) return;
  state.menus = data;
  renderMenus();
}
const menuLine = (m) => `${esc(amountText(m.amount, m.unit))}・${kcalText(scale(m, m.amount, m.unit).kcal)} kcal`;
const recordMenu = (btn, m) => busy(btn, () => addLog(m.name, m.unit, Number(m.amount), m));
function renderMenus() {
  const menus = state.menus, quick = menus.slice(0, 6);
  $("quick").hidden = !menus.length;
  $("quick-list").innerHTML = quick.map((m, i) => `<button data-i="${i}"><b>${esc(m.name)}</b><span class="num">${menuLine(m)}</span></button>`).join("");
  $("quick-list").querySelectorAll("button").forEach((b) => { b.onclick = () => recordMenu(b, quick[b.dataset.i]); });

  $("menu-note").textContent = menus.length
    ? `「記録」を押すと、${dayLabel(state.date)}の「${state.meal}」に記録します。`
    : "まだありません。「記録」の画面で食事名と量を入れて、「この量でマイメニューに保存」を押すと、ここに並びます。";
  $("menu-list").innerHTML = menus.map((m, i) => `<div class="row num"><div class="main"><b>${esc(m.name)}</b>
    <div class="sub">${menuLine(m)}<br>${pfcLine(scale(m, m.amount, m.unit))}</div></div>
    <button class="del" data-i="${i}" aria-label="${esc(m.name)}をマイメニューから削除">削除</button>
    <button class="rec" data-i="${i}">記録</button></div>`).join("");
  $("menu-list").querySelectorAll(".rec").forEach((b) => { b.onclick = () => recordMenu(b, menus[b.dataset.i]); });
  $("menu-list").querySelectorAll(".del").forEach((b) => {
    b.onclick = () => busy(b, async () => {
      const m = menus[b.dataset.i];
      const { error } = await db.from("my_menus").delete().eq("id", m.id);
      if (error) return dbError(error);
      await loadMenus();
      toast(`「${m.name}」を削除しました`, async () => {
        const { error: e2 } = await db.from("my_menus").insert(m);
        if (e2) dbError(e2);
        loadMenus();
      });
    });
  });
}

/* ---------- ふりかえり ---------- */
function period() {
  const s = state.sumDate, d = parse(s);
  if (state.mode === "day") return { from: s, to: s, label: dayLabel(s) };
  if (state.mode === "week") {
    const from = addDays(s, -((d.getDay() + 6) % 7)), to = addDays(from, 6); // 月曜はじまり
    return { from, to, label: `${shortDate(from)}〜${shortDate(to)}` };
  }
  return { from: ymd(new Date(d.getFullYear(), d.getMonth(), 1)), to: ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)),
    label: `${d.getFullYear()}年${d.getMonth() + 1}月` };
}
async function loadSummary() {
  const p = period(), key = p.from + p.to, box = $("sum-body");
  $("sum-label").textContent = p.label;
  $("seg").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === state.mode));
  if (box.dataset.key !== key) box.innerHTML = `<p class="note">読み込み中…</p>`;
  box.dataset.key = key;
  const logs = await fetchLogs(p.from, p.to);
  if (!logs || box.dataset.key !== key || !state.user) return;

  const total = sum(logs);
  if (state.mode === "day") {
    box.innerHTML = totalHtml("合計", total) + `<h2>記録</h2><div class="list"></div>`;
    return renderLogs(box.querySelector(".list"), logs, loadSummary);
  }
  const byDay = {};
  logs.forEach((l) => { (byDay[l.eaten_on] ||= []).push(l); });
  const n = Object.keys(byDay).length;
  if (!n) { box.innerHTML = `<p class="note">この期間の記録はまだありません。</p>`; return; }
  const avg = Object.fromEntries(NUTRI.map((k) => [k, total[k] / n]));
  const days = [];
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) days.push([d, byDay[d] ? sum(byDay[d]).kcal : null]);
  const max = Math.max(1, ...days.map(([, k]) => k || 0));
  box.innerHTML = totalHtml(`1日あたりの平均（記録した${n}日）`, avg) + totalHtml("合計", total) + `<h2>日ごとのカロリー</h2>` +
    days.map(([d, k]) => `<button class="dayrow num${k === null ? " none" : ""}" data-d="${d}"><span>${shortDate(d)}</span>
      <span>${k === null ? "" : `<span class="bar" style="display:block;width:${k / max * 100}%"></span>`}</span>
      <span class="k">${k === null ? "記録なし" : kcalText(k) + " kcal"}</span></button>`).join("");
  box.querySelectorAll(".dayrow").forEach((b) => {
    b.onclick = () => { state.mode = "day"; state.sumDate = b.dataset.d; loadSummary(); window.scrollTo(0, 0); };
  });
}
function moveSummary(n) {
  const d = parse(state.sumDate);
  if (state.mode === "month") state.sumDate = ymd(new Date(d.getFullYear(), d.getMonth() + n, 1));
  else state.sumDate = addDays(state.sumDate, n * (state.mode === "week" ? 7 : 1));
  loadSummary();
}
$("sum-prev").onclick = () => moveSummary(-1);
$("sum-next").onclick = () => moveSummary(1);
$("seg").querySelectorAll("button").forEach((b) => { b.onclick = () => { state.mode = b.dataset.mode; loadSummary(); }; });
})();
