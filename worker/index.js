// Гипотезёр: админка блога на Cloudflare Workers.
//
// Что делает:
//  - вход по паролю (cookie с подписью);
//  - черновики и статьи лежат в закрытом хранилище KV, а не в публичном репозитории;
//  - /preview/ показывает весь сайт так, как будто все статьи опубликованы;
//  - «Опубликовать» записывает страницу статьи и главную в репозиторий GitHub,
//    GitHub Pages сам обновляет сайт через минуту-две.
//
// Нужные настройки (Settings -> Bindings / Variables and Secrets), см. README.md:
//  - KV namespace с именем переменной BLOG
//  - секреты: ADMIN_PASSWORD, SESSION_SECRET, GITHUB_TOKEN
//  - переменная: GITHUB_REPO (например Filissimo/my_site), необязательно GITHUB_BRANCH (по умолчанию main)

const SITE = "Гипотезёр";
const TAGLINE = "Мысли вслух: гипотезы и личный опыт, без гарантии мудрости.";
const NOTE =
  "Это моя гипотеза и мой личный опыт, а не утверждение для всех. " +
  "Возможно, вам это не подойдёт. Если не согласны, напишите, мне интересно.";
const SESSION_DAYS = 30;

const SITE_CSS = `:root { --bg:#2a2018; --panel:#342920; --text:#f1e4cc; --muted:#b9a88a; --gold:#d9a441; --moss:#8fae6b; --border:#4a3b2c; }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--text); font-family:Georgia,"Times New Roman",serif; font-size:18px; line-height:1.65; }
header { border-bottom:1px solid var(--border); background:linear-gradient(180deg,#3a2c20,var(--bg)); padding:48px 20px 32px; text-align:center; }
header h1 { margin:0 0 8px; font-size:2.4rem; font-weight:normal; letter-spacing:.02em; }
header h1 a { color:var(--gold); text-decoration:none; }
header p { margin:0; color:var(--muted); font-style:italic; }
nav { text-align:center; padding:14px; border-bottom:1px solid var(--border); }
nav a { color:var(--moss); margin:0 12px; text-decoration:none; }
nav a:hover, a:hover { color:var(--gold); }
main { max-width:760px; margin:0 auto; padding:32px 20px 64px; }
a { color:var(--moss); }
h2, h3 { color:var(--gold); font-weight:normal; }
h2.page { font-size:1.9rem; margin-top:0; }
h3.section { font-size:1.3rem; margin-top:40px; }
.meta, .note { color:var(--muted); font-size:15px; }
.note { background:var(--panel); border-left:4px solid var(--gold); padding:12px 16px; margin-top:32px; }
.draft { background:var(--panel); border-left:4px solid var(--moss); padding:10px 16px; color:var(--muted); font-size:15px; margin-bottom:24px; }
.list { list-style:none; padding:0; margin:0; }
.list li { background:var(--panel); border:1px solid var(--border); border-radius:6px; padding:16px 22px; margin-bottom:14px; }
.list a { font-size:1.2rem; text-decoration:none; }
.list p { margin:4px 0 0; color:var(--muted); font-size:16px; }
footer { text-align:center; color:var(--muted); font-size:14px; padding:24px; border-top:1px solid var(--border); }
`;

