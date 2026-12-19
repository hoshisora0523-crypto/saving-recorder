const STORAGE_KEY = "saving_app_records_v1";
const LOCAL_BACKUP_KEY = "saving_app_local_unsynced_v1";
const PREFS_STORAGE_KEY = "saving_app_prefs_v1";
const INITIAL_HISTORY_LIMIT = 30;
const FIREBASE_SDK_VERSION = "11.6.1";
const ROOM_CODE_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

const DEFAULT_TIERS = {
  light: { label: "軽食・昼", price: 400 },
  standard: { label: "ふつう", price: 600 },
  hearty: { label: "しっかり・夜", price: 900 }
};

const DEFAULT_PRESET_TAGS = [
  { id: "preset-bento", label: "お弁当", amount: 600 },
  { id: "preset-bottle", label: "マイボトル", amount: 150 },
  { id: "preset-konbini", label: "コンビニ我慢", amount: 300 },
  { id: "preset-sale", label: "特売・割引", amount: null }
];

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

const CHART_CONFIG = {
  day: {
    label: "日別",
    ranges: [
      { count: 7, label: "7日" },
      { count: 14, label: "14日" }
    ]
  },
  week: {
    label: "週別",
    ranges: [
      { count: 6, label: "6週" },
      { count: 12, label: "12週" }
    ]
  },
  month: {
    label: "月別",
    ranges: [
      { count: 6, label: "6ヶ月" },
      { count: 12, label: "12ヶ月" }
    ]
  }
};

let records = loadRecordsFromKey(STORAGE_KEY);
let prefs = loadPrefs();
let lastAddedId = null;
let lastAutoFilledAmount = "";
let editingRecordId = null;
let chartRangeIndex = 0;
let selectedChartBucketKey = null;
let showAllHistory = false;
let pendingImportRecords = null;
let toastTimer = null;
let deferredInstallPrompt = null;

// Firebase リアルタイム同期状態
let firebaseSdk = null;
let firebaseApp = null;
let firebaseAuth = null;
let firestoreDb = null;
let unsubscribeSnapshot = null;
let syncState = "local"; // "local" | "unconfigured" | "connecting" | "connected" | "error"
let syncErrorMessage = "";

// DOM 要素
const totalAmountEl = document.getElementById("totalAmount");
const monthAmountEl = document.getElementById("monthAmount");
const totalCountEl = document.getElementById("totalCount");
const monthCountEl = document.getElementById("monthCount");
const monthLabelEl = document.getElementById("monthLabel");
const memberBreakdownEl = document.getElementById("memberBreakdown");
const undoBtn = document.getElementById("undoBtn");

const memberBadgeText = document.getElementById("memberBadgeText");
const installAppBtn = document.getElementById("installAppBtn");
const syncDot = document.getElementById("syncDot");
const syncStatusText = document.getElementById("syncStatusText");

const cookingFormulaHint = document.getElementById("cookingFormulaHint");
const tierPriceLight = document.getElementById("tierPriceLight");
const tierPriceStandard = document.getElementById("tierPriceStandard");
const tierPriceHearty = document.getElementById("tierPriceHearty");
const recordCookingBtn = document.getElementById("recordCookingBtn");

const customForm = document.getElementById("customForm");
const customAmountInput = document.getElementById("customAmountInput");
const customMemoInput = document.getElementById("customMemoInput");
const presetTagsEl = document.getElementById("presetTags");

const presetsModal = document.getElementById("presetsModal");
const addPresetForm = document.getElementById("addPresetForm");
const newPresetLabelInput = document.getElementById("newPresetLabelInput");
const newPresetAmountInput = document.getElementById("newPresetAmountInput");
const presetManageList = document.getElementById("presetManageList");
const resetPresetsBtn = document.getElementById("resetPresetsBtn");

const chartPeriodTabsEl = document.getElementById("chartPeriodTabs");
const chartRangeToggleEl = document.getElementById("chartRangeToggle");
const chartDetailEl = document.getElementById("chartDetail");
const monthlyChartEl = document.getElementById("monthlyChart");

const historyListEl = document.getElementById("historyList");
const historyMoreWrap = document.getElementById("historyMoreWrap");
const showMoreBtn = document.getElementById("showMoreBtn");

const syncModal = document.getElementById("syncModal");
const syncBanner = document.getElementById("syncBanner");
const syncBannerState = document.getElementById("syncBannerState");
const syncBannerDesc = document.getElementById("syncBannerDesc");
const roomCodeInput = document.getElementById("roomCodeInput");
const generateRoomBtn = document.getElementById("generateRoomBtn");
const connectRoomBtn = document.getElementById("connectRoomBtn");
const copyInviteBtn = document.getElementById("copyInviteBtn");
const uploadLocalBtn = document.getElementById("uploadLocalBtn");
const disconnectRoomBtn = document.getElementById("disconnectRoomBtn");

const settingsModal = document.getElementById("settingsModal");
const memberNameInput = document.getElementById("memberNameInput");
const settingLightInput = document.getElementById("settingLightInput");
const settingStandardInput = document.getElementById("settingStandardInput");
const settingHeartyInput = document.getElementById("settingHeartyInput");

const importFileInput = document.getElementById("importFileInput");
const importModal = document.getElementById("importModal");
const importSummaryText = document.getElementById("importSummaryText");

const editRecordModal = document.getElementById("editRecordModal");
const editRecordMeta = document.getElementById("editRecordMeta");
const editRecordForm = document.getElementById("editRecordForm");
const editRecordLabelInput = document.getElementById("editRecordLabelInput");

const toastEl = document.getElementById("toast");

// --- ストレージ読み書き ---

function loadRecordsFromKey(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item === "object" && Number.isFinite(Number(item.amount)));
  } catch (err) {
    console.error("Failed to load records:", err);
    return [];
  }
}

