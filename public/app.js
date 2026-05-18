const QUICK_SETTINGS_KEY = "upperQuickSettingsV2";
const DEFAULT_QUICK_SETTINGS = {
  multipliers: [2, 4, 8],
  percents: [35, 50, 75]
};

const state = {
  user: null,
  skins: [],
  inventory: [],
  history: [],
  globalHistory: [],
  profile: null,
  profiles: [],
  config: {},
  selectedItemId: null,
  selectedTargetId: null,
  selectedProfileId: null,
  selectedSellIds: new Set(),
  pendingBuyIds: new Set(),
  shopFilters: {
    category: "",
    rarity: "",
    minPrice: "",
    maxPrice: "",
    affordableOnly: false
  },
  activeTab: "upgrader",
  quickSettings: loadQuickSettings(),
  animationSpeed: localStorage.getItem("upgradeSpeed") || "fast",
  isRolling: false,
  wheelRotation: 0,
  admin: null,
  audioContext: null,
  spinAudio: null,
  spinSource: null,
  spinGain: null,
  spinSoundTimer: null,
  spinRateFrame: null,
  toastTimer: null
};

const SPIN_SOUND_URL = "/assets/audio/upgrade-spin.m4a?v=1";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

document.addEventListener("DOMContentLoaded", () => {
  bindUi();
  refreshState();
});

function bindUi() {
  $("#authForm").addEventListener("submit", handleAuth);
  $$(".logout-trigger").forEach((button) => button.addEventListener("click", logout));
  $("#refreshButton").addEventListener("click", refreshState);
  $("#topUpButton").addEventListener("click", topUpBalance);
  $("#upgradeButton").addEventListener("click", upgrade);
  $("#skinSearch").addEventListener("input", render);
  $("#sellSelectedButton").addEventListener("click", () => sellMany(false));
  $("#sellAllButton").addEventListener("click", () => sellMany(true));
  $("#clearSelectionButton").addEventListener("click", clearSellSelection);
  $("#shopCategoryFilter").addEventListener("change", updateShopFilters);
  $("#shopRarityFilter").addEventListener("change", updateShopFilters);
  $("#shopMinPrice").addEventListener("input", updateShopFilters);
  $("#shopMaxPrice").addEventListener("input", updateShopFilters);
  $("#shopAffordableOnly").addEventListener("change", updateShopFilters);
  $("#resetShopFilters").addEventListener("click", resetShopFilters);

  $$(".rail-button[data-tab], .dock-tab").forEach((button) => {
    button.addEventListener("click", () => selectTab(button.dataset.tab));
  });

  $("#quickRow").addEventListener("click", handleQuickRowClick);
  $("#quickSettingsForm").addEventListener("submit", saveQuickSettings);
  $("#quickSettingsClose").addEventListener("click", closeQuickSettings);
  $("#quickSettingsCancel").addEventListener("click", closeQuickSettings);
  $("#quickDefaultsButton").addEventListener("click", resetQuickSettings);
  $("#quickSettingsModal").addEventListener("click", (event) => {
    if (event.target?.id === "quickSettingsModal") closeQuickSettings();
  });
  $$(".speed-button").forEach((button) => {
    button.addEventListener("click", () => setAnimationSpeed(button.dataset.speed));
  });

  $("#inventoryGrid").addEventListener("click", handleInventoryClick);
  $("#sideInventory").addEventListener("click", handleInventoryClick);
  $("#shopGrid").addEventListener("click", handleShopClick);
  $("#configForm").addEventListener("submit", saveConfig);
  $("#userForm").addEventListener("submit", saveUser);
  $("#tweakForm").addEventListener("submit", saveTweak);
  $("#tweakClearButton").addEventListener("click", clearTweak);
  $("#skinForm").addEventListener("submit", saveSkin);
  $("#promoForm").addEventListener("submit", savePromo);
  $("#userForm select[name='userId']").addEventListener("change", fillSelectedUser);
  $("#tweakForm select[name='userId']").addEventListener("change", fillSelectedTweak);
  $("#skinForm select[name='id']").addEventListener("change", fillSelectedSkin);

  document.addEventListener("submit", (event) => {
    if (event.target?.id === "promoApplyForm") applyPromo(event);
  });
  document.addEventListener("change", (event) => {
    if (event.target?.id === "profileUserSelect") {
      state.selectedProfileId = event.target.value;
      renderProfile();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeQuickSettings();
  });
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Ошибка запроса");
  }
  return data;
}

async function refreshState() {
  try {
    const data = await request("/api/me");
    applyState(data);
  } catch (error) {
    showToast(error.message);
  }
}

function applyState(data) {
  state.user = data.user || null;
  state.skins = data.skins || [];
  state.inventory = data.inventory || [];
  state.history = data.history || [];
  state.globalHistory = data.globalHistory || [];
  state.profile = data.profile || null;
  state.profiles = data.profiles || [];
  state.config = data.config || {};
  state.selectedSellIds = new Set([...state.selectedSellIds].filter((id) => state.inventory.some((item) => item.id === id)));

  if (!state.inventory.some((item) => item.id === state.selectedItemId)) {
    state.selectedItemId = state.inventory[0]?.id || null;
  }
  if (!state.skins.some((skin) => skin.id === state.selectedTargetId)) {
    state.selectedTargetId = pickDefaultTarget()?.id || state.skins[0]?.id || null;
  }
  if (!state.profiles.some((profile) => profile.userId === state.selectedProfileId)) {
    state.selectedProfileId = state.profile?.userId || state.profiles[0]?.userId || null;
  }

  render();
}

async function handleAuth(event) {
  event.preventDefault();
  const submitter = event.submitter;
  const mode = submitter?.dataset.auth || "login";
  const form = new FormData(event.currentTarget);
  try {
    const data = await request(`/api/${mode}`, {
      method: "POST",
      body: JSON.stringify({
        username: form.get("username"),
        password: form.get("password")
      })
    });
    applyState(data);
    showToast(mode === "register" ? "Аккаунт создан, начислено 100 ₽" : "Вход выполнен");
  } catch (error) {
    showToast(error.message);
  }
}