const ADMIN_CSS = `
* { box-sizing: border-box; }
body { margin:0; background:#2a2018; color:#f1e4cc; font-family:system-ui,Segoe UI,Roboto,sans-serif; font-size:17px; line-height:1.5; }
.wrap { max-width:820px; margin:0 auto; padding:20px 16px 60px; }
h1 { color:#d9a441; font-weight:normal; font-size:1.6rem; margin:0 0 6px; }
a { color:#8fae6b; }
.top { display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin:14px 0 22px; }
.btn, button { background:#3d3025; color:#f1e4cc; border:1px solid #5a4936; border-radius:6px; padding:10px 16px; font-size:16px; cursor:pointer; text-decoration:none; display:inline-block; }
.btn:hover, button:hover { border-color:#d9a441; }
.gold { background:#d9a441; color:#2a2018; border-color:#d9a441; }
.danger { border-color:#8a3b2b; color:#e8a79b; }
.card { background:#342920; border:1px solid #4a3b2c; border-radius:6px; padding:14px 16px; margin-bottom:12px; }
.card h2 { margin:0 0 4px; font-size:1.15rem; color:#f1e4cc; font-weight:normal; }
.badge { font-size:13px; padding:2px 8px; border-radius:10px; border:1px solid #5a4936; color:#b9a88a; margin-left:6px; }
.badge.pub { border-color:#8fae6b; color:#8fae6b; }
.badge.dirty { border-color:#d9a441; color:#d9a441; }
.row { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
label { display:block; margin:14px 0 4px; color:#b9a88a; font-size:15px; }
input[type=text], input[type=password], textarea { width:100%; background:#1f1812; color:#f1e4cc; border:1px solid #5a4936; border-radius:6px; padding:10px 12px; font-size:16px; font-family:inherit; }
textarea { min-height:420px; line-height:1.55; }
.flash { background:#34402a; border:1px solid #8fae6b; border-radius:6px; padding:10px 14px; margin:12px 0; }
.err { background:#40302a; border:1px solid #8a3b2b; border-radius:6px; padding:10px 14px; margin:12px 0; }
.muted { color:#b9a88a; font-size:15px; }
.pvbar { position:sticky; top:0; z-index:10; background:#d9a441; color:#2a2018; padding:8px 14px; font:15px system-ui,sans-serif; text-align:center; }
.pvbar a { color:#2a2018; font-weight:bold; }
`;

// Статьи для первого запуска: попадут в хранилище, если оно пустое.
const SEED = [
  {
    slug: "psikhologicheskiy-tank",
    title: "Психологический танк",
    desc: "Чем танк в играх отличается от тех, кто быстро наносит урон, и что это говорит о том, как выдерживать чужую агрессию и не ломаться.",
    body: [
      "Мне всегда нравилась роль танка в играх. В соулслайках, например в Dark Souls или Elden Ring, танк не перекошен в одну сторону. Он наносит урон, но и сам выдерживает много: у него хорошая защита, и он даже немного восстанавливает здоровье. Поэтому его роль легко понять на примере.",
      "Возьмём напарника, который играет за DPS, то есть за того, кто быстро наносит урон. Ему хочется побыстрее убить противника. Но босса одним ударом не убьёшь, и DPS приходится уворачиваться почти от всех атак. Если он получил хоть немного урона и не умер, это уже большая ошибка.",
      "Танк смотрит на то же самое иначе. Его ударили, и что? У него больше здоровья, поэтому он может изучать противника. Одна атака слабее, другая сильнее. От этой можно заблокироваться. А от той, которую нельзя заблокировать, тебя схватят и потреплют, но здоровья хватит, чтобы вырваться и продолжить бой. У танка больше времени узнать ходы противника и остаться живым.",
      "В жизни это работает похоже. Танк выдерживает обиды, оскорбления и удары судьбы. Поэтому он успевает понять другого человека. Агрессивный человек, от которого все убегают, иногда оказывается совсем не таким всегда. Если выдержать его агрессию и не ответить тем же, можно познакомиться с ним поближе и увидеть, что за ней стоит.",
      "Но есть важная оговорка. Танк терпит ради цели. В игре цель понятна: победить противника. В жизни цель другая, и никого убивать я не собираюсь. Но если терпение ничем не заканчивается и человек понимает, что ему всё позволено, терпеть я не буду. Я могу, но это не значит, что я должен. Терпение без цели превращается в то, что тобой пользуются, и тогда это уже не танк, а груша.",
    ].join("\n\n"),
  },
  {
    slug: "hochu-i-hochetsya",
    title: "«Хочу» и «хочется»",
    desc: "В чём разница между «я хочу» и «мне хочется» и при чём тут свобода воли и мотивация.",
    body:
      "В «мне хочется» желание случается с тобой, как «мне холодно». В «я хочу» ты действуешь сам. Где между ними находится мотивация, и почему спорт иногда идёт через одно, а иногда через другое.",
  },
  {
    slug: "chelovek-kotoryy-nichego-ne-prodaval",
    title: "Человек, который ничего не продавал",
    desc: "История об инженере из Глазго, который собирал выброшенную технику, чтобы её чинить, и о том, чему можно научиться у такого человека.",
    body:
      "Инженер из Глазго, который собирал выброшенную технику, чтобы её чинить, и почти ничего за это не получал. Что такой человек может научить, даже если работал рядом всего несколько месяцев.",
  },
  {
    slug: "skolko-deneg-dostatochno",
    title: "Сколько денег достаточно",
    desc: "О том, зачем зарабатывать, если некогда тратить, и почему деньги, которые делают тебя должным, стоят дороже.",
    body: [
      "Четырнадцать часов в день, шесть дней в неделю, воскресенье пластом, а потом приятная зарплата, которую некогда потратить. Зачем тогда вообще зарабатывать, и почему деньги, которые делают тебя должным, стоят дороже.",
      "Этот блог без рекламы и без заработка, и это часть той же мысли.",
    ].join("\n\n"),
  },
  {
    slug: "krasivaya-melodiya",
    title: "Почему красивая мелодия мешает услышать слова",
    desc: "Бывает слух, а бывает слышание: как одно и то же ухо слушает музыку ради звука и церковное пение ради слов.",
    body:
      "Бывает слух, а бывает слышание. Рок и инструментал слушаются ради звука, а в церковном пении слова главное. Одно и то же ухо работает в двух режимах: для наслаждения и для смысла.",
  },
];