function cloneDefaultPresetTags() {
  return DEFAULT_PRESET_TAGS.map((item) => ({ ...item }));
}

function normalizePresetTags(list) {
  if (!Array.isArray(list)) return cloneDefaultPresetTags();
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const label = String(item.label || "").trim().slice(0, 24);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    const num = Number(item.amount);
    const amount = item.amount !== null && item.amount !== "" && Number.isFinite(num) && num > 0
      ? Math.round(num)
      : null;
    out.push({
      id: item.id ? String(item.id) : `preset-${out.length}-${Date.now()}`,
      label,
      amount
    });
  }
  return out;
}

function loadPrefs() {
  const defaults = {
    servings: 1,
    tier: "standard",
    memberName: "",
    roomCode: "",
    chartPeriod: "month",
    presetTags: cloneDefaultPresetTags(),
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
    const servings =
      Number.isInteger(parsed.servings) && parsed.servings >= 1 && parsed.servings <= 6
        ? parsed.servings
        : defaults.servings;
    const tier = DEFAULT_TIERS[parsed.tier] ? parsed.tier : defaults.tier;
    const memberName = typeof parsed.memberName === "string" ? parsed.memberName.trim().slice(0, 16) : "";
    const roomCode =
      typeof parsed.roomCode === "string" && ROOM_CODE_PATTERN.test(parsed.roomCode.trim())
        ? parsed.roomCode.trim()
        : "";
    const chartPeriod = CHART_CONFIG[parsed.chartPeriod] ? parsed.chartPeriod : defaults.chartPeriod;
    const presetTags = Array.isArray(parsed.presetTags)
      ? normalizePresetTags(parsed.presetTags)
      : cloneDefaultPresetTags();
    const tp = parsed.tierPrices || {};
    return {
      servings,
      tier,
      memberName,
      roomCode,
      chartPeriod,
      presetTags,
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

function hasValidFirebaseConfig() {
  const cfg = window.FIREBASE_CONFIG;
  return Boolean(cfg && typeof cfg === "object" && cfg.apiKey && cfg.projectId && cfg.appId);
}

// --- ユーティリティ ---

function generateId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function generateRoomCode() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(12);
  if (window.crypto && typeof window.crypto.getRandomValues === "function") {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  const token = Array.from(bytes, (b) => chars[b % chars.length]).join("");
  return `family-${token.slice(0, 4)}-${token.slice(4, 8)}-${token.slice(8, 12)}`;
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
  }, 2600);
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

function persistLocalCache() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch (err) {
    console.error("Failed to save records:", err);
    showToast("ローカル保存に失敗しました（ストレージ容量を確認してください）");
  }
}

function saveLocalRecords({ animateSummary = false } = {}) {
  persistLocalCache();
  render();
  if (animateSummary) pulseSummary();
}

function sanitizeRecordForFirestore(rec) {
  const docData = {
    id: String(rec.id),
    date: String(rec.date),
    amount: Math.min(10000000, Math.max(0, Math.round(Number(rec.amount) || 0))),
    label: String(rec.label || "節約記録").slice(0, 100),
    type: String(rec.type || "custom").slice(0, 32)
  };
  if (typeof rec.member === "string" && rec.member.trim()) {
    docData.member = rec.member.trim().slice(0, 16);
  }
  if (Number.isInteger(Number(rec.servings)) && Number(rec.servings) >= 1 && Number(rec.servings) <= 20) {
    docData.servings = Number(rec.servings);
  }
  if (Number.isFinite(Number(rec.unitPrice)) && Number(rec.unitPrice) >= 0 && Number(rec.unitPrice) <= 100000) {
    docData.unitPrice = Math.round(Number(rec.unitPrice));
  }
  if (typeof rec.updatedAt === "string" && rec.updatedAt.trim()) {
    docData.updatedAt = rec.updatedAt.trim().slice(0, 40);
  }
  return docData;
}

// --- Firebase リアルタイム同期 ---

function isCloudSynced() {
  return syncState === "connected" && Boolean(firestoreDb && prefs.roomCode);
}

function updateSyncUI() {
  syncDot.className = "sync-dot";
  syncBanner.className = "sync-banner";

  const hasLocalBackup = loadRecordsFromKey(LOCAL_BACKUP_KEY).length > 0;

  if (!hasValidFirebaseConfig()) {
    syncStatusText.textContent = "家族共有";
    syncBannerState.textContent = "Firebase 未設定（ローカル保存中）";
    syncBannerDesc.textContent =
      "リポジトリの firebase-config.js に Firebase の設定を貼り付けると、家族4人のスマホでリアルタイム同期が有効になります。設定前もこのまま単体で使えます。";
    connectRoomBtn.disabled = true;
    copyInviteBtn.hidden = true;
    uploadLocalBtn.hidden = true;
    disconnectRoomBtn.hidden = true;
    return;
  }

  connectRoomBtn.disabled = false;

  if (syncState === "connecting") {
    syncDot.classList.add("connecting");
    syncStatusText.textContent = "接続中";
    syncBannerState.textContent = "家族ルームへ接続中...";
    syncBannerDesc.textContent = `合言葉「${prefs.roomCode}」に接続しています。`;
    copyInviteBtn.hidden = true;
    uploadLocalBtn.hidden = true;
    disconnectRoomBtn.hidden = false;
  } else if (syncState === "connected") {
    syncDot.classList.add("connected");
    syncStatusText.textContent = "同期中";
    syncBanner.classList.add("connected");
    syncBannerState.textContent = "家族リアルタイム同期中";
    syncBannerDesc.textContent =
      "同じ合言葉を使う家族全員のスマホと自動同期されます。下のボタンで招待リンクをLINE等に送ると、家族は1タップで参加できます。";
    copyInviteBtn.hidden = false;
    uploadLocalBtn.hidden = !hasLocalBackup;
    disconnectRoomBtn.hidden = false;
  } else if (syncState === "error") {
    syncDot.classList.add("error");
    syncStatusText.textContent = "同期エラー";
    syncBanner.classList.add("error");
    syncBannerState.textContent = "同期エラー（ローカル表示中）";
    syncBannerDesc.textContent =
      syncErrorMessage || "Firebase の匿名認証または Firestore ルール設定を確認してください。";
    copyInviteBtn.hidden = true;
    uploadLocalBtn.hidden = true;
    disconnectRoomBtn.hidden = Boolean(prefs.roomCode);
  } else {
    syncStatusText.textContent = "家族共有";
    syncBannerState.textContent = "未接続（この端末のみに保存中）";
    syncBannerDesc.textContent =
      "家族共通の合言葉（8文字以上）を決めて「同期を開始」を押すと、同じ合言葉を入れた家族全員の記録がリアルタイムに合算されます。";
    copyInviteBtn.hidden = true;
    uploadLocalBtn.hidden = true;
    disconnectRoomBtn.hidden = true;
  }
}

async function ensureFirebaseInitialized() {
  if (firestoreDb && firebaseAuth && firebaseSdk) return true;
  if (!hasValidFirebaseConfig()) return false;

  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
  const [appMod, authMod, fsMod] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-auth.js`),
    import(`${base}/firebase-firestore.js`)
  ]);

  firebaseSdk = { ...appMod, ...authMod, ...fsMod };
  firebaseApp = appMod.getApps().length > 0 ? appMod.getApps()[0] : appMod.initializeApp(window.FIREBASE_CONFIG);
  firebaseAuth = authMod.getAuth(firebaseApp);

  try {
    firestoreDb = fsMod.initializeFirestore(firebaseApp, {
      localCache: fsMod.persistentLocalCache({
        tabManager: fsMod.persistentMultipleTabManager()
      })
    });
  } catch {
    firestoreDb = fsMod.getFirestore(firebaseApp);
  }

  return true;
}

function stopRealtimeListener() {
  if (typeof unsubscribeSnapshot === "function") {
    unsubscribeSnapshot();
    unsubscribeSnapshot = null;
  }
}

async function connectToFamilyRoom(roomCode, { backupExistingLocal = true } = {}) {
  const trimmed = String(roomCode || "").trim();
  if (!ROOM_CODE_PATTERN.test(trimmed)) {
    showToast("合言葉は8〜64文字の半角英数字・ハイフン・アンダースコアで入力してください");
    return false;
  }
  if (!hasValidFirebaseConfig()) {
    syncState = "unconfigured";
    updateSyncUI();
    showToast("先に firebase-config.js を設定してください");
    return false;
  }

  stopRealtimeListener();

  // 初回接続前にローカル記録を退避（後で家族ルームへ追加同期できるようにする）
  if (backupExistingLocal && !prefs.roomCode && records.length > 0) {
    try {
      localStorage.setItem(LOCAL_BACKUP_KEY, JSON.stringify(records));
    } catch {
      // ignore
    }
  }

  prefs.roomCode = trimmed;
  savePrefs();
  roomCodeInput.value = trimmed;

  syncState = "connecting";
  syncErrorMessage = "";
  updateSyncUI();

  try {
    await ensureFirebaseInitialized();
    if (!firebaseAuth.currentUser) {
      await firebaseSdk.signInAnonymously(firebaseAuth);
    }

    const colRef = firebaseSdk.collection(firestoreDb, "families", trimmed, "records");
    unsubscribeSnapshot = firebaseSdk.onSnapshot(
      colRef,
      (snapshot) => {
        const cloudRecords = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          if (d && Number.isFinite(Number(d.amount)) && d.date) {
            cloudRecords.push({
              id: d.id || docSnap.id,
              date: String(d.date),
              amount: Math.round(Number(d.amount)),
              label: String(d.label || "節約記録"),
              type: String(d.type || "synced"),
              ...(d.member ? { member: String(d.member) } : {}),
              ...(d.servings ? { servings: Number(d.servings) } : {}),
              ...(d.unitPrice !== undefined ? { unitPrice: Number(d.unitPrice) } : {}),
              ...(d.updatedAt ? { updatedAt: String(d.updatedAt) } : {})
            });
          }
        });

        const wasConnecting = syncState !== "connected";
        syncState = "connected";
        syncErrorMessage = "";
        records = cloudRecords;
        persistLocalCache();
        updateSyncUI();
        render();

        if (wasConnecting) {
          showToast("家族ルームとリアルタイム同期しました");
        }
      },
      (err) => {
        console.error("Firestore snapshot error:", err);
        syncState = "error";
        syncErrorMessage =
          err?.code === "permission-denied"
            ? "アクセス権限エラーです。Firebase Console で「匿名認証」と「Firestore ルール」が公開されているか確認してください。"
            : `接続エラー: ${err?.message || "通信に失敗しました"}`;
        updateSyncUI();
      }
    );

    return true;
  } catch (err) {
    console.error("Firebase connect error:", err);
    syncState = "error";
    syncErrorMessage =
      err?.code === "auth/operation-not-allowed"
        ? "Firebase Console → Authentication → Sign-in method で「匿名（Anonymous）」を有効にしてください。"
        : `接続に失敗しました: ${err?.message || err}`;
    updateSyncUI();
    showToast("家族ルームへの接続に失敗しました");
    return false;
  }
}

function disconnectFamilyRoom() {
  stopRealtimeListener();
  prefs.roomCode = "";
  savePrefs();
  syncState = hasValidFirebaseConfig() ? "local" : "unconfigured";
  syncErrorMessage = "";
  updateSyncUI();
  showToast("家族同期を解除しました（現在の記録はこの端末に残っています）");
}

async function writeRecordsBatchToCloud(list) {
  if (!isCloudSynced() || !list.length) return;
  const CHUNK_SIZE = 400;
  for (let i = 0; i < list.length; i += CHUNK_SIZE) {
    const chunk = list.slice(i, i + CHUNK_SIZE);
    const batch = firebaseSdk.writeBatch(firestoreDb);
    for (const rec of chunk) {
      const ref = firebaseSdk.doc(firestoreDb, "families", prefs.roomCode, "records", rec.id);
      batch.set(ref, sanitizeRecordForFirestore(rec));
    }
    await batch.commit();
  }
}

async function deleteRecordsBatchFromCloud(ids) {
  if (!isCloudSynced() || !ids.length) return;
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE);
    const batch = firebaseSdk.writeBatch(firestoreDb);
    for (const id of chunk) {
      const ref = firebaseSdk.doc(firestoreDb, "families", prefs.roomCode, "records", id);
      batch.delete(ref);
    }
    await batch.commit();
  }
}

function checkInviteRoomParam() {
  try {
    const url = new URL(window.location.href);
    const roomParam = url.searchParams.get("room");
    if (!roomParam) return;
    const trimmed = roomParam.trim();
    // 招待パラメータをURLバーから即座に消去して安全に保存
    url.searchParams.delete("room");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);

    if (ROOM_CODE_PATTERN.test(trimmed)) {
      if (!prefs.roomCode && records.length > 0) {
        try {
          localStorage.setItem(LOCAL_BACKUP_KEY, JSON.stringify(records));
        } catch {
          // ignore
        }
      }
      prefs.roomCode = trimmed;
      savePrefs();
      showToast("招待リンクから家族ルームを設定しました");
    }
  } catch {
    // ignore
  }
}

// --- 自炊プリセットUI更新 ---

function syncPrefsUI() {
  memberBadgeText.textContent = prefs.memberName ? prefs.memberName : "設定";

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
  const memberTotals = new Map();
  let hasAnyNamedMember = false;

  for (const r of records) {
    const amount = Number(r.amount) || 0;
    total += amount;
    const recMonthKey = getMonthKeyFromDate(new Date(r.date));
    if (recMonthKey === currentMonthKey) {
      monthTotal += amount;
      monthCount += 1;
    }

    const memberKey = r.member && String(r.member).trim() ? String(r.member).trim() : "未設定";
    if (memberKey !== "未設定") hasAnyNamedMember = true;
    memberTotals.set(memberKey, (memberTotals.get(memberKey) || 0) + amount);
  }

  totalAmountEl.textContent = formatYen(total);
  monthAmountEl.textContent = formatYen(monthTotal);
  totalCountEl.textContent = `${records.length.toLocaleString("ja-JP")}件の記録`;
  monthCountEl.textContent = `今月 ${monthCount.toLocaleString("ja-JP")}件`;
  undoBtn.disabled = records.length === 0;

  if (hasAnyNamedMember) {
    const entries = [...memberTotals.entries()].sort((a, b) => b[1] - a[1]);
    memberBreakdownEl.innerHTML = entries
      .map(
        ([name, sum]) =>
          `<span class="member-stat-chip">${escapeHtml(name)} <strong>${formatYen(sum)}</strong></span>`
      )
      .join("");
    memberBreakdownEl.hidden = false;
  } else {
    memberBreakdownEl.hidden = true;
    memberBreakdownEl.innerHTML = "";
  }

  renderChart();
  renderHistory();
}

// --- 日別・週別・月別の推移グラフ描画 ---

function getDayKeyFromDate(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return "";
  return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, "0")}-${String(dateObj.getDate()).padStart(2, "0")}`;
}

function getWeekStartDate(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return null;
  const diffFromMonday = (dateObj.getDay() + 6) % 7;
  return new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate() - diffFromMonday);
}

