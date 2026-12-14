// 小テストサイト
// - quizzes/index.json に並べたファイルを読み込む（GitHubで公開する分）
// - 貼り付けたJSONは localStorage に保存（このブラウザだけ）
// - 間違えた問題は localStorage に記録して「間違えた問題」モードで出す

const LOCAL_KEY = "quiz:local";
const MISS_KEY = (id) => "quiz:miss:" + id;

const $ = (id) => document.getElementById(id);
const screens = ["home", "menu", "play", "result"];

let quizzes = [];     // {id, title, source, questions}
let current = null;   // 選択中のテスト
let session = null;   // {mode, items, i, correct, wrong[]}

// ---------- 読み込み・整形 ----------

// Museの出力から JSON 部分だけ取り出して読む（```json の囲みや前後の文章があってもOK）
function parseQuizText(text) {
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const start = t.search(/[\[{]/);
  const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
  if (start === -1 || end === -1) throw new Error("JSONが見つかりません");
  t = t.slice(start, end + 1);
  // よくある崩れ：全角の引用符、末尾のカンマ
  t = t.replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, "$1");
  return JSON.parse(t);
}

// いろいろな形を {title, questions:[{q, choices?, answer, explain?}]} にそろえる
function normalize(raw, fallbackTitle) {
  const data = Array.isArray(raw) ? { questions: raw } : raw;
  const list = data.questions || data.items || [];
  if (!Array.isArray(list) || list.length === 0) throw new Error("questions が空です");
  const questions = list.map((x, n) => {
    const q = String(x.q ?? x.question ?? x.term ?? "").trim();
    let choices = Array.isArray(x.choices) ? x.choices.map(String) : null;
    if (choices && choices.length < 2) choices = null;
    let answer = x.answer ?? x.a ?? x.definition ?? "";
    if (choices) {
      // 答えは番号(0始まり)でも、選択肢の文字列でもOK
      let idx = typeof answer === "number" ? answer : choices.indexOf(String(answer));
      if (idx < 0 && /^[A-Za-z]$/.test(String(answer))) idx = String(answer).toUpperCase().charCodeAt(0) - 65;
      if (idx < 0 || idx >= choices.length) throw new Error(`${n + 1}問目の answer が選択肢と合いません`);
      answer = idx;
    } else {
      answer = String(answer);
    }
    if (!q) throw new Error(`${n + 1}問目の問題文が空です`);
    return { q, choices, answer, explain: x.explain ? String(x.explain) : "" };
  });
  return { title: String(data.title || fallbackTitle || "無題のテスト"), questions };
}

async function loadRepoQuizzes() {
  try {
    const res = await fetch("quizzes/index.json", { cache: "no-cache" });
    if (!res.ok) return [];
    const files = await res.json();
    const out = await Promise.all(files.map(async (file) => {
      try {
        const r = await fetch("quizzes/" + file, { cache: "no-cache" });
        const quiz = normalize(parseQuizText(await r.text()), file);
        return { id: "repo:" + file, source: "repo", ...quiz };
      } catch (e) {
        console.warn(file, e);
        return { id: "repo:" + file, source: "error", title: file, error: e.message, questions: [] };
      }
    }));
    return out;
  } catch (e) {
    console.warn(e);
    return [];
  }
}

function loadLocalQuizzes() {
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || []; } catch { return []; }
}
function saveLocalQuizzes(list) {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
}

function getMiss(id) {
  try { return new Set(JSON.parse(localStorage.getItem(MISS_KEY(id))) || []); } catch { return new Set(); }
}
function setMiss(id, set) {
  localStorage.setItem(MISS_KEY(id), JSON.stringify([...set]));
}

// ---------- 画面切り替え ----------

function show(name) {
  for (const s of screens) $(s).hidden = s !== name;
  $("homeBtn").hidden = name === "home";
  $("pageTitle").textContent = name === "home" ? "小テスト" : current?.title || "";
  window.scrollTo(0, 0);
}

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const c of children) e.append(c);
  return e;
}

function renderHome() {
  const box = $("quizList");
  box.innerHTML = "";
  if (quizzes.length === 0) {
    box.append(el("p", { className: "muted", textContent: "まだテストがありません。下の「貼り付け」から追加するか、quizzes フォルダにファイルを置いてください。" }));
  }
  for (const quiz of quizzes) {
    const name = el("span", { textContent: quiz.title });
    if (quiz.source === "local") name.append(el("span", { className: "tag", textContent: "このブラウザ" }));
    let meta;
    if (quiz.source === "error") {
      meta = el("span", { className: "meta danger", textContent: "読み込み失敗" });
    } else {
      const miss = getMiss(quiz.id).size;
      meta = el("span", { className: "meta", textContent: `${quiz.questions.length}問` + (miss ? ` · ×${miss}` : "") });
    }
    const b = el("button", {}, name, meta);
    if (quiz.source === "error") {
      b.onclick = () => alert(`${quiz.title} を読み込めませんでした：\n${quiz.error}`);
    } else {
      b.onclick = () => openMenu(quiz);
    }
    box.append(b);
  }
}

function openMenu(quiz) {
  current = quiz;
  const miss = getMiss(quiz.id);
  const missCount = quiz.questions.filter((q) => miss.has(q.q)).length;
  $("menuInfo").textContent = `${quiz.questions.length}問`;
  $("missBtn").disabled = missCount === 0;
  $("missBtn").querySelector("span").textContent = missCount ? `${missCount}問` : "まだありません";
  $("deleteBtn").hidden = quiz.source !== "local";
  show("menu");
}