// ---------- общие помощники ----------

const enc = new TextEncoder();

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const TR = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

export function slugify(t) {
  const s = String(t || "")
    .toLowerCase()
    .split("")
    .map((c) => (c in TR ? TR[c] : c))
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return s || "article";
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// ---------- вёрстка сайта (одна и та же для предпросмотра и для публикации) ----------

export function renderBody(text) {
  return String(text || "")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) =>
      b.startsWith("## ")
        ? `  <h3 class="section">${esc(b.slice(3).trim())}</h3>`
        : `  <p>${esc(b.replace(/\s*\n\s*/g, " "))}</p>`
    )
    .join("\n");
}

function pageHtml({ title, desc, body, depth = 0, preview = false }) {
  const pre = "../".repeat(depth);
  const bar = preview
    ? `<style>.pvbar{position:sticky;top:0;z-index:10;background:#d9a441;color:#2a2018;padding:8px 14px;font:15px system-ui,sans-serif;text-align:center}.pvbar a{color:#2a2018;font-weight:bold}</style>\n<div class="pvbar">Предпросмотр всего сайта: так его увидит гость, если опубликовать всё. <a href="/admin">Вернуться в админку</a></div>\n`
    : "";
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="stylesheet" href="${pre}style.css">
</head>
<body>
${bar}<header>
  <h1><a href="${pre}index.html">${SITE}</a></h1>
  <p>${TAGLINE}</p>
</header>
<nav>
  <a href="${pre}index.html">Главная</a>
  <a href="${pre}index.html#about">О блоге</a>
  <a href="${pre}index.html#contact">Написать</a>
</nav>
<main>
${body}
</main>
<footer>${SITE}</footer>
</body>
</html>
`;
}

export function renderArticlePage(a, { preview = false } = {}) {
  const body = `  <article>
  <h2 class="page">${esc(a.title)}</h2>
${renderBody(a.body)}
  <p class="note">${esc(NOTE)}</p>
  </article>`;
  return pageHtml({ title: `${a.title} | ${SITE}`, desc: a.desc, body, depth: 1, preview });
}

export function renderHomePage(articles, { preview = false } = {}) {
  const list = articles.length
    ? `    <ul class="list">\n${articles
        .map(
          (a) =>
            `      <li><a href="articles/${esc(a.slug)}.html">${esc(a.title)}</a><p>${esc(a.desc)}</p></li>`
        )
        .join("\n")}\n    </ul>`
    : `    <p class="meta">Статьи скоро появятся.</p>`;
  const body = `  <section>
    <h2 class="page">Статьи</h2>
${list}
  </section>

  <section id="about">
    <h3 class="section">О блоге</h3>
    <p>Здесь я пишу о том, что додумываю вслух: о свободе выбора, о словах и звуках, о том, как терпеть и не ломаться, о деньгах и времени.</p>
    <p>Я выдвигаю гипотезы и рассказываю о своём опыте: как я справляюсь в жизни и до чего додумался. Я не настаиваю, что это работает для всех, и не люблю давать непрошеные советы. Если вам что-то подойдёт, отлично. Если нет, ничего страшного.</p>
    <p>Блог без рекламы и без заработка. Мне интересен ваш отклик: возражения, споры, мысли, которые пригодились.</p>
  </section>

  <section id="contact">
    <h3 class="section">Написать</h3>
    <p>Отзывы и споры лучше письмом. Адрес появится, когда будет готова отдельная почта: <span class="meta">[адрес будет добавлен]</span>.</p>
  </section>`;
  return pageHtml({
    title: SITE,
    desc: "Гипотезёр: мысли вслух о философии, душе, играх и жизни. Гипотезы и личный опыт, без рекламы.",
    body,
    depth: 0,
    preview,
  });
}

const byNewest = (a, b) => (b.pubAt || 0) - (a.pubAt || 0);

// ---------- сессия и пароль ----------

async function hmacHex(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function passwordOk(env, given) {
  if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) return false;
  const a = await hmacHex(env.SESSION_SECRET, "pw:" + given);
  const b = await hmacHex(env.SESSION_SECRET, "pw:" + env.ADMIN_PASSWORD);
  return safeEqual(a, b);
}

async function makeSession(env) {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  return `${exp}.${await hmacHex(env.SESSION_SECRET, "s:" + exp)}`;
}

async function hasSession(req, env) {
  if (!env.SESSION_SECRET) return false;
  const m = (req.headers.get("Cookie") || "").match(/(?:^|;\s*)s=([^;]+)/);
  if (!m) return false;
  const [exp, sig] = m[1].split(".");
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  return safeEqual(sig, await hmacHex(env.SESSION_SECRET, "s:" + exp));
}

// ---------- хранилище статей (KV) ----------

async function loadAll(env) {
  const { keys } = await env.BLOG.list({ prefix: "a:" });
  const items = await Promise.all(keys.map((k) => env.BLOG.get(k.name, "json")));
  return items.filter(Boolean);
}

async function ensureSeeded(env) {
  if (await env.BLOG.get("meta:seeded")) return;
  const { keys } = await env.BLOG.list({ prefix: "a:", limit: 1 });
  if (!keys.length) {
    const now = Date.now();
    await Promise.all(
      SEED.map((s, i) =>
        env.BLOG.put(
          "a:" + s.slug,
          JSON.stringify({ ...s, published: false, dirty: false, pubAt: 0, updated: now - i })
        )
      )
    );
  }
  await env.BLOG.put("meta:seeded", "1");
}

const getArticle = (env, slug) => env.BLOG.get("a:" + slug, "json");
const putArticle = (env, a) => env.BLOG.put("a:" + a.slug, JSON.stringify(a));

// ---------- GitHub ----------

function ghHeaders(env) {
  return {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "gipotezer-admin",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

function ghUrl(env, path) {
  return `https://api.github.com/repos/${env.GITHUB_REPO}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
}