async function logout() {
  try {
    await request("/api/logout", { method: "POST", body: "{}" });
    state.user = null;
    state.inventory = [];
    state.history = [];
    state.profile = null;
    state.profiles = [];
    state.selectedItemId = null;
    state.selectedTargetId = null;
    state.selectedProfileId = null;
    render();
  } catch (error) {
    showToast(error.message);
  }
}

function selectTab(tab) {
  if (tab === "admin" && state.user?.role !== "admin") {
    showToast("Админка доступна только администратору");
    return;
  }
  state.activeTab = tab;
  $$(".rail-button[data-tab], .dock-tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.tab === tab);
  });
  $$(".dock-view").forEach((view) => view.classList.remove("active"));
  const map = {
    upgrader: "#inventoryView",
    shop: "#shopView",
    profile: "#profileView",
    history: "#historyView",
    admin: "#adminView"
  };
  $(map[tab] || "#inventoryView").classList.add("active");
  if (tab === "admin") loadAdmin();
}

function render() {
  document.body.classList.toggle("is-admin", state.user?.role === "admin");
  document.body.classList.toggle("is-rolling", state.isRolling);
  $("#authModal").classList.toggle("hidden", Boolean(state.user));
  $("#topBalance").textContent = money(state.user?.balance || 0);
  $("#userPill").textContent = state.user ? `${playerName(state.user)} · ${state.user.role}` : "guest";
  $("#edgeStat").textContent = `${state.config.houseEdge ?? 5}%`;

  const inventoryValue = state.inventory.reduce((sum, item) => sum + Number(item.skin?.price || 0), 0);
  $("#inventoryValue").textContent = money(inventoryValue);

  renderSlots();
  renderInventory();
  renderShopFilterOptions();
  renderShop();
  renderProfile();
  renderHistory();
  renderQuickButtons();
  renderSpeedButtons();
  updateChance();
}

function renderSlots() {
  const sourceItem = selectedItem();
  const targetSkin = selectedTarget();
  $("#sourceSlot").innerHTML = slotMarkup(
    "Выберите ваш скин",
    "Предмет будет списан при попытке",
    sourceItem?.skin,
    sourceItem ? "Ваш предмет" : "Нет предмета"
  );
  $("#targetSlot").innerHTML = slotMarkup(
    "Выберите скин для апгрейда",
    "Цель должна быть дороже",
    targetSkin,
    targetSkin ? "Цель апгрейда" : "Нет цели"
  );
}

function slotMarkup(caption, sub, skin, emptyText) {
  if (!skin) {
    return `
      <div class="selector-caption">${escapeHtml(caption)}</div>
      <div class="selector-sub">${escapeHtml(sub)}</div>
      <div class="empty-weapon">${escapeHtml(emptyText)}</div>
    `;
  }
  return `
    <div class="selector-caption">${escapeHtml(caption)}</div>
    <div class="selector-sub">${escapeHtml(sub)}</div>
    <img class="slot-image" src="${skin.image}" alt="${escapeHtml(skin.name)}" />
    <div class="slot-meta">
      <div>
        <b>${escapeHtml(skin.name)}</b>
        <span>${escapeHtml(skin.rarity)} · ${escapeHtml(skin.category)}</span>
      </div>
      <div class="slot-price">${money(skin.price)}</div>
    </div>
  `;
}

function renderInventory() {
  const query = searchQuery();
  const filtered = state.inventory.filter((item) => skinMatches(item.skin, query));
  $("#selectionSummary").textContent = `Выбрано: ${state.selectedSellIds.size}`;
  const markup = filtered.length
    ? filtered.map((item) => inventoryCard(item)).join("")
    : `<div class="empty-state">Инвентарь пуст. Купи первый скин в магазине.</div>`;
  $("#inventoryGrid").innerHTML = markup;
  $("#sideInventory").innerHTML = filtered.length
    ? filtered.slice(0, 28).map((item) => inventoryCard(item, true)).join("")
    : `<div class="empty-state">Пусто</div>`;
}

function renderShopFilterOptions() {
  const categoryValue = $("#shopCategoryFilter").value || state.shopFilters.category;
  const rarityValue = $("#shopRarityFilter").value || state.shopFilters.rarity;
  const categories = [...new Set(state.skins.map((skin) => skin.category).filter(Boolean))].sort();
  const rarities = [...new Set(state.skins.map((skin) => skin.rarity).filter(Boolean))];

  $("#shopCategoryFilter").innerHTML =
    `<option value="">Все типы</option>` +
    categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("");
  $("#shopRarityFilter").innerHTML =
    `<option value="">Все редкости</option>` +
    rarities.map((rarity) => `<option value="${escapeHtml(rarity)}">${escapeHtml(rarity)}</option>`).join("");
  $("#shopCategoryFilter").value = categories.includes(categoryValue) ? categoryValue : "";
  $("#shopRarityFilter").value = rarities.includes(rarityValue) ? rarityValue : "";
}

function renderShop() {
  const query = searchQuery();
  const minPrice = Number(state.shopFilters.minPrice || 0);
  const maxPrice = Number(state.shopFilters.maxPrice || 0);
  const filtered = state.skins.filter((skin) => {
    if (!skinMatches(skin, query)) return false;
    if (state.shopFilters.category && skin.category !== state.shopFilters.category) return false;
    if (state.shopFilters.rarity && skin.rarity !== state.shopFilters.rarity) return false;
    if (minPrice && skin.price < minPrice) return false;
    if (maxPrice && skin.price > maxPrice) return false;
    if (state.shopFilters.affordableOnly && Number(state.user?.balance || 0) < skin.price) return false;
    return true;
  });
  $("#shopGrid").innerHTML = filtered.length
    ? filtered.map((skin) => shopCard(skin)).join("")
    : `<div class="empty-state">Ничего не найдено</div>`;
}

function renderHistory() {
  $("#historyList").innerHTML = state.history.length
    ? state.history.map(historyRow).join("")
    : `<div class="empty-state">История появится после покупки, продажи или апгрейда.</div>`;
  $("#globalHistoryList").innerHTML = state.globalHistory.length
    ? state.globalHistory.map(historyRow).join("")
    : `<div class="empty-state">Общая история апгрейдов пока пустая.</div>`;
}