// ---------- 出題 ----------

function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function start(mode) {
  let items = current.questions;
  if (mode === "miss") {
    const miss = getMiss(current.id);
    items = items.filter((q) => miss.has(q.q));
  }
  if (mode !== "card") items = shuffle(items);
  if (items.length === 0) return;
  session = { mode, items, i: 0, correct: 0, wrong: [] };
  show("play");
  renderQuestion();
}

function renderQuestion() {
  const { items, i, mode } = session;
  const item = items[i];
  $("counter").textContent = `${i + 1} / ${items.length}`;
  $("progressBar").style.width = `${(i / items.length) * 100}%`;
  $("question").textContent = item.q;
  $("choices").innerHTML = "";
  $("reveal").hidden = true;
  $("explain").hidden = true;
  $("actions").innerHTML = "";

  const correctText = item.choices ? item.choices[item.answer] : item.answer;
  $("answerText").textContent = correctText;
  $("explain").textContent = item.explain;

  // 選択肢つき & カードモード以外 → 選んで答える
  if (item.choices && mode !== "card") {
    const order = shuffle(item.choices.map((c, idx) => idx));
    for (const idx of order) {
      const b = el("button", { textContent: item.choices[idx] });
      b.onclick = () => {
        const ok = idx === item.answer;
        for (const btn of $("choices").children) btn.disabled = true;
        b.classList.add(ok ? "ok" : "ng");
        if (!ok) [...$("choices").children][order.indexOf(item.answer)].classList.add("ok");
        if (item.explain) $("explain").hidden = false;
        grade(ok);
        $("actions").append(nextButton());
      };
      $("choices").append(b);
    }
    return;
  }

  // 記述・カード → めくって自己採点
  const flip = el("button", { className: "primary", textContent: "答えを見る" });
  flip.onclick = () => {
    $("reveal").hidden = false;
    if (item.explain) $("explain").hidden = false;
    $("actions").innerHTML = "";
    const ok = el("button", { className: "primary", textContent: "○ わかった" });
    const ng = el("button", { textContent: "× まだ" });
    ok.onclick = () => { grade(true); next(); };
    ng.onclick = () => { grade(false); next(); };
    $("actions").append(ok, ng);
  };
  $("actions").append(flip);
}

function grade(ok) {
  const item = session.items[session.i];
  const miss = getMiss(current.id);
  if (ok) {
    session.correct++;
    miss.delete(item.q);
  } else {
    session.wrong.push(item);
    miss.add(item.q);
  }
  setMiss(current.id, miss);
}

function nextButton() {
  const last = session.i === session.items.length - 1;
  const b = el("button", { className: "primary", textContent: last ? "結果を見る" : "次へ →" });
  b.onclick = next;
  setTimeout(() => b.focus(), 0);
  return b;
}

function next() {
  session.i++;
  if (session.i >= session.items.length) return renderResult();
  renderQuestion();
}

function renderResult() {
  const { correct, items, wrong } = session;
  $("progressBar").style.width = "100%";
  $("score").textContent = `${correct} / ${items.length}`;
  const box = $("wrongList");
  box.innerHTML = "";
  if (wrong.length) {
    box.append(el("p", { className: "muted small", textContent: "間違えた問題" }));
    for (const w of wrong) {
      const ans = w.choices ? w.choices[w.answer] : w.answer;
      box.append(el("div", { className: "card wrong" },
        el("p", { textContent: w.q }),
        el("p", { className: "a", textContent: "→ " + ans })));
    }
  }
  $("retryMissBtn").hidden = wrong.length === 0;
  show("result");
}

// ---------- イベント ----------

$("homeBtn").onclick = () => { renderHome(); show("home"); };
for (const b of document.querySelectorAll("[data-mode]")) b.onclick = () => start(b.dataset.mode);
$("retryBtn").onclick = () => start(session.mode === "miss" ? "quiz" : session.mode);
$("retryMissBtn").onclick = () => start("miss");

$("pasteBtn").onclick = () => {
  const msg = $("pasteMsg");
  try {
    const quiz = normalize(parseQuizText($("pasteBox").value));
    const entry = { id: "local:" + Date.now(), source: "local", ...quiz };
    const local = loadLocalQuizzes();
    local.unshift(entry);
    saveLocalQuizzes(local);
    quizzes.unshift(entry);
    $("pasteBox").value = "";
    msg.textContent = `「${quiz.title}」を追加しました（${quiz.questions.length}問）`;
    msg.style.color = "var(--ok)";
    renderHome();
  } catch (e) {
    msg.textContent = "読み込めませんでした：" + e.message;
    msg.style.color = "var(--ng)";
  }
};

$("deleteBtn").onclick = () => {
  if (!confirm(`「${current.title}」を削除しますか？`)) return;
  saveLocalQuizzes(loadLocalQuizzes().filter((q) => q.id !== current.id));
  localStorage.removeItem(MISS_KEY(current.id));
  quizzes = quizzes.filter((q) => q.id !== current.id);
  renderHome();
  show("home");
};

// ---------- 起動 ----------

(async () => {
  const repo = await loadRepoQuizzes();
  quizzes = [...loadLocalQuizzes(), ...repo];
  renderHome();
})();