const branch = (env) => env.GITHUB_BRANCH || "main";

function b64encode(str) {
  const bytes = enc.encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

async function ghFail(res, what) {
  const t = (await res.text()).slice(0, 300);
  throw new Error(`GitHub ${res.status} при «${what}»: ${t}`);
}

async function ghGet(env, path) {
  const res = await fetch(`${ghUrl(env, path)}?ref=${encodeURIComponent(branch(env))}`, { headers: ghHeaders(env) });
  if (res.status === 404) return null;
  if (!res.ok) await ghFail(res, "чтение " + path);
  return res.json();
}

async function ghPut(env, path, content, message) {
  const cur = await ghGet(env, path);
  if (cur && cur.content && b64decode(cur.content) === content) return false;
  const res = await fetch(ghUrl(env, path), {
    method: "PUT",
    headers: { ...ghHeaders(env), "Content-Type": "application/json" },
    body: JSON.stringify({ message, content: b64encode(content), branch: branch(env), ...(cur ? { sha: cur.sha } : {}) }),
  });
  if (!res.ok) await ghFail(res, "запись " + path);
  return true;
}

async function ghDelete(env, path, message) {
  const cur = await ghGet(env, path);
  if (!cur) return false;
  const res = await fetch(ghUrl(env, path), {
    method: "DELETE",
    headers: { ...ghHeaders(env), "Content-Type": "application/json" },
    body: JSON.stringify({ message, sha: cur.sha, branch: branch(env) }),
  });
  if (!res.ok) await ghFail(res, "удаление " + path);
  return true;
}

function requireGithub(env) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) {
    throw new Error("Не заданы GITHUB_TOKEN и GITHUB_REPO в настройках воркера.");
  }
}