function renderProfile() {
  const profile = state.profile;
  if (!profile) {
    $("#profileView").innerHTML = `<div class="empty-state">Войдите через Steam, чтобы увидеть профиль.</div>`;
    return;
  }

  const avatar = profile.avatar
    ? `<img class="profile-avatar" src="${profile.avatar}" alt="${escapeHtml(profile.displayName)}" />`
    : `<div class="profile-avatar profile-avatar-fallback">⌃</div>`;
  const bestWin = profile.bestWin
    ? `${escapeHtml(profile.bestWin.name)} · ${money(profile.bestWin.price)}`
    : "Пока нет";

  $("#profileView").innerHTML = `
    <div class="profile-layout">
      <section class="profile-head">
        ${avatar}
        <div>
          <h3>${escapeHtml(profile.displayName || playerName(state.user))}</h3>
          <span>С нами с ${new Date(profile.joinedAt).toLocaleDateString("ru-RU")}</span>
        </div>
      </section>
      <section class="profile-stats">
        ${profileStat("Баланс", money(profile.balance))}
        ${profileStat("Инвентарь", `${profile.inventoryCount} шт. · ${money(profile.inventoryValue)}`)}
        ${profileStat("Апгрейды", `${profile.totalUpgrades}`)}
        ${profileStat("Победы", `${profile.wins} · ${profile.winRate.toFixed(2)}%`)}
        ${profileStat("Поражения", `${profile.losses}`)}
        ${profileStat("Оборот", money(profile.wagered))}
        ${profileStat("Профит апгрейдов", money(profile.upgradeProfit))}
        ${profileStat("Куплено", money(profile.spent))}
        ${profileStat("Продано", money(profile.sold))}
        ${profileStat("Промокоды", `${profile.promoCount}`)}
        ${profileStat("Лучший апгрейд", bestWin)}
      </section>
      <section class="profile-history">
        <h3>Последние действия</h3>
        <div class="history-list">
          ${
            state.history.length
              ? state.history.slice(0, 8).map(historyRow).join("")
              : `<div class="empty-state">История пока пустая.</div>`
          }
        </div>
      </section>
    </div>
  `;
}

function profileStat(label, value) {
  return `
    <div class="profile-stat">
      <span>${escapeHtml(label)}</span>
      <b>${escapeHtml(value)}</b>
    </div>
  `;
}

function renderProfile() {
  const profiles = state.profiles.length ? state.profiles : [state.profile].filter(Boolean);
  const profile =
    profiles.find((candidate) => candidate.userId === state.selectedProfileId) ||
    profiles.find((candidate) => candidate.userId === state.profile?.userId) ||
    profiles[0];

  if (!profile) {
    $("#profileView").innerHTML = `<div class="empty-state">Войдите через Steam, чтобы увидеть профиль.</div>`;
    return;
  }

  const avatar = profile.avatar
    ? `<img class="profile-avatar" src="${profile.avatar}" alt="${escapeHtml(profile.displayName)}" />`
    : `<div class="profile-avatar profile-avatar-fallback">⌃</div>`;
  const bestWin = profile.bestWin
    ? `${escapeHtml(profile.bestWin.name)} · ${money(profile.bestWin.price)}`
    : "Пока нет";
  const profileOptions = profiles
    .map(
      (candidate) =>
        `<option value="${candidate.userId}" ${candidate.userId === profile.userId ? "selected" : ""}>${escapeHtml(candidate.displayName)} · ${candidate.role}</option>`
    )
    .join("");
  const ownHistory = profile.userId === state.profile?.userId;

  $("#profileView").innerHTML = `
    <div class="profile-layout">
      <section class="profile-head">
        ${avatar}
        <div>
          <h3>${escapeHtml(profile.displayName || playerName(state.user))}</h3>
          <span>С нами с ${new Date(profile.joinedAt).toLocaleDateString("ru-RU")}</span>
        </div>
        <select class="profile-select" id="profileUserSelect">${profileOptions}</select>
      </section>
      <section class="profile-promo">
        <h3>Промокод</h3>
        <form class="promo-inline profile-promo-form" id="promoApplyForm">
          <input id="promoCodeInput" name="code" placeholder="Промокод" />
          <button type="submit">Активировать</button>
        </form>
      </section>
      <section class="profile-stats">
        ${profileStat("Баланс", money(profile.balance))}
        ${profileStat("Инвентарь", `${profile.inventoryCount} шт. · ${money(profile.inventoryValue)}`)}
        ${profileStat("Апгрейды", `${profile.totalUpgrades}`)}
        ${profileStat("Победы", `${profile.wins} · ${profile.winRate.toFixed(2)}%`)}
        ${profileStat("Поражения", `${profile.losses}`)}
        ${profileStat("Оборот", money(profile.wagered))}
        ${profileStat("Профит апгрейдов", money(profile.upgradeProfit))}
        ${profileStat("Куплено", money(profile.spent))}
        ${profileStat("Продано", money(profile.sold))}
        ${profileStat("Промокоды", `${profile.promoCount}`)}
        ${profileStat("Лучший апгрейд", bestWin)}
      </section>
      <section class="profile-history">
        <h3>${ownHistory ? "Последние действия" : "Статистика игрока"}</h3>
        <div class="history-list">
          ${
            ownHistory && state.history.length
              ? state.history.slice(0, 8).map(historyRow).join("")
              : `<div class="empty-state">${ownHistory ? "История пока пустая." : "История действий видна только владельцу аккаунта."}</div>`
          }
        </div>
      </section>
    </div>
  `;
}

function inventoryCard(item, side = false) {
  const skin = item.skin;
  const selected = item.id === state.selectedItemId ? " selected" : "";
  const marked = state.selectedSellIds.has(item.id) ? " marked" : "";
  return `
    <article class="skin-card${selected}${marked}" data-item-id="${item.id}" style="--accent: ${skin.accent}">
      <div class="skin-price">${money(skin.price)}</div>
      <img class="skin-image" src="${skin.image}" alt="${escapeHtml(skin.name)}" />
      <div>
        <div class="skin-rarity">${escapeHtml(skin.rarity)}</div>
        <div class="skin-name">${escapeHtml(skin.name)}</div>
        ${
          side
            ? ""
            : `<div class="skin-actions">
                <button data-action="select" data-item-id="${item.id}">Выбрать</button>
                <button data-action="mark" data-item-id="${item.id}">${state.selectedSellIds.has(item.id) ? "Снять" : "Отметить"}</button>
                <button data-action="sell" data-item-id="${item.id}">Продать</button>
              </div>`
        }
      </div>
    </article>
  `;
}

