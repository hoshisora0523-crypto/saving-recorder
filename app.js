(() => {
  "use strict";

  const STORAGE_KEY = "saving_app_records_v1";
  const API_KEY_STORAGE = "saving_app_gemini_key";
  const MODEL_STORAGE = "saving_app_gemini_model";
  const DEFAULT_MODEL = "gemini-2.5-flash";
  const INITIAL_HISTORY_LIMIT = 30;
  const MAX_IMAGE_DIM = 1024;
  const JPEG_QUALITY = 0.82;

  let records = loadRecords();
  let selectedServings = 1;
  let currentImageBase64 = null;
  let currentImageMime = "image/jpeg";
  let lastAiAnalysis = null;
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
  const historyListEl = document.getElementById("historyList");
  const historyMoreWrap = document.getElementById("historyMoreWrap");
  const showMoreBtn = document.getElementById("showMoreBtn");

  const apiStatusDot = document.getElementById("apiStatusDot");
  const currentModelBadge = document.getElementById("currentModelBadge");
  const installAppBtn = document.getElementById("installAppBtn");

  const cameraInput = document.getElementById("cameraInput");
  const galleryInput = document.getElementById("galleryInput");
  const previewArea = document.getElementById("previewArea");
  const previewImg = document.getElementById("previewImg");
  const clearPhotoBtn = document.getElementById("clearPhotoBtn");
  const analyzeBtn = document.getElementById("analyzeBtn");

  const aiResultEl = document.getElementById("aiResult");
  const resDishNameEl = document.getElementById("resDishName");
  const resHomeCostEl = document.getElementById("resHomeCost");
  const resOutCostEl = document.getElementById("resOutCost");
  const resSavedEl = document.getElementById("resSaved");
  const resReasonEl = document.getElementById("resReason");
  const editableSavedInput = document.getElementById("editableSavedInput");
  const saveAiResultBtn = document.getElementById("saveAiResultBtn");

  const chartDetailEl = document.getElementById("chartDetail");
  const monthlyChartEl = document.getElementById("monthlyChart");

  const settingsModal = document.getElementById("settingsModal");
  const apiKeyInput = document.getElementById("apiKeyInput");
  const toggleApiKeyBtn = document.getElementById("toggleApiKeyBtn");
  const modelSelect = document.getElementById("modelSelect");

  const importFileInput = document.getElementById("importFileInput");
  const importModal = document.getElementById("importModal");
  const importSummaryText = document.getElementById("importSummaryText");

  const toastEl = document.getElementById("toast");

  // --- ユーティリティ ---

  function loadRecords() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => item && typeof item === "object" && Number.isFinite(Number(item.amount)));
    } catch (err) {
      console.error("Failed to load records from localStorage:", err);
      return [];
    }
  }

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

  function formatCompactYen(num, isDense) {
    const val = Math.round(Number(num || 0));
    if (val === 0) return "";
    if (val >= 10000) {
      const man = val / 10000;
      return `${man >= 10 ? Math.round(man) : man.toFixed(1).replace(/\.0$/, "")}万`;
    }
    if (isDense && val >= 1000) {
      const k = val / 1000;
      return `${k.toFixed(1).replace(/\.0$/, "")}k`;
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

  function updateApiStatusUI() {
    const hasKey = Boolean((localStorage.getItem(API_KEY_STORAGE) || "").trim());
    const model = localStorage.getItem(MODEL_STORAGE) || DEFAULT_MODEL;
    apiStatusDot.classList.toggle("configured", hasKey);
    apiStatusDot.title = hasKey ? "APIキー設定済み" : "APIキー未設定";
    currentModelBadge.textContent = model;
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

        const valLabel = isDense ? "" : formatCompactYen(b.total, false);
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
      historyListEl.innerHTML = `<li class="history-empty">まだ記録がありません。ボタンまたは料理写真から記録を始めましょう。</li>`;
      historyMoreWrap.hidden = true;
      return;
    }

    // 日時の新しい順（同一時刻の場合は後に追加したものを上）
    const sorted = records
      .map((rec, idx) => ({ rec, idx, ts: new Date(rec.date).getTime() || 0 }))
      .sort((a, b) => (b.ts !== a.ts ? b.ts - a.ts : b.idx - a.idx))
      .map((entry) => entry.rec);

    const visibleList = showAllHistory ? sorted : sorted.slice(0, INITIAL_HISTORY_LIMIT);

    const fragment = document.createDocumentFragment();
    for (const r of visibleList) {
      const li = document.createElement("li");
      li.className = "history-item";
      li.innerHTML = `
        <div class="history-meta">
          <span class="history-title">${escapeHtml(formatRecordTitle(r))}</span>
          <span class="history-date">${escapeHtml(formatDateLabel(r.date))}</span>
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
    records.push(newRecord);
    lastAddedId = newRecord.id;
    selectedChartMonthKey = getCurrentMonthKey();
    saveRecords({ animateSummary: true });
    return newRecord;
  }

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

  // --- 料理写真 AI 外食比較 ---

  document.querySelectorAll(".serving-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll(".serving-chip").forEach((c) => {
        const active = c === chip;
        c.classList.toggle("active", active);
        c.setAttribute("aria-checked", String(active));
      });
      selectedServings = Number(chip.dataset.val);
    });
  });

  function resetPhotoState() {
    currentImageBase64 = null;
    lastAiAnalysis = null;
    previewImg.removeAttribute("src");
    previewArea.hidden = true;
    aiResultEl.hidden = true;
    cameraInput.value = "";
    galleryInput.value = "";
  }

  function handleImageFile(file) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast("画像ファイルを選択してください");
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM) {
          if (w > h) {
            h = Math.round((h * MAX_IMAGE_DIM) / w);
            w = MAX_IMAGE_DIM;
          } else {
            w = Math.round((w * MAX_IMAGE_DIM) / h);
            h = MAX_IMAGE_DIM;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);

        const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
        currentImageBase64 = dataUrl.split(",")[1];
        currentImageMime = "image/jpeg";
        lastAiAnalysis = null;

        previewImg.src = dataUrl;
        previewArea.hidden = false;
        aiResultEl.hidden = true;
      };
      img.onerror = () => {
        showToast("画像の読み込みに失敗しました");
      };
      img.src = e.target.result;
    };
    reader.onerror = () => {
      showToast("ファイルの読み込みに失敗しました");
    };
    reader.readAsDataURL(file);
  }

  cameraInput.addEventListener("change", (e) => {
    handleImageFile(e.target.files[0]);
    e.target.value = "";
  });

  galleryInput.addEventListener("change", (e) => {
    handleImageFile(e.target.files[0]);
    e.target.value = "";
  });

  clearPhotoBtn.addEventListener("click", resetPhotoState);

  function parseJsonResponse(rawText) {
    const cleaned = String(rawText || "{}")
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "");
    return JSON.parse(cleaned);
  }

  analyzeBtn.addEventListener("click", async () => {
    const apiKey = (localStorage.getItem(API_KEY_STORAGE) || "").trim();
    const model = localStorage.getItem(MODEL_STORAGE) || DEFAULT_MODEL;

    if (!apiKey) {
      showToast("先に右上の「API設定」からキーを入力してください");
      openSettingsModal();
      return;
    }
    if (!currentImageBase64) return;

    analyzeBtn.disabled = true;
    analyzeBtn.textContent = "AIが料理と相場を計算中...";

    const prompt = `
あなたは日本の家庭料理・外食相場のアドバイザーです。
添付された料理写真を見て、これを「${selectedServings}人分」として用意した場合のコストと、日本の一般的な外食店で同等の食事をした場合の価格を比較してください。

必ず以下のJSON形式のみで出力してください（Markdownのコードブロックは不要です）。
{
  "dish_name": "料理名",
  "home_cost_total": ${selectedServings}人分の自炊・購入推定金額（数値のみ、日本円）,
  "eating_out_total": ${selectedServings}人分の外食相場金額（数値のみ、日本円）,
  "saved_amount": eating_out_total から home_cost_total を引いた節約額（数値のみ、マイナスの場合は0）,
  "reason": "1人あたりの単価根拠と差額の簡潔な説明（80文字以内）"
}
`.trim();

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  {
                    inline_data: {
                      mime_type: currentImageMime,
                      data: currentImageBase64
                    }
                  }
                ]
              }
            ],
            generationConfig: {
              responseMimeType: "application/json"
            }
          })
        }
      );

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`APIエラー (${res.status}): ${errText.slice(0, 200)}`);
      }

      const data = await res.json();
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      const parsed = parseJsonResponse(rawText);

      const homeCost = Math.max(0, Math.round(toFiniteNumber(parsed.home_cost_total, 0)));
      const outCost = Math.max(0, Math.round(toFiniteNumber(parsed.eating_out_total, 0)));
      const fallbackSaved = Math.max(0, outCost - homeCost);
      const saved = Math.max(0, Math.round(toFiniteNumber(parsed.saved_amount, fallbackSaved)));

      lastAiAnalysis = {
        dishName: String(parsed.dish_name || "料理").trim() || "料理",
        servings: selectedServings,
        homeCost,
        outCost,
        saved
      };

      resDishNameEl.textContent = `${lastAiAnalysis.dishName}（${selectedServings}人分）`;
      resHomeCostEl.textContent = formatYen(homeCost);
      resOutCostEl.textContent = formatYen(outCost);
      resSavedEl.textContent = formatYen(saved);
      resReasonEl.textContent = parsed.reason ? String(parsed.reason) : "";
      editableSavedInput.value = String(saved);
      aiResultEl.hidden = false;
    } catch (err) {
      console.error(err);
      showToast("判定に失敗しました。APIキーや通信状況を確認してください");
      alert(`判定に失敗しました: ${err.message}`);
    } finally {
      analyzeBtn.disabled = false;
      analyzeBtn.textContent = "AIに節約額を聞く";
    }
  });

  saveAiResultBtn.addEventListener("click", () => {
    if (!lastAiAnalysis) return;
    const finalSaved = Math.max(0, Math.round(toFiniteNumber(editableSavedInput.value, 0)));
    addRecord(
      finalSaved,
      `${lastAiAnalysis.dishName}（${lastAiAnalysis.servings}人分）`,
      "ai_photo",
      {
        servings: lastAiAnalysis.servings,
        homeCost: lastAiAnalysis.homeCost,
        outCost: lastAiAnalysis.outCost
      }
    );
    showToast(`+${formatYen(finalSaved)} を記録しました`);
    resetPhotoState();
  });

  // --- 設定モーダル ---

  function openSettingsModal() {
    apiKeyInput.value = localStorage.getItem(API_KEY_STORAGE) || "";
    apiKeyInput.type = "password";
    toggleApiKeyBtn.textContent = "表示";
    modelSelect.value = localStorage.getItem(MODEL_STORAGE) || DEFAULT_MODEL;
    settingsModal.hidden = false;
    apiKeyInput.focus();
  }

  function closeSettingsModal() {
    settingsModal.hidden = true;
  }

  document.getElementById("openSettingsBtn").addEventListener("click", openSettingsModal);
  document.getElementById("closeSettingsBtn").addEventListener("click", closeSettingsModal);

  toggleApiKeyBtn.addEventListener("click", () => {
    const isHidden = apiKeyInput.type === "password";
    apiKeyInput.type = isHidden ? "text" : "password";
    toggleApiKeyBtn.textContent = isHidden ? "隠す" : "表示";
  });

  document.getElementById("saveSettingsBtn").addEventListener("click", () => {
    const key = apiKeyInput.value.trim();
    const model = modelSelect.value || DEFAULT_MODEL;
    if (key) {
      localStorage.setItem(API_KEY_STORAGE, key);
    } else {
      localStorage.removeItem(API_KEY_STORAGE);
    }
    localStorage.setItem(MODEL_STORAGE, model);
    updateApiStatusUI();
    closeSettingsModal();
    showToast(key ? "API設定を保存しました" : "APIキーをクリアしました");
  });

  settingsModal.addEventListener("click", (e) => {
    if (e.target === settingsModal) closeSettingsModal();
  });

  // --- JSON エクスポート & インポート（復元） ---

  document.getElementById("exportBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(records, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `saving-records-${getCurrentMonthKey()}.json`;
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
      if (Number.isFinite(Number(item.homeCost))) {
        rec.homeCost = Math.max(0, Math.round(Number(item.homeCost)));
      }
      if (Number.isFinite(Number(item.outCost))) {
        rec.outCost = Math.max(0, Math.round(Number(item.outCost)));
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
          showToast("復元できる有効な節約データが見つかりませんでした");
          return;
        }
        pendingImportRecords = normalized;
        const importTotal = normalized.reduce((sum, r) => sum + r.amount, 0);
        importSummaryText.textContent =
          `${normalized.length}件（合計 ${formatYen(importTotal)}）の記録を読み込みました。復元方法を選んでください。`;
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
    showToast(`${count}件の記録で復元しました`);
  });

  document.getElementById("cancelImportBtn").addEventListener("click", closeImportModal);
  importModal.addEventListener("click", (e) => {
    if (e.target === importModal) closeImportModal();
  });

  // Escapeキーでモーダルを閉じる
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!settingsModal.hidden) closeSettingsModal();
      if (!importModal.hidden) closeImportModal();
    }
  });

  // --- PWA: Service Worker 登録 & インストールプロンプト ---

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch((err) => {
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
  updateApiStatusUI();
  render();
})();