async function publishedList(env) {
  return (await loadAll(env)).filter((a) => a.published).sort(byNewest);
}

async function syncSiteFiles(env, msg) {
  const pub = await publishedList(env);
  await ghPut(env, "index.html", renderHomePage(pub), msg);
  await ghPut(env, "style.css", SITE_CSS, msg);
}

// ---------- админские страницы ----------

function adminLayout(title, inner, { flash, err } = {}) {
  return `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · админка</title><style>${ADMIN_CSS}</style></head>
<body><div class="wrap">
${flash ? `<div class="flash">${esc(flash)}</div>` : ""}${err ? `<div class="err">${esc(err)}</div>` : ""}
${inner}
</div></body></html>`;
}

const FLASH = {
  saved: "Сохранено.",
  published: "Опубликовано. Сайт обновится через минуту-две.",
  unpublished: "Снято с публикации. Сайт обновится через минуту-две.",
  deleted: "Удалено.",
  rebuilt: "Сайт пересобран. Он обновится через минуту-две.",
};

function listPage(items, flash) {
  const rows = items
    .sort((a, b) => (b.updated || 0) - (a.updated || 0))
    .map(
      (a) => `<div class="card">
  <h2>${esc(a.title)}${a.published ? '<span class="badge pub">на сайте</span>' : '<span class="badge">черновик</span>'}${a.published && a.dirty ? '<span class="badge dirty">есть неопубликованные правки</span>' : ""}</h2>
  <div class="muted">${esc(a.desc)}</div>
  <div class="row">
    <a class="btn" href="/admin/edit?slug=${encodeURIComponent(a.slug)}">Редактировать</a>
    <a class="btn" href="/preview/articles/${encodeURIComponent(a.slug)}.html" target="_blank">Предпросмотр</a>
  </div>
</div>`
    )
    .join("\n");
  return adminLayout(
    "Статьи",
    `<h1>${SITE}: админка</h1>
<div class="top">
  <a class="btn gold" href="/admin/edit">Новая статья</a>
  <a class="btn" href="/preview/" target="_blank">Предпросмотр всего сайта</a>
  <form method="post" action="/admin/rebuild"><button>Пересобрать сайт</button></form>
  <form method="post" action="/logout"><button>Выйти</button></form>
</div>
${rows || '<p class="muted">Статей пока нет.</p>'}`,
    { flash }
  );
}

function editPage(a, { flash, err } = {}) {
  const isNew = !a.slug;
  const slugField = isNew
    ? `<label>Адрес страницы (латиницей, можно оставить пустым: возьмётся из названия)</label><input type="text" name="slug" value="">`
    : `<input type="hidden" name="slug" value="${esc(a.slug)}"><p class="muted">Адрес: articles/${esc(a.slug)}.html</p>`;
  const actions = isNew
    ? ""
    : `<div class="row">
  <a class="btn" href="/preview/articles/${encodeURIComponent(a.slug)}.html" target="_blank">Предпросмотр статьи</a>
  <a class="btn" href="/preview/" target="_blank">Предпросмотр всего сайта</a>
</div>
<div class="row" style="margin-top:22px">
  ${
    a.published
      ? `<form method="post" action="/admin/publish"><input type="hidden" name="slug" value="${esc(a.slug)}"><button class="gold">${a.dirty ? "Опубликовать правки" : "Опубликовать заново"}</button></form>
  <form method="post" action="/admin/unpublish"><input type="hidden" name="slug" value="${esc(a.slug)}"><button>Снять с публикации</button></form>`
      : `<form method="post" action="/admin/publish"><input type="hidden" name="slug" value="${esc(a.slug)}"><button class="gold">Опубликовать</button></form>`
  }
  <form method="post" action="/admin/delete" onsubmit="return confirm('Удалить статью насовсем?')"><input type="hidden" name="slug" value="${esc(a.slug)}"><button class="danger">Удалить</button></form>
</div>`;
  return adminLayout(
    isNew ? "Новая статья" : a.title,
    `<p><a href="/admin">← К списку</a></p>
<h1>${isNew ? "Новая статья" : esc(a.title)}${!isNew && a.published ? '<span class="badge pub">на сайте</span>' : ""}${!isNew && a.published && a.dirty ? '<span class="badge dirty">есть неопубликованные правки</span>' : ""}</h1>
<form method="post" action="/admin/save">
  ${slugField}
  <label>Название</label><input type="text" name="title" value="${esc(a.title)}" required>
  <label>Короткое описание (его видно в поиске)</label><input type="text" name="desc" value="${esc(a.desc)}">
  <label>Текст. Абзацы разделяй пустой строкой. Строка, начинающаяся с «## », станет подзаголовком.</label>
  <textarea name="body">${esc(a.body)}</textarea>
  <div class="row"><button class="gold">Сохранить</button></div>
</form>
${actions}`,
    { flash, err }
  );
}