function shopCard(skin) {
  const selected = skin.id === state.selectedTargetId ? " selected" : "";
  const affordable = Number(state.user?.balance || 0) >= skin.price;
  const pending = state.pendingBuyIds.has(skin.id);
  const canBuy = affordable && !pending;
  const buyLabel = pending ? "..." : affordable ? "Купить" : "Не хватает";
  const buyTitle = affordable ? "Купить скин" : "Недостаточно баланса";
  return `
    <article class="skin-card${selected}" data-skin-id="${skin.id}" style="--accent: ${skin.accent}">
      <div class="skin-price">${money(skin.price)}</div>
      <img class="skin-image" src="${skin.image}" alt="${escapeHtml(skin.name)}" />
      <div>
        <div class="skin-rarity">${escapeHtml(skin.rarity)}</div>
        <div class="skin-name">${escapeHtml(skin.name)}</div>
        <div class="skin-actions">
          <button data-action="target" data-skin-id="${skin.id}">Цель</button>
          <button data-action="buy" data-skin-id="${skin.id}" title="${buyTitle}" ${canBuy ? "" : "disabled"}>${buyLabel}</button>
        </div>
      </div>
    </article>
  `;
}

function historyRow(row) {
  const status = row.type === "purchase" ? "BUY" : row.type === "sale" ? "SELL" : row.type === "promo" ? "PROMO" : row.success ? "WIN" : "LOSE";
  const className = row.success ? "status-win" : "status-lose";
  const title = row.type === "sale" ? row.sourceName : `${row.sourceName} → ${row.targetName}`;
  const actor = row.userName ? `${row.userName} · ` : "";
  return `
    <div class="history-row">
      <b class="${className}">${status}</b>
      <div>
        <b>${escapeHtml(title)}</b><br />
        <span>${escapeHtml(actor)}${new Date(row.createdAt).toLocaleString("ru-RU")}</span>
      </div>
      <span>${Number(row.chance || 0).toFixed(2)}%</span>
      <span>${money(row.targetPrice || 0)}</span>
    </div>
  `;
}

function handleInventoryClick(event) {
  const actionButton = event.target.closest("button[data-action]");
  const card = event.target.closest("[data-item-id]");
  const itemId = actionButton?.dataset.itemId || card?.dataset.itemId;
  if (!itemId) return;
  if (actionButton?.dataset.action === "sell") {
    sellItem(itemId);
    return;
  }
  if (actionButton?.dataset.action === "mark") {
    toggleSellSelection(itemId);
    return;
  }
  state.selectedItemId = itemId;
  const nextTarget = pickDefaultTarget();
  if (nextTarget) state.selectedTargetId = nextTarget.id;
  render();
}

function handleShopClick(event) {
  const actionButton = event.target.closest("button[data-action]");
  const card = event.target.closest("[data-skin-id]");
  const skinId = actionButton?.dataset.skinId || card?.dataset.skinId;
  if (!skinId) return;
  if (actionButton?.dataset.action === "buy") {
    buySkin(skinId);
    return;
  }
  state.selectedTargetId = skinId;
  render();
}

async function buySkin(skinId) {
  if (state.pendingBuyIds.has(skinId)) return;
  state.pendingBuyIds.add(skinId);
  renderShop();
  try {
    const data = await request("/api/shop/buy", {
      method: "POST",
      body: JSON.stringify({ skinId })
    });
    applyState(data);
    const bought = state.skins.find((skin) => skin.id === skinId);
    playSound("buy");
    triggerEffect("buy");
    showToast(`Куплено: ${bought?.name || "скин"}`);
  } catch (error) {
    showToast(error.message);
  } finally {
    state.pendingBuyIds.delete(skinId);
    renderShop();
  }
}

async function topUpBalance() {
  try {
    const data = await request("/api/balance/top-up", {
      method: "POST",
      body: "{}"
    });
    applyState(data);
    playSound("promo");
    triggerEffect("buy");
    showToast(`Баланс пополнен на ${money(data.topUpAmount || state.config.startBalance || 100)}`);
  } catch (error) {
    showToast(error.message);
  }
}

async function sellItem(itemId) {
  try {
    const item = state.inventory.find((candidate) => candidate.id === itemId);
    const data = await request("/api/inventory/sell", {
      method: "POST",
      body: JSON.stringify({ itemId })
    });
    applyState(data);
    playSound("sell");
    triggerEffect("buy");
    showToast(`Продано: ${item?.skin?.name || "предмет"}`);
  } catch (error) {
    showToast(error.message);
  }
}

function toggleSellSelection(itemId) {
  if (state.selectedSellIds.has(itemId)) {
    state.selectedSellIds.delete(itemId);
  } else {
    state.selectedSellIds.add(itemId);
  }
  renderInventory();
}

function clearSellSelection() {
  state.selectedSellIds.clear();
  renderInventory();
}

async function sellMany(all) {
  try {
    const itemIds = [...state.selectedSellIds];
    if (!all && !itemIds.length) {
      showToast("Отметь предметы для продажи");
      return;
    }
    const data = await request("/api/inventory/sell-many", {
      method: "POST",
      body: JSON.stringify({ all, itemIds })
    });
    state.selectedSellIds.clear();
    applyState(data);
    playSound("sell");
    triggerEffect("buy");
    showToast(all ? "Инвентарь продан" : "Выбранные предметы проданы");
  } catch (error) {
    showToast(error.message);
  }
}

function updateShopFilters() {
  state.shopFilters = {
    category: $("#shopCategoryFilter").value,
    rarity: $("#shopRarityFilter").value,
    minPrice: $("#shopMinPrice").value,
    maxPrice: $("#shopMaxPrice").value,
    affordableOnly: $("#shopAffordableOnly").checked
  };
  renderShop();
}