function getWeekKeyFromDate(dateObj) {
  const start = getWeekStartDate(dateObj);
  return start ? getDayKeyFromDate(start) : "";
}

function getCurrentChartKey(period = prefs.chartPeriod) {
  const now = new Date();
  if (period === "day") return getDayKeyFromDate(now);
  if (period === "week") return getWeekKeyFromDate(now);
  return getMonthKeyFromDate(now);
}

function buildDailyBuckets(daysCount) {
  const now = new Date();
  const todayKey = getDayKeyFromDate(now);
  const isDense = daysCount >= 12;
  const bucketMap = new Map();
  const buckets = [];

  for (let i = daysCount - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = getDayKeyFromDate(d);
    const weekday = WEEKDAYS[d.getDay()];
    const currentSuffix = key === todayKey ? "（今日）" : "";
    const bucket = {
      key,
      label: isDense ? `${d.getDate()}` : `${d.getMonth() + 1}/${d.getDate()}`,
      detailTitle: `${d.getMonth() + 1}月${d.getDate()}日(${weekday})${currentSuffix}`,
      total: 0,
      count: 0
    };
    buckets.push(bucket);
    bucketMap.set(key, bucket);
  }

  for (const r of records) {
    const key = getDayKeyFromDate(new Date(r.date));
    const target = bucketMap.get(key);
    if (target) {
      target.total += Number(r.amount) || 0;
      target.count += 1;
    }
  }

  return buckets;
}