function loginPage(err) {
  return adminLayout(
    "Вход",
    `<h1>${SITE}: вход</h1>
<form method="post" action="/login">
  <label>Пароль</label><input type="password" name="password" autofocus required>
  <div class="row"><button class="gold">Войти</button></div>
</form>`,
    { err }
  );
}

// ---------- обработчик ----------

const baseHeaders = { "X-Robots-Tag": "noindex", "Cache-Control": "no-store" };

function html(body, status = 200, extra = {}) {
  return new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...baseHeaders, ...extra } });
}

function redirect(to, extra = {}) {
  return new Response(null, { status: 302, headers: { Location: to, ...baseHeaders, ...extra } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;

    if (!env.BLOG) return html(adminLayout("Настройка", "", { err: "Не подключено хранилище KV с именем BLOG (Settings → Bindings)." }), 500);

    if (req.method === "POST") {
      const origin = req.headers.get("Origin");
      if (origin && origin !== url.origin) return html("Запрос с чужого адреса.", 403);
    }

    // вход и выход
    if (path === "/login") {
      if (req.method === "POST") {
        const ip = req.headers.get("CF-Connecting-IP") || "unknown";
        const rlKey = "rl:" + ip;
        const tries = Number((await env.BLOG.get(rlKey)) || 0);
        if (tries >= 5) return html(loginPage("Слишком много попыток. Подожди десять минут."), 429);
        const form = await req.formData();
        if (await passwordOk(env, String(form.get("password") || ""))) {
          await env.BLOG.delete(rlKey);
          const cookie = `s=${await makeSession(env)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`;
          return redirect("/admin", { "Set-Cookie": cookie });
        }
        await env.BLOG.put(rlKey, String(tries + 1), { expirationTtl: 600 });
        return html(loginPage("Неверный пароль."), 401);
      }
      return html(loginPage());
    }
    if (path === "/logout" && req.method === "POST") {
      return redirect("/login", { "Set-Cookie": "s=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0" });
    }
    if (path === "/") return redirect("/admin");

    // всё остальное только после входа
    if (!(await hasSession(req, env))) return redirect("/login");

    try {
      await ensureSeeded(env);

      // предпросмотр всего сайта: как будто опубликовано всё
      if (path.startsWith("/preview")) {
        const all = (await loadAll(env)).sort((a, b) => (b.updated || 0) - (a.updated || 0));
        if (path === "/preview" ) return redirect("/preview/");
        if (path === "/preview/" || path === "/preview/index.html") return html(renderHomePage(all, { preview: true }));
        if (path === "/preview/style.css") return new Response(SITE_CSS, { headers: { "Content-Type": "text/css; charset=utf-8", ...baseHeaders } });
        const m = path.match(/^\/preview\/articles\/([a-z0-9-]+)\.html$/);
        if (m) {
          const a = all.find((x) => x.slug === m[1]);
          if (a) return html(renderArticlePage(a, { preview: true }));
        }
        return html("Нет такой страницы.", 404);
      }

      if (path === "/admin" && req.method === "GET") {
        return html(listPage(await loadAll(env), FLASH[url.searchParams.get("msg")]));
      }

      if (path === "/admin/edit" && req.method === "GET") {
        const slug = url.searchParams.get("slug");
        if (!slug) return html(editPage({ title: "", desc: "", body: "" }));
        const a = await getArticle(env, slug);
        if (!a) return html("Нет такой статьи.", 404);
        return html(editPage(a, { flash: FLASH[url.searchParams.get("msg")] }));
      }

      if (req.method !== "POST") return html("Нет такой страницы.", 404);
      const form = await req.formData();
      const field = (k) => String(form.get(k) ?? "");

      if (path === "/admin/save") {
        const title = field("title").trim();
        const desc = field("desc").trim();
        const body = field("body").replace(/\r\n/g, "\n");
        let slug = field("slug").trim().toLowerCase();
        const existing = slug ? await getArticle(env, slug) : null;
        if (!title) return html(editPage({ slug: existing ? slug : "", title, desc, body }, { err: "Название не может быть пустым." }), 400);
        if (!existing) {
          slug = slug || slugify(title);
          if (!SLUG_RE.test(slug)) return html(editPage({ slug: "", title, desc, body }, { err: "Адрес: только латинские буквы, цифры и дефисы." }), 400);
          let n = 2;
          const base = slug;
          while (await getArticle(env, slug)) slug = `${base}-${n++}`;
        }
        const a = {
          ...(existing || { published: false, pubAt: 0 }),
          slug,
          title,
          desc,
          body,
          updated: Date.now(),
        };
        a.dirty = Boolean(existing && existing.published);
        await putArticle(env, a);
        return redirect(`/admin/edit?slug=${encodeURIComponent(slug)}&msg=saved`);
      }

      const slug = field("slug");
      const a = await getArticle(env, slug);

      if (path === "/admin/publish") {
        if (!a) return html("Нет такой статьи.", 404);
        requireGithub(env);
        const first = !a.published;
        const next = { ...a, published: true, dirty: false, pubAt: first ? Date.now() : a.pubAt };
        await putArticle(env, next);
        try {
          await ghPut(env, `articles/${slug}.html`, renderArticlePage(next), `Опубликована статья: ${a.title}`);
          await syncSiteFiles(env, `Обновлена главная: ${a.title}`);
        } catch (e) {
          await putArticle(env, a); // откат статуса, если GitHub отказал
          throw e;
        }
        return redirect(`/admin/edit?slug=${encodeURIComponent(slug)}&msg=published`);
      }

      if (path === "/admin/unpublish") {
        if (!a) return html("Нет такой статьи.", 404);
        requireGithub(env);
        const next = { ...a, published: false, dirty: false };
        await putArticle(env, next);
        try {
          await ghDelete(env, `articles/${slug}.html`, `Снята с публикации: ${a.title}`);
          await syncSiteFiles(env, `Обновлена главная: снята ${a.title}`);
        } catch (e) {
          await putArticle(env, a);
          throw e;
        }
        return redirect(`/admin/edit?slug=${encodeURIComponent(slug)}&msg=unpublished`);
      }

      if (path === "/admin/delete") {
        if (!a) return redirect("/admin");
        if (a.published) {
          requireGithub(env);
          await ghDelete(env, `articles/${slug}.html`, `Удалена статья: ${a.title}`);
          await env.BLOG.delete("a:" + slug);
          await syncSiteFiles(env, `Обновлена главная: удалена ${a.title}`);
        } else {
          await env.BLOG.delete("a:" + slug);
        }
        return redirect("/admin?msg=deleted");
      }

      if (path === "/admin/rebuild") {
        requireGithub(env);
        for (const p of await publishedList(env)) {
          await ghPut(env, `articles/${p.slug}.html`, renderArticlePage(p), `Пересборка: ${p.title}`);
        }
        await syncSiteFiles(env, "Пересборка сайта");
        return redirect("/admin?msg=rebuilt");
      }

      return html("Нет такой страницы.", 404);
    } catch (e) {
      return html(adminLayout("Ошибка", `<p><a href="/admin">← К списку</a></p><h1>Не получилось</h1>`, { err: e.message }), 502);
    }
  },
};