function resetShopFilters() {
  state.shopFilters = {
    category: "",
    rarity: "",
    minPrice: "",
    maxPrice: "",
    affordableOnly: false
  };
  $("#shopCategoryFilter").value = "";
  $("#shopRarityFilter").value = "";
  $("#shopMinPrice").value = "";
  $("#shopMaxPrice").value = "";
  $("#shopAffordableOnly").checked = false;
  renderShop();
}

async function applyPromo(event) {
  event.preventDefault();
  const code = $("#promoCodeInput").value.trim();
  if (!code) {
    showToast("Введи промокод");
    return;
  }
  try {
    const data = await request("/api/promo/apply", {
      method: "POST",
      body: JSON.stringify({ code })
    });
    $("#promoCodeInput").value = "";
    applyState(data);
    playSound("promo");
    triggerEffect("buy");
    showToast("Промокод активирован");
  } catch (error) {
    playSound("lose");
    showToast(error.message);
  }
}

async function upgrade() {
  const item = selectedItem();
  const target = selectedTarget();
  if (state.isRolling) return;
  if (!item || !target) {
    showToast("Выбери предмет и цель апгрейда");
    return;
  }

  state.isRolling = true;
  render();
  $("#upgradeWheel").classList.add("spinning");
  $("#upgradeButton").disabled = true;
  try {
    const data = await request("/api/upgrade", {
      method: "POST",
      body: JSON.stringify({
        itemId: item.id,
        targetSkinId: target.id
      })
    });
    await playUpgradeSpin(data.result);
    state.selectedItemId = data.receivedItem?.id || null;
    applyState(data);
    const result = data.result;
    playSound(result.success ? "win" : "lose");
    triggerEffect(result.success ? "win" : "lose");
    showToast(
      result.success
        ? `Апгрейд успешен: ${result.targetName} · выпало ${result.roll.toFixed(2)}`
        : `Не повезло: выпало ${result.roll.toFixed(2)} при шансе ${result.chance.toFixed(2)}%`
    );
  } catch (error) {
    resetSpin();
    showToast(error.message);
  } finally {
    state.isRolling = false;
    document.body.classList.remove("is-rolling");
    $("#upgradeWheel").classList.remove("spinning");
    $("#upgradeButton").disabled = false;
  }
}

function setAnimationSpeed(speed) {
  if (!["fast", "slow"].includes(speed) || state.isRolling) return;
  state.animationSpeed = speed;
  localStorage.setItem("upgradeSpeed", speed);
  renderSpeedButtons();
  showToast(speed === "fast" ? "Скорость: быстро" : "Скорость: медленно");
}

function renderSpeedButtons() {
  $$(".speed-button").forEach((button) => {
    button.classList.toggle("active", button.dataset.speed === state.animationSpeed);
  });
}

function renderQuickButtons() {
  const row = $("#quickRow");
  if (!row) return;
  const multiplierButtons = state.quickSettings.multipliers
    .map(
      (value) =>
        `<button class="quick-preset" data-kind="multiplier" data-value="${value}" type="button">x${formatQuickNumber(value)}</button>`
    )
    .join("");
  const percentButtons = state.quickSettings.percents
    .map(
      (value) =>
        `<button class="quick-preset" data-kind="percent" data-value="${value}" type="button">${formatQuickNumber(value)}%</button>`
    )
    .join("");

  row.innerHTML = `
    ${multiplierButtons}
    ${percentButtons}
    <button class="quick-settings-button" data-action="quick-settings" type="button" title="Настройки быстрого подбора">⚙</button>
  `;
}

function handleQuickRowClick(event) {
  const button = event.target.closest("button");
  if (!button || state.isRolling) return;
  if (button.dataset.action === "quick-settings") {
    openQuickSettings();
    return;
  }

  const value = Number(button.dataset.value);
  if (!Number.isFinite(value) || value <= 0) return;
  chooseTargetByMultiplier(button.dataset.kind === "percent" ? value / 100 : value);
}

function openQuickSettings() {
  const form = $("#quickSettingsForm");
  state.quickSettings.multipliers.forEach((value, index) => {
    form.elements[`multiplier${index}`].value = formatInputNumber(value);
  });
  state.quickSettings.percents.forEach((value, index) => {
    form.elements[`percent${index}`].value = formatInputNumber(value);
  });
  $("#quickSettingsModal").classList.remove("hidden");
}

function closeQuickSettings() {
  $("#quickSettingsModal")?.classList.add("hidden");
}

function saveQuickSettings(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const nextSettings = sanitizeQuickSettings({
    multipliers: [0, 1, 2].map((index) => form.get(`multiplier${index}`)),
    percents: [0, 1, 2].map((index) => form.get(`percent${index}`))
  });

  state.quickSettings = nextSettings;
  localStorage.setItem(QUICK_SETTINGS_KEY, JSON.stringify(nextSettings));
  renderQuickButtons();
  closeQuickSettings();
  showToast("Быстрый подбор сохранён");
}

function resetQuickSettings() {
  state.quickSettings = sanitizeQuickSettings(DEFAULT_QUICK_SETTINGS);
  localStorage.setItem(QUICK_SETTINGS_KEY, JSON.stringify(state.quickSettings));
  renderQuickButtons();
  openQuickSettings();
  showToast("Вернул значения по умолчанию");
}

async function playUpgradeSpin(result) {
  const wheel = $("#upgradeWheel");
  const spinner = $("#wheelSpinner");
  const chance = Math.max(0, Math.min(95, Number(result.chance ?? calculatedChance())));
  const halfSuccessArc = Math.max(0.25, chance * 1.8);
  const speed = state.animationSpeed === "slow" ? "slow" : "fast";
  const duration = speed === "slow" ? 6200 : 1450;
  const turns = speed === "slow" ? randomInt(3, 4) : randomInt(4, 5);
  const currentRotation = Number(state.wheelRotation || 0);
  const currentMod = normalizeDegrees(currentRotation);
  const targetMod = result.success
    ? normalizeDegrees(randomFloat(-halfSuccessArc * 0.72, halfSuccessArc * 0.72))
    : pickLoseAngle(halfSuccessArc);
  const delta = normalizeDegrees(targetMod - currentMod);
  const finalRotation = currentRotation + turns * 360 + delta;

  playSpinSound(duration, spinner);
  await spinIndicatorTo(
    finalRotation,
    duration,
    speed === "slow" ? "cubic-bezier(0.42, 0, 0.12, 1)" : "cubic-bezier(0.08, 0.72, 0.04, 1)"
  );
  stopSpinSound();

  wheel.classList.toggle("spin-win", result.success);
  wheel.classList.toggle("spin-lose", !result.success);
  await sleep(speed === "slow" ? 620 : 380);
  wheel.classList.remove("spin-win", "spin-lose");
  resetSpin();
}