function buildWeeklyBuckets(weeksCount) {
  const now = new Date();
  const thisMonday = getWeekStartDate(now);
  const currentWeekKey = getDayKeyFromDate(thisMonday);
  const isDense = weeksCount >= 12;
  const bucketMap = new Map();
  const buckets = [];

  for (let i = weeksCount - 1; i >= 0; i -= 1) {
    const start = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - i * 7);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    const key = getDayKeyFromDate(start);
    const currentSuffix = key === currentWeekKey ? "（今週）" : "";
    const bucket = {
      key,
      label: isDense ? `${start.getMonth() + 1}/${start.getDate()}` : `${start.getMonth() + 1}/${start.getDate()}~`,
      detailTitle: `${start.getMonth() + 1}/${start.getDate()}(月)〜${end.getMonth() + 1}/${end.getDate()}(日)${currentSuffix}`,
      total: 0,
      count: 0
    };
    buckets.push(bucket);
    bucketMap.set(key, bucket);
  }

  for (const r of records) {
    const key = getWeekKeyFromDate(new Date(r.date));
    const target = bucketMap.get(key);
    if (target) {
      target.total += Number(r.amount) || 0;
      target.count += 1;
    }
  }

  return buckets;
}

function buildMonthlyBuckets(monthsCount) {
  const now = new Date();
  const currentMonthKey = getMonthKeyFromDate(now);
  const bucketMap = new Map();
  const buckets = [];

  for (let i = monthsCount - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = getMonthKeyFromDate(d);
    const currentSuffix = key === currentMonthKey ? "（今月）" : "";
    const bucket = {
      key,
      label: `${d.getMonth() + 1}月`,
      detailTitle: `${d.getFullYear()}年${d.getMonth() + 1}月${currentSuffix}`,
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

function syncChartControlsUI() {
  const period = CHART_CONFIG[prefs.chartPeriod] ? prefs.chartPeriod : "month";
  const config = CHART_CONFIG[period];

  chartPeriodTabsEl.querySelectorAll(".period-tab").forEach((tab) => {
    const active = tab.dataset.period === period;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });

  const rangeButtons = chartRangeToggleEl.querySelectorAll(".range-btn");
  rangeButtons.forEach((btn, idx) => {
    const rangeDef = config.ranges[idx];
    if (!rangeDef) return;
    btn.textContent = rangeDef.label;
    const active = idx === chartRangeIndex;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

function renderChart() {
  const period = CHART_CONFIG[prefs.chartPeriod] ? prefs.chartPeriod : "month";
  const config = CHART_CONFIG[period];
  const rangeDef = config.ranges[chartRangeIndex] || config.ranges[0];
  const currentKey = getCurrentChartKey(period);

  const buckets =
    period === "day"
      ? buildDailyBuckets(rangeDef.count)
      : period === "week"
        ? buildWeeklyBuckets(rangeDef.count)
        : buildMonthlyBuckets(rangeDef.count);

  const maxTotal = Math.max(...buckets.map((b) => b.total), 0);

  if (!selectedChartBucketKey || !buckets.some((b) => b.key === selectedChartBucketKey)) {
    selectedChartBucketKey = currentKey;
  }

  const activeBucket = buckets.find((b) => b.key === selectedChartBucketKey) || buckets[buckets.length - 1];
  chartDetailEl.innerHTML = `
    <span>${escapeHtml(activeBucket.detailTitle)}</span>
    <strong>${formatYen(activeBucket.total)}（${activeBucket.count}件）</strong>
  `;

  const isDense = rangeDef.count >= 12;
  const denseClass = isDense ? " dense" : "";
  const colsStyle = `grid-template-columns: repeat(${buckets.length}, minmax(0, 1fr));`;

  const barsHtml = buckets
    .map((b) => {
      const heightPct = maxTotal > 0 ? Math.max(b.total > 0 ? 8 : 0, Math.round((b.total / maxTotal) * 100)) : 0;
      const classes = ["chart-col"];
      if (b.key === currentKey) classes.push("current");
      if (b.key === selectedChartBucketKey) classes.push("selected");
      if (b.total === 0) classes.push("zero");

      const valLabel = isDense ? "" : formatCompactYen(b.total);
      return `
        <button
          type="button"
          class="${classes.join(" ")}"
          data-bucket-key="${b.key}"
          aria-label="${escapeHtml(b.detailTitle)} ${formatYen(b.total)} ${b.count}件"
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
      if (b.key === currentKey) classes.push("current");
      if (b.key === selectedChartBucketKey) classes.push("selected");
      return `<button type="button" class="${classes.join(" ")}" data-bucket-key="${b.key}">${escapeHtml(b.label)}</button>`;
    })
    .join("");

  monthlyChartEl.innerHTML = `
    <div class="chart-bars${denseClass}" style="${colsStyle}">${barsHtml}</div>
    <div class="chart-labels${denseClass}" style="${colsStyle}">${labelsHtml}</div>
  `;
}

monthlyChartEl.addEventListener("click", (e) => {
  const target = e.target.closest("[data-bucket-key]");
  if (!target) return;
  selectedChartBucketKey = target.dataset.bucketKey;
  renderChart();
});

chartPeriodTabsEl.addEventListener("click", (e) => {
  const tab = e.target.closest(".period-tab");
  if (!tab) return;
  const nextPeriod = tab.dataset.period;
  if (!CHART_CONFIG[nextPeriod] || nextPeriod === prefs.chartPeriod) return;

  prefs.chartPeriod = nextPeriod;
  chartRangeIndex = 0;
  selectedChartBucketKey = getCurrentChartKey(nextPeriod);
  savePrefs();
  syncChartControlsUI();
  renderChart();
});

chartRangeToggleEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".range-btn");
  if (!btn) return;
  const nextIdx = Number(btn.dataset.rangeIndex);
  if (!Number.isInteger(nextIdx) || nextIdx === chartRangeIndex) return;

  chartRangeIndex = nextIdx;
  syncChartControlsUI();
  renderChart();
});

// --- 履歴描画 ---

function formatRecordTitle(rec) {
  const baseLabel = rec.label || "節約記録";
  if (!rec.updatedAt && rec.servings && !baseLabel.includes("人分")) {
    return `${baseLabel}（${rec.servings}人分）`;
  }
  return baseLabel;
}

function getSortedRecords() {
  return records
    .map((rec, idx) => ({ rec, idx, ts: new Date(rec.date).getTime() || 0 }))
    .sort((a, b) => (b.ts !== a.ts ? b.ts - a.ts : b.idx - a.idx))
    .map((entry) => entry.rec);
}

function renderHistory() {
  historyListEl.innerHTML = "";

  if (records.length === 0) {
    historyListEl.innerHTML = `<li class="history-empty">まだ記録がありません。上のボタンから節約を記録しましょう。</li>`;
    historyMoreWrap.hidden = true;
    return;
  }

  const sorted = getSortedRecords();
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
        <div class="history-actions">
          <button type="button" class="edit-btn" title="項目名を変更" aria-label="項目名を変更" data-id="${escapeHtml(r.id)}">✏️</button>
          <button type="button" class="del-btn" title="この記録を削除" aria-label="記録を削除" data-id="${escapeHtml(r.id)}">✕</button>
        </div>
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

function openEditRecordModal(id) {
  const target = records.find((item) => item.id === id);
  if (!target) return;
  editingRecordId = target.id;
  const memberSuffix = target.member ? ` ・ ${target.member}` : "";
  editRecordMeta.textContent = `${formatDateLabel(target.date)} ・ +${formatYen(target.amount)}${memberSuffix}`;
  editRecordLabelInput.value = formatRecordTitle(target);
  editRecordModal.hidden = false;
  editRecordLabelInput.focus();
  editRecordLabelInput.select();
}

function closeEditRecordModal() {
  editRecordModal.hidden = true;
  editingRecordId = null;
}

async function updateRecordLabelById(id, nextLabel) {
  const target = records.find((item) => item.id === id);
  if (!target) return { status: "missing" };

  const trimmed = String(nextLabel || "").trim().slice(0, 100);
  if (!trimmed) {
    return { status: "empty", target };
  }

  const currentDisplayed = formatRecordTitle(target);
  if (trimmed === target.label && trimmed === currentDisplayed) {
    return { status: "unchanged", target };
  }

  target.label = trimmed;
  target.updatedAt = new Date().toISOString();
  saveLocalRecords();

  if (isCloudSynced()) {
    const ref = firebaseSdk.doc(firestoreDb, "families", prefs.roomCode, "records", target.id);
    try {
      await firebaseSdk.updateDoc(ref, {
        label: target.label,
        updatedAt: target.updatedAt
      });
    } catch (err) {
      if (err?.code === "not-found") {
        try {
          await firebaseSdk.setDoc(ref, sanitizeRecordForFirestore(target));
        } catch (fallbackErr) {
          console.error("Failed to upsert renamed record in Firestore:", fallbackErr);
          showToast("クラウド更新の同期に失敗しました");
        }
      } else {
        console.error("Failed to update record label in Firestore:", err);
        showToast("クラウド更新の同期に失敗しました");
      }
    }
  }

  return { status: "updated", target };
}

editRecordForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = editingRecordId;
  if (!id) {
    closeEditRecordModal();
    return;
  }

  const result = await updateRecordLabelById(id, editRecordLabelInput.value);
  closeEditRecordModal();

  if (result.status === "empty") {
    showToast("空欄のため元の名称を維持しました");
  } else if (result.status === "updated") {
    showToast("項目名を更新しました");
  }
});

document.getElementById("cancelEditRecordBtn").addEventListener("click", closeEditRecordModal);
editRecordModal.addEventListener("click", (e) => {
  if (e.target === editRecordModal) closeEditRecordModal();
});

async function deleteRecordById(id) {
  const target = records.find((item) => item.id === id);
  if (!target) return null;

  records = records.filter((item) => item.id !== id);
  if (lastAddedId === id) lastAddedId = null;
  saveLocalRecords();

  if (isCloudSynced()) {
    try {
      const ref = firebaseSdk.doc(firestoreDb, "families", prefs.roomCode, "records", id);
      await firebaseSdk.deleteDoc(ref);
    } catch (err) {
      console.error("Failed to delete record from Firestore:", err);
      showToast("クラウド削除の同期に失敗しました");
    }
  }
  return target;
}

historyListEl.addEventListener("click", async (e) => {
  const editBtn = e.target.closest(".edit-btn");
  if (editBtn) {
    openEditRecordModal(editBtn.dataset.id);
    return;
  }

  const delBtn = e.target.closest(".del-btn");
  if (!delBtn) return;
  const removed = await deleteRecordById(delBtn.dataset.id);
  if (removed) showToast("記録を削除しました");
});

showMoreBtn.addEventListener("click", () => {
  showAllHistory = !showAllHistory;
  renderHistory();
});

// --- 記録追加 & Undo ---

async function addRecord(amount, label, type, extra = {}) {
  const newRecord = sanitizeRecordForFirestore({
    id: generateId(),
    date: new Date().toISOString(),
    amount: Math.max(0, Math.round(Number(amount) || 0)),
    label,
    type,
    ...extra,
    ...(prefs.memberName ? { member: prefs.memberName } : {})
  });

  records.push(newRecord);
  lastAddedId = newRecord.id;
  selectedChartBucketKey = getCurrentChartKey();
  saveLocalRecords({ animateSummary: true });

  if (isCloudSynced()) {
    try {
      const ref = firebaseSdk.doc(firestoreDb, "families", prefs.roomCode, "records", newRecord.id);
      await firebaseSdk.setDoc(ref, newRecord);
    } catch (err) {
      console.error("Failed to write record to Firestore:", err);
      showToast("クラウド同期に失敗しました（通信状況を確認してください）");
    }
  }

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

undoBtn.addEventListener("click", async () => {
  if (records.length === 0) {
    showToast("取り消す記録がありません");
    return;
  }

  let targetId = lastAddedId && records.some((r) => r.id === lastAddedId) ? lastAddedId : null;
  if (!targetId) {
    const sorted = getSortedRecords();
    targetId = sorted[0]?.id || null;
  }
  if (!targetId) return;

  const removed = await deleteRecordById(targetId);
  if (removed) {
    showToast(`「${formatRecordTitle(removed)}」を取り消しました`);
  }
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

// 3. 自由金額・メモ入力 & よく使う項目の追加・管理
function updateSelectedPresetHighlight() {
  const val = customMemoInput.value.trim();
  presetTagsEl.querySelectorAll(".tag-chip[data-tag]").forEach((b) => {
    b.classList.toggle("selected", b.dataset.tag === val);
  });
}

function renderPresetTags() {
  const chipsHtml = prefs.presetTags
    .map((item) => {
      const priceHtml = item.amount ? `<span class="tag-price">${formatYen(item.amount)}</span>` : "";
      const suggestedAttr = item.amount ? String(item.amount) : "";
      return `<button type="button" class="tag-chip" data-tag="${escapeHtml(item.label)}" data-suggested="${suggestedAttr}"><span>${escapeHtml(item.label)}</span>${priceHtml}</button>`;
    })
    .join("");

  presetTagsEl.innerHTML = `${chipsHtml}<button type="button" class="tag-chip add-tag-chip" id="inlineAddPresetBtn" aria-label="新しい項目を追加">＋ 追加</button>`;
  updateSelectedPresetHighlight();
}

function renderPresetManageList() {
  if (prefs.presetTags.length === 0) {
    presetManageList.innerHTML = `<li class="history-empty">登録されている項目がありません</li>`;
    return;
  }

  presetManageList.innerHTML = prefs.presetTags
    .map((item) => {
      const priceText = item.amount ? `目安 ${formatYen(item.amount)}` : "金額なし";
      return `
        <li class="preset-manage-item">
          <div class="preset-manage-info">
            <span class="preset-manage-name">${escapeHtml(item.label)}</span>
            <span class="preset-manage-price">${escapeHtml(priceText)}</span>
          </div>
          <button type="button" class="del-btn" data-preset-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.label)}を削除" title="削除">✕</button>
        </li>
      `;
    })
    .join("");
}

function openPresetsModal() {
  newPresetLabelInput.value = "";
  newPresetAmountInput.value = "";
  renderPresetManageList();
  presetsModal.hidden = false;
  newPresetLabelInput.focus();
}

function closePresetsModal() {
  presetsModal.hidden = true;
}

presetTagsEl.addEventListener("click", (e) => {
  const addBtn = e.target.closest("#inlineAddPresetBtn");
  if (addBtn) {
    openPresetsModal();
    return;
  }

  const chip = e.target.closest(".tag-chip[data-tag]");
  if (!chip) return;
  const tag = chip.dataset.tag || "";
  const suggested = chip.dataset.suggested || "";
  customMemoInput.value = tag;

  const currentVal = customAmountInput.value.trim();
  if (!currentVal || currentVal === lastAutoFilledAmount) {
    customAmountInput.value = suggested;
    lastAutoFilledAmount = suggested;
  }

  updateSelectedPresetHighlight();
  customAmountInput.focus();
});

customAmountInput.addEventListener("input", () => {
  if (customAmountInput.value.trim() !== lastAutoFilledAmount) {
    lastAutoFilledAmount = "";
  }
});

customMemoInput.addEventListener("input", updateSelectedPresetHighlight);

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
  lastAutoFilledAmount = "";
  updateSelectedPresetHighlight();
});

document.getElementById("openPresetsBtn").addEventListener("click", openPresetsModal);
document.getElementById("closePresetsBtn").addEventListener("click", closePresetsModal);

addPresetForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const label = newPresetLabelInput.value.trim().slice(0, 24);
  if (!label) {
    showToast("項目名を入力してください");
    newPresetLabelInput.focus();
    return;
  }

  const rawAmount = newPresetAmountInput.value.trim();
  let amount = null;
  if (rawAmount !== "") {
    const parsed = Math.round(toFiniteNumber(rawAmount, NaN));
    if (!Number.isFinite(parsed) || parsed < 0) {
      showToast("目安金額は0以上の数値で入力してください");
      newPresetAmountInput.focus();
      return;
    }
    amount = parsed > 0 ? parsed : null;
  }

  const existing = prefs.presetTags.find((item) => item.label === label);
  if (existing) {
    existing.amount = amount;
    showToast(`「${label}」の目安金額を更新しました`);
  } else {
    prefs.presetTags.push({
      id: `preset-${generateId()}`,
      label,
      amount
    });
    showToast(`項目「${label}」を追加しました`);
  }

  savePrefs();
  renderPresetTags();
  renderPresetManageList();
  newPresetLabelInput.value = "";
  newPresetAmountInput.value = "";
  newPresetLabelInput.focus();
});

presetManageList.addEventListener("click", (e) => {
  const btn = e.target.closest(".del-btn[data-preset-id]");
  if (!btn) return;
  const id = btn.dataset.presetId;
  const target = prefs.presetTags.find((item) => item.id === id);
  if (!target) return;

  prefs.presetTags = prefs.presetTags.filter((item) => item.id !== id);
  savePrefs();
  renderPresetTags();
  renderPresetManageList();
  showToast(`項目「${target.label}」を削除しました`);
});

resetPresetsBtn.addEventListener("click", () => {
  prefs.presetTags = cloneDefaultPresetTags();
  savePrefs();
  renderPresetTags();
  renderPresetManageList();
  showToast("初期項目に戻しました");
});

presetsModal.addEventListener("click", (e) => {
  if (e.target === presetsModal) closePresetsModal();
});

// --- 家族リアルタイム共有モーダル ---

function openSyncModal() {
  roomCodeInput.value = prefs.roomCode || "";
  updateSyncUI();
  syncModal.hidden = false;
}

function closeSyncModal() {
  syncModal.hidden = true;
}

document.getElementById("openSyncBtn").addEventListener("click", openSyncModal);
document.getElementById("closeSyncBtn").addEventListener("click", closeSyncModal);

generateRoomBtn.addEventListener("click", () => {
  roomCodeInput.value = generateRoomCode();
});

connectRoomBtn.addEventListener("click", async () => {
  const ok = await connectToFamilyRoom(roomCodeInput.value);
  if (ok) {
    closeSyncModal();
  }
});

copyInviteBtn.addEventListener("click", async () => {
  if (!prefs.roomCode) return;
  const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(prefs.roomCode)}`;
  try {
    if (navigator.share) {
      await navigator.share({
        title: "節約レコーダー 家族共有リンク",
        text: "このリンクを開くと家族の節約レコーダーに自動接続できます",
        url: inviteUrl
      });
      return;
    }
  } catch {
    // ユーザーキャンセルまたは非対応時はクリップボードへフォールバック
  }

  try {
    await navigator.clipboard.writeText(inviteUrl);
    showToast("招待リンクをコピーしました（家族LINE等に貼り付けてください）");
  } catch {
    window.prompt("この招待リンクをコピーして家族に送ってください:", inviteUrl);
  }
});

uploadLocalBtn.addEventListener("click", async () => {
  if (!isCloudSynced()) return;
  const localBackup = loadRecordsFromKey(LOCAL_BACKUP_KEY);
  if (localBackup.length === 0) {
    uploadLocalBtn.hidden = true;
    return;
  }

  const existingIds = new Set(records.map((r) => r.id));
  const toUpload = localBackup.filter((r) => !existingIds.has(r.id));
  try {
    if (toUpload.length > 0) {
      await writeRecordsBatchToCloud(toUpload);
      showToast(`${toUpload.length}件のローカル記録を家族ルームへ追加しました`);
    } else {
      showToast("すでにすべて家族ルームに同期済みでした");
    }
    localStorage.removeItem(LOCAL_BACKUP_KEY);
    updateSyncUI();
  } catch (err) {
    console.error("Failed to upload local backup:", err);
    showToast("追加同期に失敗しました");
  }
});

disconnectRoomBtn.addEventListener("click", disconnectFamilyRoom);

syncModal.addEventListener("click", (e) => {
  if (e.target === syncModal) closeSyncModal();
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

// --- JSON エクスポート & インポート（バックアップ・復元） ---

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

    normalized.push(
      sanitizeRecordForFirestore({
        id: item.id ? String(item.id) : generateId(),
        date: parsedDate.toISOString(),
        amount: Math.round(amount),
        label: item.label ? String(item.label) : "節約記録",
        type: item.type ? String(item.type) : "imported",
        ...(item.servings ? { servings: Number(item.servings) } : {}),
        ...(item.member ? { member: String(item.member) } : {}),
        ...(item.updatedAt ? { updatedAt: String(item.updatedAt) } : {})
      })
    );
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

document.getElementById("importMergeBtn").addEventListener("click", async () => {
  if (!pendingImportRecords) return;
  const existingIds = new Set(records.map((r) => r.id));
  const toAdd = pendingImportRecords.filter((r) => !existingIds.has(r.id));
  closeImportModal();

  if (toAdd.length === 0) {
    showToast("すべて登録済みの記録でした");
    return;
  }

  records = [...records, ...toAdd];
  lastAddedId = null;
  saveLocalRecords({ animateSummary: true });

  if (isCloudSynced()) {
    try {
      await writeRecordsBatchToCloud(toAdd);
    } catch (err) {
      console.error("Failed to merge imported records to Firestore:", err);
      showToast("クラウドへの反映に失敗しました");
      return;
    }
  }
  showToast(`${toAdd.length}件の記録を追加しました`);
});

document.getElementById("importReplaceBtn").addEventListener("click", async () => {
  if (!pendingImportRecords) return;
  const imported = [...pendingImportRecords];
  const importedIds = new Set(imported.map((r) => r.id));
  const removedIds = records.filter((r) => !importedIds.has(r.id)).map((r) => r.id);
  closeImportModal();

  records = imported;
  lastAddedId = null;
  saveLocalRecords({ animateSummary: true });

  if (isCloudSynced()) {
    try {
      await deleteRecordsBatchFromCloud(removedIds);
      await writeRecordsBatchToCloud(imported);
    } catch (err) {
      console.error("Failed to replace records in Firestore:", err);
      showToast("クラウドの置き換え同期に失敗しました");
      return;
    }
  }
  showToast(`${imported.length}件の記録で置き換えました`);
});

document.getElementById("cancelImportBtn").addEventListener("click", closeImportModal);
importModal.addEventListener("click", (e) => {
  if (e.target === importModal) closeImportModal();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!editRecordModal.hidden) closeEditRecordModal();
    if (!presetsModal.hidden) closePresetsModal();
    if (!syncModal.hidden) closeSyncModal();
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

// --- 初期起動 ---
checkInviteRoomParam();
syncPrefsUI();
syncChartControlsUI();
renderPresetTags();
render();

if (!hasValidFirebaseConfig()) {
  syncState = "unconfigured";
  updateSyncUI();
} else if (prefs.roomCode) {
  connectToFamilyRoom(prefs.roomCode, { backupExistingLocal: false });
} else {
  syncState = "local";
  updateSyncUI();
}
