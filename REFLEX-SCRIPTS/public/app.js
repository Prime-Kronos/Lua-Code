const tg = window.Telegram && window.Telegram.WebApp;
if (tg) { tg.ready(); tg.expand(); }
const state = { categories: [], scripts: [], category: "all", query: "", favorites: new Set(), user: null };
const $ = (selector) => document.querySelector(selector);
const icons = { visual: "◈", interface: "▦", utility: "⌘", performance: "⚡", testing: "⌁" };
function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}
function toast(message) {
  const el = $("#toast"); el.textContent = message; el.classList.add("show");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove("show"), 2200);
}
function authHeaders() {
  return { "Content-Type": "application/json", "X-Telegram-Init-Data": tg ? tg.initData : "" };
}
function renderCategories() {
  const items = [{ slug:"all", title_ru:"Все" }].concat(state.categories);
  $("#categoryTabs").innerHTML = items.map((cat) =>
    '<button class="tab ' + (state.category === cat.slug ? "active" : "") + '" data-category="' + escapeHtml(cat.slug) + '">' + escapeHtml(cat.title_ru) + "</button>"
  ).join("");
}
function filteredScripts() {
  return state.scripts.filter((script) => {
    const categoryMatch = state.category === "all" || script.category_slug === state.category;
    const haystack = [script.title, script.description, script.game_name, script.category_title].join(" ").toLowerCase();
    return categoryMatch && haystack.includes(state.query.toLowerCase());
  });
}
function renderScripts() {
  const scripts = filteredScripts();
  $("#resultCount").textContent = scripts.length + " найдено";
  $("#scriptCount").textContent = state.scripts.length;
  $("#categoryCount").textContent = state.categories.length;
  if (!scripts.length) {
    $("#scriptGrid").innerHTML = '<div class="empty-state">Пока ничего не найдено.<br>Попробуй изменить запрос.</div>';
    return;
  }
  $("#scriptGrid").innerHTML = scripts.map((script) =>
    '<article class="script-card" data-id="' + escapeHtml(script.id) + '">' +
      '<div class="card-top"><div class="card-icon">' + (icons[script.category_slug] || "✦") + '</div>' +
      (script.is_verified ? '<span class="verified">✓ VERIFIED</span>' : "") + "</div>" +
      "<h3>" + escapeHtml(script.title) + "</h3><p>" + escapeHtml(script.description || "Описание пока не добавлено.") + "</p>" +
      '<div class="card-meta"><span class="chip">' + escapeHtml(script.category_title || "Инструмент") + "</span>" +
      '<span class="chip">' + escapeHtml(script.executor || "Delta") + "</span>" +
      (script.version ? '<span class="chip">v' + escapeHtml(script.version) + "</span>" : "") + "</div></article>"
  ).join("");
}
function openDetail(id) {
  const script = state.scripts.find((item) => String(item.id) === String(id));
  if (!script) return;
  $("#detailContent").innerHTML =
    '<span class="eyebrow">' + escapeHtml(script.category_title || "REFLEX TOOL") + "</span>" +
    "<h2>" + escapeHtml(script.title) + "</h2><p>" + escapeHtml(script.description || "Описание пока не добавлено.") + "</p>" +
    '<div class="card-meta"><span class="chip">Executor: ' + escapeHtml(script.executor || "Delta") + "</span>" +
    '<span class="chip">Version: ' + escapeHtml(script.version || "1.0") + "</span>" +
    '<span class="chip">' + escapeHtml(script.compatibility || "Delta") + "</span></div>" +
    '<div class="detail-actions"><button class="action-btn primary" id="favoriteButton">' +
    (state.favorites.has(String(id)) ? "♥ В избранном" : "♡ В избранное") + "</button>" +
    (script.source_url ? '<button class="action-btn" id="sourceButton">Источник ↗</button>' : "") + "</div>" +
    "<p>Публикуйте только материалы для собственных проектов и разрешённого тестирования.</p>";
  $("#favoriteButton").onclick = () => toggleFavorite(id);
  if (script.source_url) $("#sourceButton").onclick = () => tg && tg.openLink ? tg.openLink(script.source_url) : window.open(script.source_url, "_blank", "noopener");
  $("#detailDialog").showModal();
}
async function toggleFavorite(id) {
  if (!tg || !tg.initData) return toast("Открой библиотеку через Telegram.");
  try {
    const response = await fetch("/api/favorites/" + encodeURIComponent(id), { method:"POST", headers:authHeaders() });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Ошибка");
    const key = String(id);
    if (data.favorite) state.favorites.add(key); else state.favorites.delete(key);
    $("#favoriteButton").textContent = data.favorite ? "♥ В избранном" : "♡ В избранное";
    toast(data.favorite ? "Добавлено в избранное" : "Удалено из избранного");
  } catch (error) { toast(error.message); }
}
async function load() {
  try {
    const response = await fetch("/api/bootstrap");
    if (!response.ok) throw new Error("Не удалось загрузить библиотеку.");
    const data = await response.json();
    state.categories = data.categories || []; state.scripts = data.scripts || [];
    if (tg && tg.initData) {
      const meResponse = await fetch("/api/me", { headers:authHeaders() });
      if (meResponse.ok) {
        const me = await meResponse.json(); state.user = me.user;
        state.favorites = new Set((me.favorites || []).map(String));
        $("#profileButton").textContent = (me.user.first_name || "R").slice(0,1).toUpperCase();
      }
    }
    renderCategories(); renderScripts();
  } catch (error) {
    $("#scriptGrid").innerHTML = '<div class="empty-state">' + escapeHtml(error.message) + "<br>Проверь подключение к серверу.</div>";
  }
}
$("#categoryTabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-category]"); if (!button) return;
  state.category = button.dataset.category; renderCategories(); renderScripts();
});
$("#scriptGrid").addEventListener("click", (event) => {
  const card = event.target.closest("[data-id]"); if (card) openDetail(card.dataset.id);
});
$("#searchInput").addEventListener("input", (event) => { state.query = event.target.value.trim(); renderScripts(); });
$("#closeDialog").addEventListener("click", () => $("#detailDialog").close());
$("#detailDialog").addEventListener("click", (event) => { if (event.target === $("#detailDialog")) $("#detailDialog").close(); });
$("#profileButton").addEventListener("click", () => toast(state.user ? "Привет, " + state.user.first_name + "!" : "Открой Mini App через Telegram."));
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); $("#searchInput").focus(); }
});
load();