async function spinIndicatorTo(rotation, duration, easing) {
  const wheel = $("#upgradeWheel");
  const spinner = $("#wheelSpinner");
  state.wheelRotation = rotation;
  wheel.style.setProperty("--spin-duration", `${duration}ms`);
  wheel.style.setProperty("--spin-easing", easing);
  wheel.style.setProperty("--indicator-rotation", `${rotation}deg`);
  await waitForSpin(spinner, duration + 450);
}

function pickLoseAngle(halfSuccessArc) {
  const side = Math.random() > 0.5 ? 1 : -1;
  return normalizeDegrees(side * randomFloat(halfSuccessArc + 18, 178));
}

function resetSpin() {
  const wheel = $("#upgradeWheel");
  stopSpinSound();
  state.wheelRotation = 0;
  wheel.style.setProperty("--spin-duration", "0ms");
  wheel.style.setProperty("--spin-easing", "linear");
  wheel.style.setProperty("--indicator-rotation", "0deg");
}

function waitForSpin(spinner, timeout) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      spinner.removeEventListener("transitionend", finish);
      resolve();
    };
    spinner.addEventListener("transitionend", finish, { once: true });
    setTimeout(finish, timeout);
  });
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomFloat(min, max) {
  return Math.random() * (max - min) + min;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function readPresetNumber(value) {
  return Number(String(value ?? "").replace(",", "."));
}

function sanitizePresetList(values, defaults, min, max) {
  return defaults.map((fallback, index) => {
    const parsed = readPresetNumber(Array.isArray(values) ? values[index] : undefined);
    return round(clamp(Number.isFinite(parsed) && parsed > 0 ? parsed : fallback, min, max));
  });
}

function sanitizeQuickSettings(settings = {}) {
  return {
    multipliers: sanitizePresetList(settings.multipliers, DEFAULT_QUICK_SETTINGS.multipliers, 1.01, 100),
    percents: sanitizePresetList(settings.percents, DEFAULT_QUICK_SETTINGS.percents, 0.1, 95)
  };
}

function loadQuickSettings() {
  try {
    return sanitizeQuickSettings(JSON.parse(localStorage.getItem(QUICK_SETTINGS_KEY) || "{}"));
  } catch {
    return sanitizeQuickSettings(DEFAULT_QUICK_SETTINGS);
  }
}

function formatQuickNumber(value) {
  return Number(value).toLocaleString("ru-RU", {
    maximumFractionDigits: 2
  });
}

function formatInputNumber(value) {
  return String(Number(value).toFixed(2)).replace(/\.?0+$/, "");
}

function normalizeDegrees(degrees) {
  return ((degrees % 360) + 360) % 360;
}

function updateChance() {
  const chance = calculatedChance();
  const arc = chance * 3.6;
  $("#chanceText").textContent = `${chance.toFixed(2)}%`;
  $("#upgradeWheel").style.setProperty("--chance", String(chance));
  $("#upgradeWheel").style.setProperty("--success-start", `${180 - arc / 2}deg`);
  $("#upgradeWheel").style.setProperty("--success-quarter", `${arc * 0.25}deg`);
  $("#upgradeWheel").style.setProperty("--success-mid", `${arc * 0.5}deg`);
  $("#upgradeWheel").style.setProperty("--success-three-quarter", `${arc * 0.75}deg`);
  $("#upgradeWheel").style.setProperty("--success-arc", `${arc}deg`);
}

function calculatedChance() {
  const item = selectedItem();
  const target = selectedTarget();
  if (!item || !target || target.price <= item.skin.price) return 0;
  return Math.min(95, round((item.skin.price / target.price) * (100 - Number(state.config.houseEdge || 5))));
}

function chooseTargetByMultiplier(multiplier) {
  const item = selectedItem();
  if (!item) {
    showToast("Сначала выбери скин из инвентаря");
    return;
  }
  let targetPrice;
  if (multiplier > 1) {
    targetPrice = item.skin.price * multiplier;
  } else {
    targetPrice = (item.skin.price * (100 - Number(state.config.houseEdge || 5))) / (multiplier * 100);
  }
  const target = state.skins
    .filter((skin) => skin.price > item.skin.price)
    .sort((a, b) => Math.abs(a.price - targetPrice) - Math.abs(b.price - targetPrice))[0];
  if (target) {
    state.selectedTargetId = target.id;
    render();
  }
}

function pickDefaultTarget() {
  const item = selectedItem();
  if (!item) return state.skins[0] || null;
  return state.skins.find((skin) => skin.price > item.skin.price) || null;
}

async function loadAdmin() {
  if (state.user?.role !== "admin") return;
  try {
    state.admin = await request("/api/admin");
    renderAdmin();
  } catch (error) {
    showToast(error.message);
  }
}

function renderAdmin() {
  if (!state.admin) return;
  const configForm = $("#configForm");
  configForm.elements.startBalance.value = state.admin.config.startBalance ?? 100;
  configForm.elements.houseEdge.value = state.admin.config.houseEdge ?? 5;

  const userSelect = $("#userForm select[name='userId']");
  userSelect.innerHTML = state.admin.users
    .map((user) => `<option value="${user.id}">${escapeHtml(playerName(user))} · ${money(user.balance)}</option>`)
    .join("");
  fillSelectedUser();

  const tweakForm = $("#tweakForm");
  const selectedTweakUserId = tweakForm.elements.userId.value;
  const tweakUserSelect = $("#tweakForm select[name='userId']");
  tweakUserSelect.innerHTML = state.admin.users
    .map((user) => `<option value="${user.id}">${escapeHtml(playerName(user))} · ${user.role}</option>`)
    .join("");
  if (selectedTweakUserId && state.admin.users.some((user) => user.id === selectedTweakUserId)) {
    tweakUserSelect.value = selectedTweakUserId;
  }
  fillSelectedTweak();

  const skinSelect = $("#skinForm select[name='id']");
  skinSelect.innerHTML = state.admin.skins
    .map((skin) => `<option value="${skin.id}">${escapeHtml(skin.name)} · ${money(skin.price)}</option>`)
    .join("");
  fillSelectedSkin();

  const promoSkinSelect = $("#promoForm select[name='skinId']");
  promoSkinSelect.innerHTML = state.admin.skins
    .map((skin) => `<option value="${skin.id}">${escapeHtml(skin.name)} · ${money(skin.price)}</option>`)
    .join("");

  const skinRows = state.admin.skins
    .slice()
    .sort((a, b) => a.price - b.price)
    .map(
      (skin) => `
        <div class="admin-table-row">
          <b>${escapeHtml(skin.name)}</b>
          <span>${money(skin.price)}</span>
          <span>${escapeHtml(skin.rarity)}</span>
          <span>${skin.active === false ? "off" : "on"}</span>
        </div>
      `
    )
    .join("");
  const promoRows = (state.admin.promoCodes || [])
    .map(
      (promo) => `
        <div class="admin-table-row">
          <b>${escapeHtml(promo.code)}</b>
          <span>${promo.rewardType === "skin" ? "skin" : money(promo.amount || 0)}</span>
          <span>${promo.usedBy?.length || 0}/${promo.maxUses || 0}</span>
          <span>${promo.active === false ? "off" : "on"}</span>
        </div>
      `
    )
    .join("");
  const tweakRows = (state.admin.upgradeTweaks || [])
    .map(
      (tweak) => `
        <div class="admin-table-row tweak-row">
          <b>Подкрутка: ${escapeHtml(tweak.userName)}</b>
          <span>${escapeHtml(tweakModeLabel(tweak.mode, tweak.chance))}</span>
          <span>${Number(tweak.usesLeft || 0)}/${Number(tweak.usesTotal || 0)} раз</span>
          <span>${tweak.active === false ? "off" : "on"}</span>
        </div>
      `
    )
    .join("");
  $("#adminTable").innerHTML = tweakRows + skinRows + promoRows;
}

function fillSelectedUser() {
  if (!state.admin) return;
  const form = $("#userForm");
  const user = state.admin.users.find((candidate) => candidate.id === form.elements.userId.value) || state.admin.users[0];
  if (!user) return;
  form.elements.balance.value = user.balance;
  form.elements.role.value = user.role;
}

function fillSelectedTweak() {
  if (!state.admin) return;
  const form = $("#tweakForm");
  const userId = form.elements.userId.value;
  const tweak = activeTweakForUser(userId);
  form.elements.mode.value = tweak?.mode || "force_win";
  form.elements.chance.value = tweak?.chance ?? 95;
  form.elements.uses.value = Math.max(1, Number(tweak?.usesLeft || 1));
  form.elements.note.value = tweak?.note || "";
  $("#tweakStatus").textContent = tweak
    ? `Активна: ${tweakModeLabel(tweak.mode, tweak.chance)}, осталось ${tweak.usesLeft}/${tweak.usesTotal}`
    : "Нет активной подкрутки";
}

function activeTweakForUser(userId) {
  return (state.admin?.upgradeTweaks || []).find(
    (tweak) => tweak.userId === userId && tweak.active !== false && Number(tweak.usesLeft || 0) > 0
  ) || null;
}

function tweakModeLabel(mode, chance = 0) {
  if (mode === "force_win") return "Апгрейд в плюс";
  if (mode === "force_loss") return "Апгрейд в минус";
  if (mode === "chance_override") return `Шанс ${Number(chance || 0).toFixed(2)}%`;
  return "Подкрутка";
}

function fillSelectedSkin() {
  if (!state.admin) return;
  const form = $("#skinForm");
  const skin = state.admin.skins.find((candidate) => candidate.id === form.elements.id.value) || state.admin.skins[0];
  if (!skin) return;
  form.elements.name.value = skin.name;
  form.elements.price.value = skin.price;
  form.elements.rarity.value = skin.rarity;
  form.elements.category.value = skin.category;
  form.elements.active.value = String(skin.active !== false);
}

async function saveConfig(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    await request("/api/admin/config", {
      method: "POST",
      body: JSON.stringify({
        startBalance: Number(form.get("startBalance")),
        houseEdge: Number(form.get("houseEdge"))
      })
    });
    await refreshState();
    await loadAdmin();
    showToast("Экономика сохранена");
  } catch (error) {
    showToast(error.message);
  }
}

