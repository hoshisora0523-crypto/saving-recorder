(() => {
  "use strict";

  const STORAGE_KEY = "saving_app_records_v1";
  const PREFS_STORAGE_KEY = "saving_app_prefs_v1";
  const INITIAL_HISTORY_LIMIT = 30;

  const DEFAULT_TIERS = {
    light: { label: "軽食・昼", price: 400 },
    standard: { label: "ふつう", price: 600 },
    hearty: { label: "しっかり・夜", price: 900 }
  };

  let records = loadRecords();
  let prefs = loadPrefs();
  let lastAddedId = null;
  let chartRangeMonths = 6;
  let selectedChartMonthKey = null;
  let showAllHistory = false;
  let pendingImportRecords = null;
  let toastTimer = null;
  let deferredInstallPrompt = null;

  // DOM 要素
  const totalAmountEl = document.getElementById("totalAmount");
  const monthAmountEl = document.getElementById("monthAmount");
  const totalCountEl = document.getElementById("totalCount");
  const monthCountEl = document.getElementById("monthCount");
  const monthLabelEl = document.getElementById("monthLabel");
  const undoBtn = document.getElementById("undoBtn");

  const memberBadgeText = document.getElementById("memberBadgeText");
  const installAppBtn = document.getElementById("installAppBtn");

  const cookingFormulaHint = document.getElementById("cookingFormulaHint");
  const tierPriceLight = document.getElementById("tierPriceLight");
  const tierPriceStandard = document.getElementById("tierPriceStandard");
  const tierPriceHearty = document.getElementById("tierPriceHearty");
  const recordCookingBtn = document.getElementById("recordCookingBtn");

  const customForm = document.getElementById("customForm");
  const customAmountInput = document.getElementById("customAmountInput");
  const customMemoInput = document.getElementById("customMemoInput");
  const presetTagButtons = document.querySelectorAll(".tag-chip");

  const chartDetailEl = document.getElementById("chartDetail");
  const monthlyChartEl = document.getElementById("monthlyChart");

  const historyListEl = document.getElementById("historyList");
  const historyMoreWrap = document.getElementById("historyMoreWrap");
  const showMoreBtn = document.getElementById("showMoreBtn");

  const settingsModal = document.getElementById("settingsModal");
  const memberNameInput = document.getElementById("memberNameInput");
  const settingLightInput = document.getElementById("settingLightInput");
  const settingStandardInput = document.getElementById("settingStandardInput");
  const settingHeartyInput = document.getElementById("settingHeartyInput");

  const importFileInput = document.getElementById("importFileInput");
  const importModal = document.getElementById("importModal");
  const importSummaryText = document.getElementById("importSummaryText");

  const toastEl = document.getElementById("toast");

  // --- ストレージ読み書き ---

  function loadRecords() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => item && typeof item === "object" && Number.isFinite(Number(item.amount)));
    } catch (err) {
      console.error("Failed to load records:", err);
      return [];
    }
  }

  function loadPrefs() {
    const defaults = {
      servings: 1,
      tier: "standard",
      memberName: "",
      tierPrices: {
        light: DEFAULT_TIERS.light.price,
        standard: DEFAULT_TIERS.standard.price,
        hearty: DEFAULT_TIERS.hearty.price
      }
    };
    try {
      const raw = localStorage.getItem(PREFS_STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      const servings = Number.isInteger(parsed.servings) && parsed.servings >= 1 && parsed.servings <= 6
        ? parsed.servings
        : defaults.servings;
      const tier = DEFAULT_TIERS[parsed.tier] ? parsed.tier : defaults.tier;
      const memberName = typeof parsed.memberName === "string" ? parsed.memberName.trim().slice(0, 16) : "";
      const tp = parsed.tierPrices || {};
      return {
        servings,
        tier,
        memberName,
        tierPrices: {
          light: normalizePositiveInt(tp.light, DEFAULT_TIERS.light.price),
          standard: normalizePositiveInt(tp.standard, DEFAULT_TIERS.standard.price),
          hearty: normalizePositiveInt(tp.hearty, DEFAULT_TIERS.hearty.price)
        }
      };
    } catch {
      return defaults;
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch (err) {
      console.error("Failed to save prefs:", err);
    }
  }

  function normalizePositiveInt(val, fallback) {
    const num = Math.round(Number(val));
    return Number.isFinite(num) && num >= 50 ? num : fallback;
  }

  // --- ユーティリティ ---

  function generateId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function toFiniteNumber(value, fallback) {
    if (value === null || value === undefined || value === "") return fallback;
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
  }

  function getMonthKeyFromDate(dateObj) {
    if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) {
      return "";
    }
    return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, "0")}`;
  }

  function getCurrentMonthKey() {
    return getMonthKeyFromDate(new Date());
  }

  function formatYen(num) {
    return "¥" + Math.round(Number(num || 0)).toLocaleString("ja-JP");
  }

  function formatCompactYen(num) {
    const val = Math.round(Number(num || 0));
    if (val === 0) return "";
    if (val >= 10000) {
      const man = val / 10000;
      return `${man >= 10 ? Math.round(man) : man.toFixed(1).replace(/\.0$/, "")}万`;
    }
    return `¥${val.toLocaleString("ja-JP")}`;
  }

  function formatDateLabel(isoStr) {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return "-";
    const nowYear = new Date().getFullYear();
    const yearPrefix = d.getFullYear() !== nowYear ? `${d.getFullYear()}/` : "";
    const mm = d.getMonth() + 1;
    const dd = d.getDate();
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return `${yearPrefix}${mm}/${dd} ${hh}:${min}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove("show");
      toastTimer = null;
    }, 2400);
  }

  function pulseSummary() {
    totalAmountEl.classList.remove("pop");
    monthAmountEl.classList.remove("pop");
    void totalAmountEl.offsetWidth;
    totalAmountEl.classList.add("pop");
    monthAmountEl.classList.add("pop");
    setTimeout(() => {
      totalAmountEl.classList.remove("pop");
      monthAmountEl.classList.remove("pop");
    }, 220);
  }

  function saveRecords({ animateSummary = false } = {}) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    } catch (err) {
      console.error("Failed to save records:", err);
      showToast("保存に失敗しました（ストレージ容量を確認してください）");
    }
    render();
    if (animateSummary) pulseSummary();
  }

  // --- 自炊プリセットUI更新 ---

  function syncPrefsUI() {
    memberBadgeText.textContent = prefs.memberName ? `設定（${prefs.memberName}）` : "設定";

    tierPriceLight.textContent = `${formatYen(prefs.tierPrices.light)}/人`;
    tierPriceStandard.textContent = `${formatYen(prefs.tierPrices.standard)}/人`;
    tierPriceHearty.textContent = `${formatYen(prefs.tierPrices.hearty)}/人`;

    document.querySelectorAll(".serving-chip").forEach((chip) => {
      const active = Number(chip.dataset.val) === prefs.servings;
      chip.classList.toggle("active", active);
      chip.setAttribute("aria-checked", String(active));
    });

    document.querySelectorAll(".tier-chip").forEach((chip) => {
      const active = chip.dataset.tier === prefs.tier;
      chip.classList.toggle("active", active);
      chip.setAttribute("aria-checked", String(active));
    });

    const unitPrice = prefs.tierPrices[prefs.tier];
    const total = prefs.servings * unitPrice;
    cookingFormulaHint.textContent = `${prefs.servings}人 × ${formatYen(unitPrice)}`;
    recordCookingBtn.textContent = `自炊を記録する（${prefs.servings}人分・+${formatYen(total)}）`;
  }

  // --- メイン描画 ---

  function render() {
    const now = new Date();
    const currentMonthKey = getMonthKeyFromDate(now);
    monthLabelEl.textContent = `${now.getMonth() + 1}月の節約額`;

    let total = 0;
    let monthTotal = 0;
    let monthCount = 0;

    for (const r of records) {
      const amount = Number(r.amount) || 0;
      total += amount;
      const recMonthKey = getMonthKeyFromDate(new Date(r.date));
      if (recMonthKey === currentMonthKey) {
        monthTotal += amount;
        monthCount += 1;
      }
    }

    totalAmountEl.textContent = formatYen(total);
    monthAmountEl.textContent = formatYen(monthTotal);
    totalCountEl.textContent = `${records.length.toLocaleString("ja-JP")}件の記録`;
    monthCountEl.textContent = `今月 ${monthCount.toLocaleString("ja-JP")}件`;
    undoBtn.disabled = records.length === 0;

    renderMonthlyChart(currentMonthKey);
    renderHistory();
  }

  // --- 月別推移グラフ描画 ---

  function buildMonthlyBuckets(monthsCount) {
    const now = new Date();
    const bucketMap = new Map();
    const buckets = [];

    for (let i = monthsCount - 1; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = getMonthKeyFromDate(d);
      const bucket = {
        key,
        year: d.getFullYear(),
        month: d.getMonth() + 1,
        label: `${d.getMonth() + 1}月`,
        total: 0,
        count: 0
      };
      buckets.push(bucket);
      bucketMap.set(key, bucket);
    }

    for (const r of records) {
      const key = getMonthKeyFromDate(new Date(r.date));
      const target = bucketMap.get(key);
      if (target) {
        target.total += Number(r.amount) || 0;
        target.count += 1;
      }
    }

    return buckets;
  }

  function renderMonthlyChart(currentMonthKey) {
    const buckets = buildMonthlyBuckets(chartRangeMonths);
    const maxTotal = Math.max(...buckets.map((b) => b.total), 0);

    if (!selectedChartMonthKey || !buckets.some((b) => b.key === selectedChartMonthKey)) {
      selectedChartMonthKey = currentMonthKey;
    }

    const activeBucket = buckets.find((b) => b.key === selectedChartMonthKey) || buckets[buckets.length - 1];
    const currentTag = activeBucket.key === currentMonthKey ? "（今月）" : "";
    chartDetailEl.innerHTML = `
      <span>${activeBucket.year}年${activeBucket.month}月${currentTag}</span>
      <strong>${formatYen(activeBucket.total)}（${activeBucket.count}件）</strong>
    `;

    const isDense = chartRangeMonths >= 12;
    const denseClass = isDense ? " dense" : "";
    const colsStyle = `grid-template-columns: repeat(${buckets.length}, minmax(0, 1fr));`;

    const barsHtml = buckets
      .map((b) => {
        const heightPct = maxTotal > 0 ? Math.max(b.total > 0 ? 8 : 0, Math.round((b.total / maxTotal) * 100)) : 0;
        const classes = ["chart-col"];
        if (b.key === currentMonthKey) classes.push("current");
        if (b.key === selectedChartMonthKey) classes.push("selected");
        if (b.total === 0) classes.push("zero");

        const valLabel = isDense ? "" : formatCompactYen(b.total);
        return `
          <button
            type="button"
            class="${classes.join(" ")}"
            data-month-key="${b.key}"
            aria-label="${b.year}年${b.month}月 ${formatYen(b.total)} ${b.count}件"
          >
            ${valLabel ? `<span class="chart-col-val">${escapeHtml(valLabel)}</span>` : ""}
            <span class="chart-bar-track">
              <span class="chart-bar" style="height: ${heightPct}%;"></span>
            </span>
          </button>
        `;
      })
      .join("");

    const labelsHtml = buckets
      .map((b) => {
        const classes = ["chart-month-label"];
        if (b.key === currentMonthKey) classes.push("current");
        if (b.key === selectedChartMonthKey) classes.push("selected");
        return `<button type="button" class="${classes.join(" ")}" data-month-key="${b.key}">${b.label}</button>`;
      })
      .join("");

    monthlyChartEl.innerHTML = `
      <div class="chart-bars${denseClass}" style="${colsStyle}">${barsHtml}</div>
      <div class="chart-labels${denseClass}" style="${colsStyle}">${labelsHtml}</div>
    `;
  }

  monthlyChartEl.addEventListener("click", (e) => {
    const target = e.target.closest("[data-month-key]");
    if (!target) return;
    selectedChartMonthKey = target.dataset.monthKey;
    renderMonthlyChart(getCurrentMonthKey());
  });

  document.querySelectorAll(".range-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const months = Number(btn.dataset.months);
      if (!months || months === chartRangeMonths) return;
      chartRangeMonths = months;
      document.querySelectorAll(".range-btn").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      });
      renderMonthlyChart(getCurrentMonthKey());
    });
  });

  // --- 履歴描画 ---

  function formatRecordTitle(rec) {
    const baseLabel = rec.label || "節約記録";
    if (rec.servings && !baseLabel.includes("人分")) {
      return `${baseLabel}（${rec.servings}人分）`;
    }
    return baseLabel;
  }

  function renderHistory() {
    historyListEl.innerHTML = "";

    if (records.length === 0) {
      historyListEl.innerHTML = `<li class="history-empty">まだ記録がありません。上のボタンから節約を記録しましょう。</li>`;
      historyMoreWrap.hidden = true;
      return;
    }

    const sorted = records
      .map((rec, idx) => ({ rec, idx, ts: new Date(rec.date).getTime() || 0 }))
      .sort((a, b) => (b.ts !== a.ts ? b.ts - a.ts : b.idx - a.idx))
      .map((entry) => entry.rec);

    const visibleList = showAllHistory ? sorted : sorted.slice(0, INITIAL_HISTORY_LIMIT);

    const fragment = document.createDocumentFragment();
    for (const r of visibleList) {
      const li = document.createElement("li");
      li.className = "history-item";
      const memberHtml = r.member ? `<span class="member-pill">${escapeHtml(r.member)}</span>` : "";
      li.innerHTML = `
        <div class="history-meta">
          <span class="history-title">${escapeHtml(formatRecordTitle(r))}</span>
          <div class="history-sub-row">
            <span class="history-date">${escapeHtml(formatDateLabel(r.date))}</span>
            ${memberHtml}
          </div>
        </div>
        <div class="history-right">
          <span class="history-amount">+${formatYen(r.amount)}</span>
          <button type="button" class="del-btn" title="この記録を削除" aria-label="記録を削除" data-id="${escapeHtml(r.id)}">✕</button>
        </div>
      `;
      fragment.appendChild(li);
    }
    historyListEl.appendChild(fragment);

    if (sorted.length > INITIAL_HISTORY_LIMIT) {
      historyMoreWrap.hidden = false;
      showMoreBtn.textContent = showAllHistory
        ? `最新${INITIAL_HISTORY_LIMIT}件のみ表示`
        : `すべての記録を表示（全${sorted.length}件）`;
    } else {
      historyMoreWrap.hidden = true;
    }
  }

  historyListEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".del-btn");
    if (!btn) return;
    const id = btn.dataset.id;
    const beforeLen = records.length;
    records = records.filter((item) => item.id !== id);
    if (records.length !== beforeLen) {
      if (lastAddedId === id) lastAddedId = null;
      saveRecords();
      showToast("記録を削除しました");
    }
  });

  showMoreBtn.addEventListener("click", () => {
    showAllHistory = !showAllHistory;
    renderHistory();
  });

  // --- 記録追加 & Undo ---

  function addRecord(amount, label, type, extra = {}) {
    const newRecord = {
      id: generateId(),
      date: new Date().toISOString(),
      amount: Math.max(0, Math.round(Number(amount) || 0)),
      label,
      type,
      ...extra
    };
    if (prefs.memberName) {
      newRecord.member = prefs.memberName;
    }
    records.push(newRecord);
    lastAddedId = newRecord.id;
    selectedChartMonthKey = getCurrentMonthKey();
    saveRecords({ animateSummary: true });
    return newRecord;
  }

  // 1. クイックボタン
  document.querySelectorAll(".quick-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const amount = Number(btn.dataset.amount);
      addRecord(amount, `クイック節約（${amount.toLocaleString("ja-JP")}円）`, "button");
      showToast(`+${formatYen(amount)} を記録しました`);
    });
  });

  undoBtn.addEventListener("click", () => {
    if (records.length === 0) {
      showToast("取り消す記録がありません");
      return;
    }

    let removed = null;
    if (lastAddedId) {
      const idx = records.findIndex((item) => item.id === lastAddedId);
      if (idx !== -1) {
        [removed] = records.splice(idx, 1);
      }
      lastAddedId = null;
    }
    if (!removed) {
      removed = records.pop();
    }

    saveRecords();
    showToast(`「${formatRecordTitle(removed)}」を取り消しました`);
  });

  // 2. 自炊で外食比較（ワンタップ）
  document.querySelectorAll(".serving-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      prefs.servings = Number(chip.dataset.val);
      savePrefs();
      syncPrefsUI();
    });
  });

  document.querySelectorAll(".tier-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const tier = chip.dataset.tier;
      if (!DEFAULT_TIERS[tier]) return;
      prefs.tier = tier;
      savePrefs();
      syncPrefsUI();
    });
  });

  recordCookingBtn.addEventListener("click", () => {
    const unitPrice = prefs.tierPrices[prefs.tier];
    const totalSaved = prefs.servings * unitPrice;
    const tierLabel = DEFAULT_TIERS[prefs.tier].label;
    addRecord(totalSaved, `自炊・${tierLabel}（${prefs.servings}人分）`, "home_cooking", {
      servings: prefs.servings,
      unitPrice
    });
    showToast(`自炊 ${prefs.servings}人分（+${formatYen(totalSaved)}）を記録しました`);
  });

  // 3. 自由金額・メモ入力
  presetTagButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.tag || "";
      const suggested = btn.dataset.suggested || "";
      customMemoInput.value = tag;
      if (suggested && !customAmountInput.value) {
        customAmountInput.value = suggested;
      }
      presetTagButtons.forEach((b) => b.classList.toggle("selected", b === btn));
      customAmountInput.focus();
    });
  });

  customMemoInput.addEventListener("input", () => {
    const val = customMemoInput.value.trim();
    presetTagButtons.forEach((b) => b.classList.toggle("selected", b.dataset.tag === val));
  });

  customForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const amount = Math.round(toFiniteNumber(customAmountInput.value, NaN));
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast("1円以上の金額を入力してください");
      customAmountInput.focus();
      return;
    }
    const memo = customMemoInput.value.trim() || "節約メモ";
    addRecord(amount, memo, "custom");
    showToast(`「${memo}」+${formatYen(amount)} を記録しました`);
    customAmountInput.value = "";
    customMemoInput.value = "";
    presetTagButtons.forEach((b) => b.classList.remove("selected"));
  });

  // --- 設定モーダル ---

  function openSettingsModal() {
    memberNameInput.value = prefs.memberName;
    settingLightInput.value = String(prefs.tierPrices.light);
    settingStandardInput.value = String(prefs.tierPrices.standard);
    settingHeartyInput.value = String(prefs.tierPrices.hearty);
    settingsModal.hidden = false;
  }

  function closeSettingsModal() {
    settingsModal.hidden = true;
  }

  document.getElementById("openSettingsBtn").addEventListener("click", openSettingsModal);
  document.getElementById("closeSettingsBtn").addEventListener("click", closeSettingsModal);

  document.getElementById("saveSettingsBtn").addEventListener("click", () => {
    prefs.memberName = memberNameInput.value.trim().slice(0, 16);
    prefs.tierPrices.light = normalizePositiveInt(settingLightInput.value, DEFAULT_TIERS.light.price);
    prefs.tierPrices.standard = normalizePositiveInt(settingStandardInput.value, DEFAULT_TIERS.standard.price);
    prefs.tierPrices.hearty = normalizePositiveInt(settingHeartyInput.value, DEFAULT_TIERS.hearty.price);
    savePrefs();
    syncPrefsUI();
    closeSettingsModal();
    showToast("設定を保存しました");
  });

  settingsModal.addEventListener("click", (e) => {
    if (e.target === settingsModal) closeSettingsModal();
  });

  // --- JSON エクスポート & インポート（家族共有・復元） ---

  document.getElementById("exportBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(records, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeMember = prefs.memberName ? `-${prefs.memberName.replace(/[\\/:*?"<>|\s]+/g, "_")}` : "";
    a.href = url;
    a.download = `saving-records-${getCurrentMonthKey()}${safeMember}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`${records.length}件の記録を書き出しました`);
  });

  function normalizeImportedRecords(parsed) {
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : null;
    if (!list) return null;

    const normalized = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const amount = toFiniteNumber(item.amount, NaN);
      if (!Number.isFinite(amount) || amount < 0) continue;

      const parsedDate = item.date ? new Date(item.date) : null;
      if (!parsedDate || Number.isNaN(parsedDate.getTime())) continue;

      const rec = {
        id: item.id ? String(item.id) : generateId(),
        date: parsedDate.toISOString(),
        amount: Math.round(amount),
        label: item.label ? String(item.label) : "節約記録",
        type: item.type ? String(item.type) : "imported"
      };
      if (Number.isInteger(Number(item.servings)) && Number(item.servings) > 0) {
        rec.servings = Number(item.servings);
      }
      if (typeof item.member === "string" && item.member.trim()) {
        rec.member = item.member.trim().slice(0, 16);
      }
      normalized.push(rec);
    }

    return normalized;
  }

  function closeImportModal() {
    importModal.hidden = true;
    pendingImportRecords = null;
  }

  document.getElementById("importBtn").addEventListener("click", () => {
    importFileInput.click();
  });

  importFileInput.addEventListener("change", (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        const normalized = normalizeImportedRecords(parsed);
        if (!normalized || normalized.length === 0) {
          showToast("読み込める有効な節約データが見つかりませんでした");
          return;
        }
        pendingImportRecords = normalized;
        const importTotal = normalized.reduce((sum, r) => sum + r.amount, 0);
        importSummaryText.textContent =
          `${normalized.length}件（合計 ${formatYen(importTotal)}）の記録を読み込みました。取り込み方法を選んでください。`;
        importModal.hidden = false;
      } catch (err) {
        console.error(err);
        showToast("JSONファイルの形式が正しくありません");
      }
    };
    reader.onerror = () => {
      showToast("ファイルの読み込みに失敗しました");
    };
    reader.readAsText(file);
  });

  document.getElementById("importMergeBtn").addEventListener("click", () => {
    if (!pendingImportRecords) return;
    const existingIds = new Set(records.map((r) => r.id));
    const toAdd = pendingImportRecords.filter((r) => !existingIds.has(r.id));
    records = [...records, ...toAdd];
    lastAddedId = null;
    closeImportModal();
    saveRecords({ animateSummary: toAdd.length > 0 });
    showToast(toAdd.length > 0 ? `${toAdd.length}件の記録を追加しました` : "すべて登録済みの記録でした");
  });

  document.getElementById("importReplaceBtn").addEventListener("click", () => {
    if (!pendingImportRecords) return;
    const count = pendingImportRecords.length;
    records = [...pendingImportRecords];
    lastAddedId = null;
    closeImportModal();
    saveRecords({ animateSummary: true });
    showToast(`${count}件の記録で置き換えました`);
  });

  document.getElementById("cancelImportBtn").addEventListener("click", closeImportModal);
  importModal.addEventListener("click", (e) => {
    if (e.target === importModal) closeImportModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!settingsModal.hidden) closeSettingsModal();
      if (!importModal.hidden) closeImportModal();
    }
  });

  // --- PWA: Service Worker 登録 & インストールプロンプト ---

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch((err) => {
        console.warn("Service Worker registration skipped/failed:", err);
      });
    });
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installAppBtn.hidden = false;
  });

  installAppBtn.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installAppBtn.hidden = true;
    if (choice.outcome === "accepted") {
      showToast("ホーム画面に追加されました");
    }
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installAppBtn.hidden = true;
  });

  // --- 初期描画 ---
  syncPrefsUI();
  render();
})();