async function saveUser(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    await request("/api/admin/user", {
      method: "POST",
      body: JSON.stringify({
        userId: form.get("userId"),
        balance: Number(form.get("balance")),
        role: form.get("role")
      })
    });
    await refreshState();
    await loadAdmin();
    showToast("Пользователь обновлен");
  } catch (error) {
    showToast(error.message);
  }
}

async function saveTweak(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    await request("/api/admin/tweak", {
      method: "POST",
      body: JSON.stringify({
        userId: form.get("userId"),
        mode: form.get("mode"),
        chance: Number(form.get("chance")),
        uses: Number(form.get("uses")),
        note: form.get("note")
      })
    });
    await loadAdmin();
    playSound("promo");
    showToast("Подкрутка сохранена");
  } catch (error) {
    showToast(error.message);
  }
}

async function clearTweak() {
  const form = $("#tweakForm");
  try {
    await request("/api/admin/tweak", {
      method: "POST",
      body: JSON.stringify({
        userId: form.elements.userId.value,
        clear: true
      })
    });
    await loadAdmin();
    showToast("Подкрутка снята");
  } catch (error) {
    showToast(error.message);
  }
}

async function saveSkin(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    await request("/api/admin/skin", {
      method: "POST",
      body: JSON.stringify({
        id: form.get("id"),
        name: form.get("name"),
        price: Number(form.get("price")),
        rarity: form.get("rarity"),
        category: form.get("category"),
        active: form.get("active") === "true"
      })
    });
    await refreshState();
    await loadAdmin();
    showToast("Скин сохранен");
  } catch (error) {
    showToast(error.message);
  }
}

async function savePromo(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    await request("/api/admin/promo", {
      method: "POST",
      body: JSON.stringify({
        code: form.get("code"),
        rewardType: form.get("rewardType"),
        amount: Number(form.get("amount")),
        skinId: form.get("skinId"),
        maxUses: Number(form.get("maxUses")),
        active: true
      })
    });
    event.currentTarget.reset();
    await loadAdmin();
    playSound("promo");
    showToast("Промокод сохранён");
  } catch (error) {
    showToast(error.message);
  }
}

function selectedItem() {
  return state.inventory.find((item) => item.id === state.selectedItemId) || null;
}

function selectedTarget() {
  return state.skins.find((skin) => skin.id === state.selectedTargetId) || null;
}

function searchQuery() {
  return ($("#skinSearch").value || "").trim().toLowerCase();
}

function skinMatches(skin, query) {
  if (!query) return true;
  return [skin?.name, skin?.rarity, skin?.category].join(" ").toLowerCase().includes(query);
}

function money(value) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: Number(value) % 1 ? 2 : 0
  }).format(Number(value) || 0);
}

function playerName(user) {
  return user?.displayName || user?.username || "guest";
}

function round(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("show"), 3600);
}

function ensureAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  state.audioContext = state.audioContext || new AudioContextClass();
  if (state.audioContext.state === "suspended") {
    state.audioContext.resume().catch(() => {});
  }
  return state.audioContext;
}

function playSpinSound(duration = 1600, spinner = $("#wheelSpinner")) {
  try {
    const audio = state.spinAudio || new Audio(SPIN_SOUND_URL);
    state.spinAudio = audio;
    audio.pause();
    audio.currentTime = 0;
    audio.loop = true;
    audio.volume = 1;
    audio.playbackRate = state.animationSpeed === "slow" ? 0.7 : 1.6;
    if ("preservesPitch" in audio) audio.preservesPitch = true;
    if ("mozPreservesPitch" in audio) audio.mozPreservesPitch = true;
    if ("webkitPreservesPitch" in audio) audio.webkitPreservesPitch = true;

    const ctx = ensureAudioContext();
    if (ctx && !state.spinSource) {
      state.spinSource = ctx.createMediaElementSource(audio);
      state.spinGain = ctx.createGain();
      state.spinSource.connect(state.spinGain);
      state.spinGain.connect(ctx.destination);
    }
    if (state.spinGain) {
      state.spinGain.gain.setValueAtTime(2.35, ctx.currentTime);
    }

    audio.play().catch(() => {});
    trackSpinSoundSpeed(spinner, duration);
    clearTimeout(state.spinSoundTimer);
    state.spinSoundTimer = setTimeout(stopSpinSound, Math.max(300, duration - 60));
  } catch {
    // Spin sound is cosmetic; ignore browser audio restrictions.
  }
}

function trackSpinSoundSpeed(spinner, duration) {
  cancelAnimationFrame(state.spinRateFrame);
  const audio = state.spinAudio;
  if (!audio || !spinner) return;
  const start = performance.now();
  let lastTime = start;
  let lastAngle = readSpinnerAngle(spinner);
  let smoothedVelocity = 0;

  const tick = (now) => {
    const elapsed = now - start;
    const angle = readSpinnerAngle(spinner);
    const dt = Math.max(1, now - lastTime);
    const delta = Math.abs(shortestAngleDelta(angle, lastAngle));
    const velocity = (delta / dt) * 1000;

    smoothedVelocity = smoothedVelocity ? smoothedVelocity * 0.68 + velocity * 0.32 : velocity;
    audio.playbackRate = clamp(0.45 + smoothedVelocity / 720, 0.5, 2.35);

    lastAngle = angle;
    lastTime = now;
    if (elapsed < duration) {
      state.spinRateFrame = requestAnimationFrame(tick);
    }
  };

  state.spinRateFrame = requestAnimationFrame(tick);
}

function readSpinnerAngle(spinner) {
  const transform = getComputedStyle(spinner).transform;
  if (!transform || transform === "none") return 0;
  if (window.DOMMatrixReadOnly) {
    const matrix = new DOMMatrixReadOnly(transform);
    return Math.atan2(matrix.b, matrix.a) * (180 / Math.PI);
  }
  const values = transform.match(/matrix\(([^)]+)\)/)?.[1]?.split(",").map(Number);
  if (!values || values.length < 2) return 0;
  return Math.atan2(values[1], values[0]) * (180 / Math.PI);
}

function shortestAngleDelta(next, previous) {
  return ((next - previous + 540) % 360) - 180;
}

function stopSpinSound() {
  clearTimeout(state.spinSoundTimer);
  state.spinSoundTimer = null;
  cancelAnimationFrame(state.spinRateFrame);
  state.spinRateFrame = null;
  if (!state.spinAudio) return;
  state.spinAudio.pause();
  state.spinAudio.loop = false;
  state.spinAudio.playbackRate = 1;
  state.spinAudio.currentTime = 0;
}

function playSound(kind) {
  try {
    const ctx = ensureAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    const osc = ctx.createOscillator();
    const second = ctx.createOscillator();
    const settings = {
      buy: [420, 620, 0.09],
      sell: [320, 520, 0.08],
      promo: [520, 780, 0.12],
      win: [620, 980, 0.16],
      lose: [210, 120, 0.18]
    }[kind] || [360, 480, 0.08];

    osc.type = "triangle";
    second.type = "sine";
    osc.frequency.setValueAtTime(settings[0], now);
    second.frequency.setValueAtTime(settings[1], now + settings[2] * 0.35);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + settings[2]);
    osc.connect(gain);
    second.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    second.start(now + settings[2] * 0.22);
    osc.stop(now + settings[2]);
    second.stop(now + settings[2] + 0.03);
  } catch {
    // Sound is cosmetic; ignore browser audio restrictions.
  }
}

function triggerEffect(kind) {
  const className = `fx-${kind}`;
  document.body.classList.remove("fx-win", "fx-lose", "fx-buy");
  document.body.classList.add(className);
  setTimeout(() => document.body.classList.remove(className), 520);
}
