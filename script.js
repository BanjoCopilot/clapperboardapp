const stageContainer = document.getElementById("stage-container");
const statusStage = document.getElementById("status-stage");
const statusTake = document.getElementById("status-take");
const statusRoll = document.getElementById("status-roll");
const statusTimer = document.getElementById("status-timer");
const exportBtn = document.getElementById("export-btn");

const templates = {
  stage1: document.getElementById("stage1-template"),
  stageCam: document.getElementById("stageCam-template"),
  stage2: document.getElementById("stage2-template"),
  stage3: document.getElementById("stage3-template"),
  stage4: document.getElementById("stage4-template"),
  stage4b: document.getElementById("stage4b-template"),
  stage5: document.getElementById("stage5-template"),
  stage6: document.getElementById("stage6-template"),
  stageMap: document.getElementById("stageMap-template"),
};

const rollColors = [
  "#ff0033", // vivid red
  "#0066ff", // vivid blue
  "#00e04f", // vivid green
  "#b300ff", // vivid purple
];
const rollColorNames = ["Red", "Blue", "Green", "Purple"];

const CAMERAS = [
  { id: "gopro3", name: "GoPro Hero3" },
  { id: "gopro4", name: "GoPro Hero4" },
  { id: "blackmagic", name: "Blackmagic" },
  { id: "iphone", name: "iPhone" },
  { id: "android", name: "Android" },
];

function getCameraItems() {
  return [
    ...CAMERAS,
    { id: "continue", name: "Proceed to Take Info" },
  ];
}

function stageCameraItems() {
  const base = getCameraItems();
  if (appState.simpleCameraMode) {
    return [
      { id: "stop-all", name: "Stop all camera timers" },
      ...CAMERAS.map((c) => ({ ...c, simple: true })),
      { id: "open-full", name: "Open full camera menu" },
      { id: "continue", name: "Proceed to Take Info" },
    ];
  }
  return base;
}

const appState = {
  takes: [],
  currentTakeId: null,
  stage: "stage1",
  simpleCameraMode: false,
  cameraOptionMode: false,
  takeTimerInterval: null,
  countdownInterval: null,
  countdownBeatsRemaining: 0,
  bpm: 120,
  rollStartCode: null,
  recorder: null,
  listening: false,
  mapperKeyHandler: null,
  mapperWaiting: null,
  mapperResults: {},
  selectedTakeIndex: 0,
  fullscreenLocked: false,
  holdActive: false,
  holdProgress: 0,
  holdTimer: null,
  holdCallback: null,
  holdAudio: null,
  audioCtx: null,
  speechBase: "",
  pushToTalkActive: false,
  finishHoldActive: false,
  finishHoldProgress: 0,
  finishHoldTimer: null,
  finishHoldCallback: null,
  countdownTimeouts: [],
  metronomeCtx: null,
  cutState: "question",
  currentRollColor: null,
  metronomeEditing: false,
  cameraSelectionIndex: 0,
};

const MAPPER_STORAGE_KEY = "clapperboard-mapper";

async function init() {
  await loadTakesFromCsv();
  loadSavedMapping();
  attachExport();
  attachPresenterControls();
  attachFullscreen();
  goToStage("stage1");
}

function createTake(name) {
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `take-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name,
    startedAt: null,
    rolls: [],
    cameras: buildCameraState(),
    status: null, // "good" | "bad" | null
  };
}

function createTakeFromRow(row, takeNumber) {
  return {
    id: `take-${takeNumber}`,
    name: `Take ${takeNumber}`,
    takeNumber,
    startedAt: null,
    rolls: [],
    cameras: buildCameraState(),
    music: {
      hack: row[0] || "",
      rm: row[1] || "",
      m: row[2] || "",
      notes: row[3] || "",
    },
    video: {
      take: row[4] || "",
      set: row[5] || "",
      lights: row[6] || "",
      notes: row[7] || "",
    },
    schedule: {
      dia: row[8] || "",
      hora: row[9] || "",
      recTime: row[10] || "",
    },
    metronome: {
      timeSig: row[11] || "",
      refDuration: (row[12] || "").toLowerCase(),
      bpm: parseInt(row[13], 10) || null,
    },
    status: null,
  };
}

function buildCameraState() {
  const state = {};
  CAMERAS.forEach((cam) => {
    state[cam.id] = buildSingleCameraState(cam.id);
  });
  return state;
}

function buildSingleCameraState(camId) {
  const base = { startedAt: null };
  if (camId.startsWith("gopro")) {
    base.gopro = {
      heatMinutes: 25,
      resolution: "1080",
      memoryGb: 32,
      heatRemainingMs: 25 * 60 * 1000,
      memRemainingGb: 32,
      recording: false,
      intervalId: null,
      cooldownRemainingMs: 0,
      cooldownIntervalId: null,
    };
  }
  if (camId === "android") {
    base.android = {
      batteryPercent: 100,
      powerbank: false,
      resolution: "1080",
      memRemainingGb: 20,
      memRemainingMs: 20 * 60 * 1000,
      recording: false,
      intervalId: null,
      idleIntervalId: null,
    };
  }
  if (camId === "iphone") {
    base.iphone = {
      batteryPercent: 100,
      powerbank: false,
      resolution: "1080",
      memRemainingGb: 90,
      memRemainingMs: 90 * 60 * 1000,
      recording: false,
      intervalId: null,
      idleIntervalId: null,
    };
  }
  if (camId === "blackmagic") {
    base.blackmagic = {
      plugged: false,
      batteryRemainingMs: 40 * 60 * 1000,
      memRemainingGb: 90,
      mode: "BRAW 3:1",
      recording: false,
      intervalId: null,
    };
  }
  return base;
}

function mergeCameraState(saved) {
  const base = buildCameraState();
  if (!saved) return base;
  CAMERAS.forEach((cam) => {
    if (saved[cam.id] && saved[cam.id].startedAt) {
      base[cam.id].startedAt = saved[cam.id].startedAt;
    }
  });
  return base;
}

// Simple safety no-ops; we only need base timers and can extend later.
function ensureAndroidTicker() {}
function ensureIphoneTicker() {}

function ensureCameraDefaults(take) {
  if (!take.cameras) {
    take.cameras = buildCameraState();
  }
  CAMERAS.forEach((cam) => {
    if (!take.cameras[cam.id]) {
      take.cameras[cam.id] = buildSingleCameraState(cam.id);
    }
    if (cam.id.startsWith("gopro")) {
      const gopro = take.cameras[cam.id].gopro || {};
      take.cameras[cam.id].gopro = {
        heatMinutes: gopro.heatMinutes || 25,
        resolution: gopro.resolution || "1080",
        memoryGb: gopro.memoryGb || 32,
        heatRemainingMs: Number.isFinite(gopro.heatRemainingMs) ? gopro.heatRemainingMs : (gopro.heatMinutes || 25) * 60 * 1000,
        memRemainingGb: Number.isFinite(gopro.memRemainingGb) ? gopro.memRemainingGb : gopro.memoryGb || 32,
        recording: !!gopro.recording,
        intervalId: gopro.intervalId || null,
        cooldownRemainingMs: Number.isFinite(gopro.cooldownRemainingMs) ? gopro.cooldownRemainingMs : 0,
        cooldownIntervalId: gopro.cooldownIntervalId || null,
      };
    }
    if (cam.id === "android") {
      const andr = take.cameras[cam.id].android || {};
      take.cameras[cam.id].android = {
        batteryPercent: Number.isFinite(andr.batteryPercent) ? andr.batteryPercent : 100,
        powerbank: !!andr.powerbank,
        resolution: andr.resolution || "1080",
        memRemainingGb: Number.isFinite(andr.memRemainingGb) ? andr.memRemainingGb : 20,
        memRemainingMs: Number.isFinite(andr.memRemainingMs) ? andr.memRemainingMs : 20 * 60 * 1000,
        recording: !!andr.recording,
        intervalId: andr.intervalId || null,
        idleIntervalId: andr.idleIntervalId || null,
      };
    }
    if (cam.id === "iphone") {
      const iph = take.cameras[cam.id].iphone || {};
      take.cameras[cam.id].iphone = {
        batteryPercent: Number.isFinite(iph.batteryPercent) ? iph.batteryPercent : 100,
        powerbank: !!iph.powerbank,
        resolution: iph.resolution || "1080",
        memRemainingGb: Number.isFinite(iph.memRemainingGb) ? iph.memRemainingGb : 90,
        memRemainingMs: Number.isFinite(iph.memRemainingMs) ? iph.memRemainingMs : 90 * 60 * 1000,
        recording: !!iph.recording,
        intervalId: iph.intervalId || null,
        idleIntervalId: iph.idleIntervalId || null,
      };
    }
    if (cam.id === "blackmagic") {
      const bm = take.cameras[cam.id].blackmagic || {};
      take.cameras[cam.id].blackmagic = {
        plugged: !!bm.plugged,
        batteryRemainingMs: Number.isFinite(bm.batteryRemainingMs) ? bm.batteryRemainingMs : 40 * 60 * 1000,
        memRemainingGb: Number.isFinite(bm.memRemainingGb) ? bm.memRemainingGb : 90,
        mode: bm.mode || "BRAW 3:1",
        recording: !!bm.recording,
        intervalId: bm.intervalId || null,
      };
    }
  });
}

function persist() {
  localStorage.setItem("clapperboard-takes", JSON.stringify(appState.takes));
}

const CSV_CACHE_KEY = "clapperboard-csv-cache";

async function loadTakesFromCsv() {
  try {
    const text = await getCsvText();
    const parsed = parseCsvRows(text);
    appState.takes = parsed.length ? parsed : [createTake("Take 1")];
    appState.selectedTakeIndex = 0;
    mergeSavedRolls();
    appState.takes.forEach((t) => ensureCameraDefaults(t));
    persist();
  } catch (e) {
    console.error("Failed to load CSV, falling back to stored/local takes.", e);
    const stored = localStorage.getItem("clapperboard-takes");
    if (stored) {
      try {
        appState.takes = JSON.parse(stored);
        appState.takes.forEach((t) => ensureCameraDefaults(t));
        return;
      } catch {
        // ignore and continue
      }
    }
    const cachedCsv = localStorage.getItem(CSV_CACHE_KEY);
    if (cachedCsv) {
      try {
        appState.takes = parseCsvRows(cachedCsv);
        appState.takes.forEach((t) => ensureCameraDefaults(t));
        persist();
        return;
      } catch {
        // ignore and continue
      }
    }
    appState.takes = [createTake("Take 1")];
  }
}

async function getCsvText() {
  try {
    const text = await fetchCsvWithFallback(["APP - APP.csv", "APP - APP.copy.csv"]);
    localStorage.setItem(CSV_CACHE_KEY, text);
    return text;
  } catch (err) {
    const cached = localStorage.getItem(CSV_CACHE_KEY);
    if (cached) {
      console.warn("Using cached CSV due to fetch error.", err);
      return cached;
    }
    throw err;
  }
}

async function fetchCsvWithFallback(files) {
  let lastErr;
  for (const name of files) {
    try {
      const csvUrl = new URL(name, window.location.href);
      const res = await fetch(csvUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("CSV fetch failed");
}

function parseCsvRows(text) {
  let rows = parseCsv(text, ";");
  if ((rows[1]?.length || 0) < 5) {
    rows = parseCsv(text, ",");
  }
  const dataRows = rows.slice(2).filter((r) => r.some((cell) => cell && cell.trim()));
  const takeMap = new Map();
  dataRows.forEach((row) => {
    const takeLabel = (row[4] || "").trim();
    const match = takeLabel.match(/take\s*(\d+)/i);
    const num = match ? parseInt(match[1], 10) : null;
    if (Number.isFinite(num) && num >= 1 && num <= 64 && !takeMap.has(num)) {
      takeMap.set(num, createTakeFromRow(row, num));
    }
  });
  const ordered = Array.from(takeMap.keys()).sort((a, b) => a - b);
  return ordered.map((n) => takeMap.get(n)).slice(0, 64);
}

function mergeSavedRolls() {
  const stored = localStorage.getItem("clapperboard-takes");
  if (!stored) return;
  try {
    const saved = JSON.parse(stored);
    appState.takes.forEach((t) => {
      const match = saved.find((s) => s.id === t.id || s.name === t.name);
      if (match) {
        t.rolls = match.rolls || [];
        t.startedAt = match.startedAt || null;
        t.cameras = mergeCameraState(match.cameras);
      } else {
        t.cameras = t.cameras || buildCameraState();
      }
      ensureCameraDefaults(t);
    });
  } catch (e) {
    console.warn("Could not merge saved rolls", e);
  }
}

function parseCsv(text, delimiter = ",") {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const char = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        i += 2;
        continue;
      }
      if (char === '"') {
        inQuotes = false;
        i += 1;
        continue;
      }
      field += char;
      i += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }

    if (char === delimiter) {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }

    if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 1;
      continue;
    }

    if (char === "\r" && next === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 2;
      continue;
    }

    if (char === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 1;
      continue;
    }

    field += char;
    i += 1;
  }
  row.push(field);
  rows.push(row);
  return rows;
}

function goToStage(stage) {
  cleanupStage();
  appState.stage = stage;
  if (stage === "stageCam") {
    appState.cameraSelectionIndex = 0;
  }
  statusStage.textContent = stageLabel(stage);
  renderStage(stage);
  if (stage === "stage4") {
    document.body.classList.add("hide-chrome");
  } else {
    document.body.classList.remove("hide-chrome");
  }
}

function stageLabel(stage) {
  switch (stage) {
    case "stage1":
      return "Menu";
    case "stage2":
      return "Take Info";
    case "stage3":
      return "Countdown";
    case "stage4":
      return "Chroma";
    case "stage4b":
      return "Silence";
    case "stage5":
      return "Voice Notes";
    case "stage6":
      return "Complete";
    case "stageCam":
      return "Cameras";
    case "stageMap":
      return "Mapper";
    default:
      return stage;
  }
}

function cleanupStage() {
  if (appState.countdownInterval) {
    clearInterval(appState.countdownInterval);
    appState.countdownInterval = null;
  }
  resetMetronomeState();
  if (appState.stage !== "stage5") {
    stopListening();
  }
  if (!appState.currentTakeId) {
    stopTakeTimer();
  }
  // Reset to menu if no takes loaded to avoid blank screen
  if (appState.stage === "stage1" && (!appState.takes || appState.takes.length === 0)) {
    appState.takes = [createTake("Take 1")];
  }
  if (appState.mapperKeyHandler) {
    document.removeEventListener("keydown", appState.mapperKeyHandler);
    appState.mapperKeyHandler = null;
  }
  stopHoldProgress(true);
  stopFinishHold(true);
}

function renderStage(stage) {
  const tpl = templates[stage];
  if (!tpl) return;
  const view = tpl.content.cloneNode(true);
  stageContainer.innerHTML = "";
  stageContainer.appendChild(view);
  updateStatus();

  switch (stage) {
    case "stage1":
      renderStage1();
      break;
    case "stageCam":
      renderStageCam();
      break;
    case "stage2":
      renderStage2();
      break;
    case "stage3":
      renderStage3();
      break;
    case "stage4":
      renderStage4();
      break;
    case "stage4b":
      renderStage4b();
      break;
    case "stage5":
      renderStage5();
      break;
    case "stage6":
      renderStage6();
      break;
    case "stageMap":
      renderStageMap();
      break;
  }
}

function renderStage1() {
  const listEl = document.getElementById("take-list");
  listEl.innerHTML = "";
  if (appState.selectedTakeIndex >= appState.takes.length) {
    appState.selectedTakeIndex = 0;
  }
  appState.takes.forEach((take, idx) => {
    const card = document.createElement("div");
    card.className = "take-card";
    if (take.status === "good") card.classList.add("status-good");
    if (take.status === "bad") card.classList.add("status-bad");
    if (idx === appState.selectedTakeIndex) {
      card.classList.add("selected");
    }
    card.innerHTML = `
      <h3>${take.name}</h3>
      <div class="meta">${(take.music && take.music.hack) || ""}</div>
      <div class="meta">${(take.schedule && take.schedule.dia) || ""} ${(take.schedule && take.schedule.hora) || ""}</div>
    `;
    card.addEventListener("click", () => {
      selectTake(idx);
      appState.currentTakeId = take.id;
      ensureTakeStart();
      goToStage("stageCam");
    });
    card.dataset.index = idx;
    listEl.appendChild(card);
  });

  const addBtn = document.getElementById("add-take-btn");
  const input = document.getElementById("new-take-name");
  addBtn.addEventListener("click", () => {
    const name = input.value.trim();
    if (!name) return;
    const newTake = createTake(name);
    appState.takes.push(newTake);
    persist();
    input.value = "";
    renderStage("stage1");
  });

  const mapperBtn = document.getElementById("open-mapper-btn");
  mapperBtn.addEventListener("click", () => {
    goToStage("stageMap");
  });

  const clearBtn = document.getElementById("clear-all-btn");
  clearBtn.addEventListener("click", () => {
    clearAllData();
  });

  const importBtn = document.getElementById("import-takes-btn");
  importBtn.addEventListener("click", () => {
    importTakes();
  });
}

function renderStageCam() {
  const take = currentTake();
  if (!take) return;
  ensureTakeStart();
  ensureCameraDefaults(take);
  if (!appState.cameraOptionMode) {
    appState.cameraOptionIndex = 0;
    appState.activeCameraOptions = null;
  }
  const title = document.getElementById("camera-stage-title");
  if (title) title.textContent = take.name;
  const list = document.getElementById("camera-list");
  if (!list) return;
  const cameraItems = stageCameraItems();
  if (appState.simpleCameraMode) {
    appState.cameraSelectionIndex = 0; // start on stop-all to let you turn off timers first
  }
  if (appState.cameraSelectionIndex >= cameraItems.length) {
    appState.cameraSelectionIndex = 0;
  }
  list.innerHTML = "";
  cameraItems.forEach((cam, idx) => {
    const camState = take.cameras?.[cam.id] || { startedAt: null };
    const elapsed = camState.startedAt ? formatTimecode(Date.now() - camState.startedAt) : "Not started";
    const card = document.createElement("div");
    card.className = "camera-card";
    card.dataset.cam = cam.id;
    if (cam.id === "continue") {
      card.classList.add("continue-card");
    }
    if (idx === appState.cameraSelectionIndex) {
      card.classList.add("selected");
    }
    card.dataset.index = idx;
    if (cam.id === "continue") {
      const statusText = appState.simpleCameraMode ? "Press NEXT to start next roll" : "Hold RIGHT to continue";
      card.innerHTML = `
        <div class="cam-card-header">
          <div>
            <div class="cam-name">${cam.name}</div>
            <div class="cam-status">${statusText}</div>
          </div>
        </div>
      `;
    } else if (cam.id === "stop-all") {
      card.classList.add("stop-all-card");
      card.innerHTML = `
        <div class="cam-card-header">
          <div>
            <div class="cam-name">${cam.name}</div>
            <div class="cam-status">Stops every camera timer from the last roll</div>
          </div>
        </div>
      `;
    } else if (cam.id === "open-full") {
      card.classList.add("stop-all-card");
      card.innerHTML = `
        <div class="cam-card-header">
          <div>
            <div class="cam-name">${cam.name}</div>
            <div class="cam-status">Return to full camera controls</div>
          </div>
        </div>
      `;
    } else {
      const actionText = camState.startedAt ? "Mark Again" : "Mark Recording Start";
      card.innerHTML = `
        <div class="cam-card-header">
          <div>
            <div class="cam-name">${cam.name}</div>
            <div class="cam-status" id="cam-status-${cam.id}">${camState.startedAt ? "Recording" : "Waiting"}</div>
          </div>
          <div class="cam-timer" id="cam-timer-${cam.id}">${elapsed}</div>
        </div>
        <div class="cam-actions">
          <button class="start-cam-btn" data-cam="${cam.id}">${appState.simpleCameraMode ? "Mark Start" : actionText}</button>
          ${appState.simpleCameraMode ? '<button class="stop-cam-btn" data-cam="' + cam.id + '">Stop</button>' : ""}
        </div>
        ${cam.id.startsWith("gopro") && !appState.simpleCameraMode ? renderGoproOptions(cam.id, camState) : ""}
        ${cam.id === "android" && !appState.simpleCameraMode ? renderAndroidOptions(cam.id, camState) : ""}
        ${cam.id === "iphone" && !appState.simpleCameraMode ? renderIphoneOptions(cam.id, camState) : ""}
        ${cam.id === "blackmagic" && !appState.simpleCameraMode ? renderBlackmagicOptions(cam.id, camState) : ""}
      `;
    }
    card.addEventListener("click", () => selectCameraCard(idx));
    if (cam.id === "continue") {
      card.addEventListener("click", () => handleCameraActivation(cam.id));
    } else if (cam.id === "stop-all") {
      card.addEventListener("click", () => handleCameraActivation(cam.id));
    } else if (cam.id === "open-full") {
      card.addEventListener("click", () => handleCameraActivation(cam.id));
    } else {
      const startBtn = card.querySelector(".start-cam-btn");
      if (startBtn) {
        startBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (cam.id.startsWith("gopro") && !appState.simpleCameraMode) {
            startGoproRecording(cam.id);
          } else if (cam.id === "android" && !appState.simpleCameraMode) {
            startAndroidRecording(cam.id);
          } else if (cam.id === "iphone" && !appState.simpleCameraMode) {
            startIphoneRecording(cam.id);
          } else if (cam.id === "blackmagic" && !appState.simpleCameraMode) {
            startBlackmagicRecording(cam.id);
          } else {
            handleCameraActivation(cam.id);
          }
        });
      }
      const stopBtn = card.querySelector(".stop-cam-btn");
      if (stopBtn) {
        stopBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          stopCameraRecording(cam.id);
        });
      }
      if (cam.id.startsWith("gopro") && !appState.simpleCameraMode) {
        wireGoproOptions(card, cam.id);
      }
      if (cam.id === "android" && !appState.simpleCameraMode) {
        wireAndroidOptions(card, cam.id);
      }
      if (cam.id === "iphone" && !appState.simpleCameraMode) {
        wireIphoneOptions(card, cam.id);
      }
      if (cam.id === "blackmagic" && !appState.simpleCameraMode) {
        wireBlackmagicOptions(card, cam.id);
      }
    }
    list.appendChild(card);
  });
  if (appState.cameraOptionMode) {
    const cam = stageCameraItems()[appState.cameraSelectionIndex];
    if (cam) {
      if (cam.id.startsWith("gopro")) highlightGoproOption(cam.id);
      if (cam.id === "android") highlightAndroidOption(cam.id);
      if (cam.id === "iphone") highlightIphoneOption(cam.id);
      if (cam.id === "blackmagic") highlightBlackmagicOption(cam.id);
    }
  }
}

function enterCameraOptionMode(cam) {
  if (appState.simpleCameraMode) return handleCameraActivation(cam.id);
  if (cam.id.startsWith("gopro")) {
    appState.cameraOptionMode = true;
    appState.activeCameraOptions = buildGoproOptionList(cam.id);
    appState.cameraOptionIndex = 0;
    highlightGoproOption(cam.id);
  } else if (cam.id === "android") {
    appState.cameraOptionMode = true;
    appState.activeCameraOptions = buildAndroidOptionList(cam.id);
    appState.cameraOptionIndex = 0;
    highlightAndroidOption(cam.id);
  } else if (cam.id === "iphone") {
    appState.cameraOptionMode = true;
    appState.activeCameraOptions = buildIphoneOptionList(cam.id);
    appState.cameraOptionIndex = 0;
    highlightIphoneOption(cam.id);
  } else if (cam.id === "blackmagic") {
    appState.cameraOptionMode = true;
    appState.activeCameraOptions = buildBlackmagicOptionList(cam.id);
    appState.cameraOptionIndex = 0;
    highlightBlackmagicOption(cam.id);
  } else {
    handleCameraActivation(cam.id);
  }
}

function exitCameraOptionMode() {
  appState.cameraOptionMode = false;
  appState.activeCameraOptions = null;
  appState.cameraOptionIndex = 0;
  const cards = document.querySelectorAll(".camera-card");
  cards.forEach((c) => c.classList.remove("option-focus"));
}

function buildGoproOptionList(camId) {
  return [
    { type: "heat", values: [25, 35] },
    { type: "resolution", values: ["1080", "2.7K"] },
    { type: "memory", values: [32, 64] },
    { type: "record", values: ["record"] },
  ];
}

function highlightGoproOption(camId) {
  const card = document.querySelector(`.camera-card[data-cam="${camId}"]`);
  if (!card) return;
  const opts = card.querySelectorAll(".gopro-row");
  opts.forEach((row, idx) => {
    row.classList.toggle("option-focus", idx === appState.cameraOptionIndex);
  });
}

function buildAndroidOptionList() {
  return [
    { type: "battery" },
    { type: "powerbank" },
    { type: "resolution" },
    { type: "record" },
  ];
}

function highlightAndroidOption(camId) {
  const card = document.querySelector(`.camera-card[data-cam="${camId}"]`);
  if (!card) return;
  const opts = card.querySelectorAll(".android-row");
  opts.forEach((row, idx) => {
    row.classList.toggle("option-focus", idx === appState.cameraOptionIndex);
  });
}

function buildIphoneOptionList() {
  return [
    { type: "battery" },
    { type: "powerbank" },
    { type: "resolution" },
    { type: "record" },
  ];
}

function highlightIphoneOption(camId) {
  const card = document.querySelector(`.camera-card[data-cam="${camId}"]`);
  if (!card) return;
  const opts = card.querySelectorAll(".iphone-row");
  opts.forEach((row, idx) => {
    row.classList.toggle("option-focus", idx === appState.cameraOptionIndex);
  });
}

function buildBlackmagicOptionList() {
  return [
    { type: "power" },
    { type: "mode" },
    { type: "record" },
  ];
}

function highlightBlackmagicOption(camId) {
  const card = document.querySelector(`.camera-card[data-cam="${camId}"]`);
  if (!card) return;
  const opts = card.querySelectorAll(".blackmagic-row");
  opts.forEach((row, idx) => {
    row.classList.toggle("option-focus", idx === appState.cameraOptionIndex);
  });
}

function moveCameraOptionFocus(delta) {
  const cam = stageCameraItems()[appState.cameraSelectionIndex];
  if (!cam || (!cam.id.startsWith("gopro") && cam.id !== "android" && cam.id !== "iphone" && cam.id !== "blackmagic")) return;
  const opts =
    appState.activeCameraOptions ||
    (cam.id.startsWith("gopro")
      ? buildGoproOptionList(cam.id)
      : cam.id === "android"
      ? buildAndroidOptionList(cam.id)
      : cam.id === "iphone"
      ? buildIphoneOptionList(cam.id)
      : buildBlackmagicOptionList(cam.id));
  appState.activeCameraOptions = opts;
  appState.cameraOptionIndex = clamp(appState.cameraOptionIndex + delta, 0, opts.length - 1);
  if (cam.id.startsWith("gopro")) {
    highlightGoproOption(cam.id);
  } else if (cam.id === "android") {
    highlightAndroidOption(cam.id);
  } else if (cam.id === "iphone") {
    highlightIphoneOption(cam.id);
  } else if (cam.id === "blackmagic") {
    highlightBlackmagicOption(cam.id);
  }
}

function changeCurrentCameraOption(delta) {
  const cam = stageCameraItems()[appState.cameraSelectionIndex];
  if (!cam || (!cam.id.startsWith("gopro") && cam.id !== "android" && cam.id !== "iphone" && cam.id !== "blackmagic")) return;
  const opts =
    appState.activeCameraOptions ||
    (cam.id.startsWith("gopro")
      ? buildGoproOptionList(cam.id)
      : cam.id === "android"
      ? buildAndroidOptionList(cam.id)
      : cam.id === "iphone"
      ? buildIphoneOptionList(cam.id)
      : buildBlackmagicOptionList(cam.id));
  appState.activeCameraOptions = opts;
  const current = opts[appState.cameraOptionIndex] || opts[0];
  if (!current) return;
  if (cam.id.startsWith("gopro")) {
    if (current.type === "record") {
      startGoproRecording(cam.id);
    } else {
      cycleGoproValue(cam.id, current.type, delta);
    }
  } else if (cam.id === "android") {
    if (current.type === "record") {
      startAndroidRecording(cam.id);
    } else {
      cycleAndroidValue(cam.id, current.type, delta);
    }
  } else if (cam.id === "iphone") {
    if (current.type === "record") {
      startIphoneRecording(cam.id);
    } else {
      cycleIphoneValue(cam.id, current.type, delta);
    }
  } else if (cam.id === "blackmagic") {
    if (current.type === "record") {
      startBlackmagicRecording(cam.id);
    } else {
      cycleBlackmagicValue(cam.id, current.type, delta);
    }
  }
}

function cycleGoproValue(camId, type, delta) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.gopro) return;
  const g = cam.gopro;
  const wrap = (arr, cur, delta) => {
    const idx = arr.findIndex((v) => String(v) === String(cur));
    const next = (idx + delta + arr.length) % arr.length;
    return arr[next];
  };
  switch (type) {
    case "heat": {
      const options = [25, 35];
      g.heatMinutes = wrap(options, g.heatMinutes, delta);
      g.heatRemainingMs = g.heatMinutes * 60 * 1000;
      break;
    }
    case "resolution": {
      const options = ["1080", "2.7K"];
      g.resolution = wrap(options, g.resolution, delta);
      break;
    }
    case "memory": {
      const options = [32, 64];
      g.memoryGb = wrap(options, g.memoryGb, delta);
      g.memRemainingGb = g.memoryGb;
      break;
    }
    default:
      break;
  }
  persist();
  renderStageCam();
}

function cycleAndroidValue(camId, type, delta) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.android) return;
  const a = cam.android;
  const wrap = (arr, cur, delta) => {
    const idx = arr.findIndex((v) => String(v) === String(cur));
    const next = (idx + delta + arr.length) % arr.length;
    return arr[next];
  };
  switch (type) {
    case "battery": {
      const val = wrap([25, 50, 75, 100], Math.round(a.batteryPercent / 25) * 25, delta);
      a.batteryPercent = val;
      break;
    }
    case "powerbank": {
      a.powerbank = !a.powerbank;
      break;
    }
    case "resolution": {
      a.resolution = wrap(["1080", "4K"], a.resolution, delta);
      a.memRemainingGb = 20;
      a.memRemainingMs = a.resolution === "4K" ? 8 * 60 * 1000 : 20 * 60 * 1000;
      break;
    }
    default:
      break;
  }
  persist();
  renderStageCam();
}

function cycleIphoneValue(camId, type, delta) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.iphone) return;
  const a = cam.iphone;
  const wrap = (arr, cur, delta) => {
    const idx = arr.findIndex((v) => String(v) === String(cur));
    const next = (idx + delta + arr.length) % arr.length;
    return arr[next];
  };
  switch (type) {
    case "battery": {
      const val = wrap([25, 50, 75, 100], Math.round(a.batteryPercent / 25) * 25, delta);
      a.batteryPercent = val;
      break;
    }
    case "powerbank": {
      a.powerbank = !a.powerbank;
      break;
    }
    case "resolution": {
      a.resolution = wrap(["1080", "4K"], a.resolution, delta);
      a.memRemainingGb = 90;
      a.memRemainingMs = a.resolution === "4K" ? 40 * 60 * 1000 : 90 * 60 * 1000;
      break;
    }
    default:
      break;
  }
  persist();
  renderStageCam();
}

function cycleBlackmagicValue(camId, type, delta) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.blackmagic) return;
  const b = cam.blackmagic;
  const wrap = (arr, cur, delta) => {
    const idx = arr.findIndex((v) => String(v) === String(cur));
    const next = (idx + delta + arr.length) % arr.length;
    return arr[next];
  };
  switch (type) {
    case "power":
      b.plugged = !b.plugged;
      break;
    case "mode": {
      const modes = [
        "BRAW 3:1",
        "BRAW 5:1",
        "BRAW 8:1",
        "BRAW 12:1",
        "BRAW Q0 (low)",
        "BRAW Q0 (high)",
        "BRAW Q1 (low)",
        "BRAW Q1 (high)",
      ];
      b.mode = wrap(modes, b.mode, delta);
      b.memRemainingGb = b.memRemainingGb || 90;
      break;
    }
    default:
      break;
  }
  persist();
  renderStageCam();
}

function renderIphoneOptions(camId, camState) {
  const a = camState.iphone || {};
  const resOptions = ["1080", "4K"];
  const resButtons = resOptions
    .map(
      (r) =>
        `<button class="iphone-opt ${a.resolution === r ? "active" : ""}" data-type="resolution" data-value="${r}">${r}</button>`
    )
    .join("");
  const pbankButtons = `
    <button class="iphone-opt ${a.powerbank ? "active" : ""}" data-type="powerbank" data-value="on">On</button>
    <button class="iphone-opt ${!a.powerbank ? "active" : ""}" data-type="powerbank" data-value="off">Off</button>
  `;
  return `
    <div class="iphone-options" data-id="${camId}">
      <div class="iphone-row">
        <div class="iphone-label">Battery</div>
        <input type="range" min="1" max="100" value="${a.batteryPercent}" class="iphone-battery" data-type="battery" />
        <div class="iphone-readout" id="iphone-batt-${camId}">${a.batteryPercent.toFixed(0)}%</div>
      </div>
      <div class="iphone-row">
        <div class="iphone-label">Powerbank</div>
        <div class="iphone-buttons">${pbankButtons}</div>
      </div>
      <div class="iphone-row">
        <div class="iphone-label">Resolution</div>
        <div class="iphone-buttons">${resButtons}</div>
      </div>
      <div class="iphone-row">
        <div class="iphone-label">Memory</div>
        <div class="iphone-readout" id="iphone-mem-${camId}">${formatMinutesRemaining(a.memRemainingMs)} | ${formatGbRemaining(a.memRemainingGb)}</div>
      </div>
      <div class="iphone-row record-row">
        <button class="gopro-record-btn" data-cam="${camId}">Record</button>
      </div>
    </div>
  `;
}

function wireIphoneOptions(card, camId) {
  const resBtns = card.querySelectorAll(".iphone-opt");
  resBtns.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const type = btn.dataset.type;
      const value = btn.dataset.value;
      setIphoneOption(camId, type, value);
      renderStageCam();
    });
  });
  const slider = card.querySelector(".iphone-battery");
  if (slider) {
    slider.addEventListener("input", (e) => {
      e.stopPropagation();
      setIphoneOption(camId, "battery", e.target.value);
      const readout = document.getElementById(`iphone-batt-${camId}`);
      if (readout) readout.textContent = `${parseFloat(e.target.value).toFixed(0)}%`;
    });
  }
  const recBtn = card.querySelector(".gopro-record-btn");
  if (recBtn) {
    recBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      startIphoneRecording(camId);
    });
  }
}

function setIphoneOption(camId, type, value) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.iphone) return;
  const a = cam.iphone;
  switch (type) {
    case "resolution":
      a.resolution = value;
      a.memRemainingGb = 90;
      a.memRemainingMs = value === "4K" ? 40 * 60 * 1000 : 90 * 60 * 1000;
      break;
    case "battery":
      a.batteryPercent = clamp(parseFloat(value) || 100, 1, 100);
      break;
    case "powerbank":
      a.powerbank = value === "on";
      break;
    default:
      break;
  }
  persist();
}

function startIphoneRecording(camId) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.iphone) return;
  const a = cam.iphone;
  if (a.intervalId) clearInterval(a.intervalId);
  a.memRemainingGb = 90;
  a.memRemainingMs = a.resolution === "4K" ? 40 * 60 * 1000 : 90 * 60 * 1000;
  a.recording = true;
  cam.startedAt = Date.now();
  a.intervalId = setInterval(() => tickIphone(camId), 1000);
  persist();
  updateIphoneDisplays(camId, a);
  updateCameraTimers(take);
}

function stopIphoneRecording(camId, reset = false) {
  const take = currentTake();
  if (!take || !take.cameras || !take.cameras[camId]) return;
  const cam = take.cameras[camId];
  const a = cam.iphone;
  if (!a) return;
  if (a.intervalId) {
    clearInterval(a.intervalId);
    a.intervalId = null;
  }
  a.recording = false;
  if (reset) {
    a.memRemainingGb = 90;
    a.memRemainingMs = a.resolution === "4K" ? 40 * 60 * 1000 : 90 * 60 * 1000;
  }
  ensureIphoneTicker(camId, take);
  persist();
  updateIphoneDisplays(camId, a);
}

function tickIphone(camId) {
  const take = currentTake() || findTakeWithCamera(camId);
  if (!take || !take.cameras || !take.cameras[camId]) return;
  const cam = take.cameras[camId];
  const a = cam.iphone;
  if (!a) return;
  if (!a.powerbank) {
    const minutesToZero = a.recording ? (a.resolution === "4K" ? 75 : 120) : 400;
    const drainPerSec = 100 / (minutesToZero * 60);
    a.batteryPercent = Math.max(0, a.batteryPercent - drainPerSec);
  }
  if (a.recording) {
    a.memRemainingMs = Math.max(0, a.memRemainingMs - 1000);
    const rateGbPerSec = (a.resolution === "4K" ? 55 : 16) / 8 / 1024;
    a.memRemainingGb = Math.max(0, a.memRemainingGb - rateGbPerSec);
    if (a.batteryPercent <= 0 || a.memRemainingMs <= 0 || a.memRemainingGb <= 0) {
      stopIphoneRecording(camId, false);
    }
  }
  persist();
  updateIphoneDisplays(camId, a);
}

function updateIphoneDisplays(camId, iphone) {
  const memEl = document.getElementById(`iphone-mem-${camId}`);
  if (memEl) {
    memEl.textContent = `${formatMinutesRemaining(iphone.memRemainingMs)} | ${formatGbRemaining(iphone.memRemainingGb)}`;
    memEl.classList.toggle("warning", iphone.memRemainingMs <= 5 * 60 * 1000 || iphone.memRemainingGb <= 5);
  }
  const battEl = document.getElementById(`iphone-batt-${camId}`);
  if (battEl) {
    battEl.textContent = `${iphone.batteryPercent.toFixed(0)}%`;
    const warn = !iphone.powerbank && iphone.batteryPercent <= 5;
    battEl.classList.toggle("warning", warn);
  }
}

function renderGoproOptions(camId, camState) {
  const g = camState.gopro || {};
  const heatOptions = [25, 35];
  const resOptions = ["1080", "2.7K"];
  const memOptions = [32, 64];
  const heatButtons = heatOptions
    .map(
      (m) =>
        `<button class="gopro-opt ${g.heatMinutes === m ? "active" : ""}" data-type="heat" data-value="${m}">${m}m</button>`
    )
    .join("");
  const resButtons = resOptions
    .map(
      (r) =>
        `<button class="gopro-opt ${g.resolution === r ? "active" : ""}" data-type="resolution" data-value="${r}">${r}</button>`
    )
    .join("");
  const memButtons = memOptions
    .map(
      (m) =>
        `<button class="gopro-opt ${g.memoryGb === m ? "active" : ""}" data-type="memory" data-value="${m}">${m} GB</button>`
    )
    .join("");
  const heatText = formatMinutesRemaining(g.heatRemainingMs);
  const memText = formatGbRemaining(g.memRemainingGb);
  return `
    <div class="gopro-options" data-id="${camId}">
      <div class="gopro-row">
        <div class="gopro-label">Heat</div>
        <div class="gopro-buttons">${heatButtons}</div>
        <div class="gopro-readout" id="gopro-heat-${camId}">${heatText}</div>
      </div>
      <div class="gopro-row">
        <div class="gopro-label">Resolution</div>
        <div class="gopro-buttons">${resButtons}</div>
      </div>
      <div class="gopro-row">
        <div class="gopro-label">Memory</div>
        <div class="gopro-buttons">${memButtons}</div>
        <div class="gopro-readout" id="gopro-mem-${camId}">${memText}</div>
      </div>
      <div class="gopro-row record-row">
        <button class="gopro-record-btn" data-cam="${camId}">Record</button>
      </div>
    </div>
  `;
}

function wireGoproOptions(card, camId) {
  const buttons = card.querySelectorAll(".gopro-opt");
  buttons.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const type = btn.dataset.type;
      const value = btn.dataset.value;
      setGoproOption(camId, type, value);
      renderStageCam();
    });
  });
  const recBtn = card.querySelector(".gopro-record-btn");
  if (recBtn) {
    recBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      startGoproRecording(camId);
    });
  }
}

function setGoproOption(camId, type, value) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.gopro) return;
  const g = cam.gopro;
  switch (type) {
    case "heat":
      g.heatMinutes = parseInt(value, 10) || 25;
      g.heatRemainingMs = g.heatMinutes * 60 * 1000;
      break;
    case "resolution":
      g.resolution = value;
      break;
    case "memory":
      g.memoryGb = parseInt(value, 10) || 32;
      g.memRemainingGb = g.memoryGb;
      break;
    default:
      break;
  }
  persist();
}

function startGoproRecording(camId) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.gopro) return;
  const g = cam.gopro;
  if (g.intervalId) {
    clearInterval(g.intervalId);
  }
  if (g.cooldownIntervalId) {
    clearInterval(g.cooldownIntervalId);
    g.cooldownIntervalId = null;
  }
  g.cooldownRemainingMs = 0;
  g.heatRemainingMs = g.heatMinutes * 60 * 1000;
  g.memRemainingGb = g.memoryGb;
  g.recording = true;
  cam.startedAt = Date.now();
  g.intervalId = setInterval(() => tickGopro(camId), 1000);
  persist();
  updateGoproDisplays(camId, g);
  updateCameraTimers(take);
}

function stopGoproRecording(camId, reset = false) {
  const take = currentTake();
  if (!take || !take.cameras || !take.cameras[camId]) return;
  const cam = take.cameras[camId];
  const g = cam.gopro;
  if (!g) return;
  if (g.intervalId) {
    clearInterval(g.intervalId);
    g.intervalId = null;
  }
  g.recording = false;
  if (reset) {
    g.heatRemainingMs = g.heatMinutes * 60 * 1000;
    g.memRemainingGb = g.memoryGb;
    g.cooldownRemainingMs = 15 * 60 * 1000;
    if (!g.cooldownIntervalId) {
      g.cooldownIntervalId = setInterval(() => tickGoproCooldown(camId), 1000);
    }
  }
  persist();
  updateGoproDisplays(camId, g);
}

function tickGopro(camId) {
  const take = currentTake();
  if (!take || !take.cameras || !take.cameras[camId]) return;
  const cam = take.cameras[camId];
  const g = cam.gopro;
  if (!g) return;
  g.heatRemainingMs = Math.max(0, g.heatRemainingMs - 1000);
  const rateGbPerSec = g.resolution === "2.7K" ? 60 / 8 / 1024 : 16 / 8 / 1024; // convert Mbps to GB/s
  g.memRemainingGb = Math.max(0, g.memRemainingGb - rateGbPerSec);
  if (g.heatRemainingMs === 0 || g.memRemainingGb <= 0) {
    stopGoproRecording(camId, false);
  }
  persist();
  updateGoproDisplays(camId, g);
}

function tickGoproCooldown(camId) {
  const take = currentTake() || findTakeWithCamera(camId);
  if (!take || !take.cameras || !take.cameras[camId]) return;
  const cam = take.cameras[camId];
  const g = cam.gopro;
  if (!g) return;
  g.cooldownRemainingMs = Math.max(0, (g.cooldownRemainingMs || 0) - 1000);
  if (g.cooldownRemainingMs === 0 && g.cooldownIntervalId) {
    clearInterval(g.cooldownIntervalId);
    g.cooldownIntervalId = null;
  }
  persist();
  updateCooldownChip(camId, g);
  updateCameraTimers(take);
}

function updateGoproDisplays(camId, gopro) {
  const heatEl = document.getElementById(`gopro-heat-${camId}`);
  const memEl = document.getElementById(`gopro-mem-${camId}`);
  if (heatEl) {
    heatEl.textContent = formatMinutesRemaining(gopro.heatRemainingMs);
    heatEl.classList.toggle("warning", gopro.heatRemainingMs <= 5 * 60 * 1000);
  }
  if (memEl) {
    memEl.textContent = formatGbRemaining(gopro.memRemainingGb);
    memEl.classList.toggle("warning", gopro.memRemainingGb <= 5);
  }
}

function updateCooldownChip(camId, gopro) {
  const cooldownEl = document.getElementById(`cooldown-${camId}`);
  if (cooldownEl) {
    if (gopro.cooldownRemainingMs > 0) {
      cooldownEl.textContent = `Cooldown: ${formatMinutesRemaining(gopro.cooldownRemainingMs)}`;
      cooldownEl.classList.add("cooling");
    } else {
      cooldownEl.textContent = "";
      cooldownEl.classList.remove("cooling");
    }
  }
  updateCameraTimers();
}

function findTakeWithCamera(camId) {
  return appState.takes.find((t) => t.cameras && t.cameras[camId]);
}

function renderAndroidOptions(camId, camState) {
  const a = camState.android || {};
  const resOptions = ["1080", "4K"];
  const resButtons = resOptions
    .map(
      (r) =>
        `<button class="android-opt ${a.resolution === r ? "active" : ""}" data-type="resolution" data-value="${r}">${r}</button>`
    )
    .join("");
  const pbankButtons = `
    <button class="android-opt ${a.powerbank ? "active" : ""}" data-type="powerbank" data-value="on">On</button>
    <button class="android-opt ${!a.powerbank ? "active" : ""}" data-type="powerbank" data-value="off">Off</button>
  `;
  return `
    <div class="android-options" data-id="${camId}">
      <div class="android-row">
        <div class="android-label">Battery</div>
        <input type="range" min="1" max="100" value="${a.batteryPercent}" class="android-battery" data-type="battery" />
        <div class="android-readout" id="android-batt-${camId}">${a.batteryPercent.toFixed(0)}%</div>
      </div>
      <div class="android-row">
        <div class="android-label">Powerbank</div>
        <div class="android-buttons">${pbankButtons}</div>
      </div>
      <div class="android-row">
        <div class="android-label">Resolution</div>
        <div class="android-buttons">${resButtons}</div>
      </div>
      <div class="android-row">
        <div class="android-label">Memory</div>
        <div class="android-readout" id="android-mem-${camId}">${formatMinutesRemaining(a.memRemainingMs)} | ${formatGbRemaining(a.memRemainingGb)}</div>
      </div>
      <div class="android-row record-row">
        <button class="gopro-record-btn" data-cam="${camId}">Record</button>
      </div>
    </div>
  `;
}

function wireAndroidOptions(card, camId) {
  const resBtns = card.querySelectorAll(".android-opt");
  resBtns.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const type = btn.dataset.type;
      const value = btn.dataset.value;
      setAndroidOption(camId, type, value);
      renderStageCam();
    });
  });
  const slider = card.querySelector(".android-battery");
  if (slider) {
    slider.addEventListener("input", (e) => {
      e.stopPropagation();
      setAndroidOption(camId, "battery", e.target.value);
      const readout = document.getElementById(`android-batt-${camId}`);
      if (readout) readout.textContent = `${parseFloat(e.target.value).toFixed(0)}%`;
    });
  }
  const recBtn = card.querySelector(".gopro-record-btn");
  if (recBtn) {
    recBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      startAndroidRecording(camId);
    });
  }
}

function setAndroidOption(camId, type, value) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.android) return;
  const a = cam.android;
  switch (type) {
    case "resolution":
      a.resolution = value;
      a.memRemainingGb = 20;
      a.memRemainingMs = value === "4K" ? 8 * 60 * 1000 : 20 * 60 * 1000;
      break;
    case "battery":
      a.batteryPercent = clamp(parseFloat(value) || 100, 1, 100);
      break;
    case "powerbank":
      a.powerbank = value === "on";
      break;
    default:
      break;
  }
  persist();
}

function startAndroidRecording(camId) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.android) return;
  const a = cam.android;
  if (a.intervalId) clearInterval(a.intervalId);
  a.memRemainingGb = 20;
  a.memRemainingMs = a.resolution === "4K" ? 8 * 60 * 1000 : 20 * 60 * 1000;
  a.recording = true;
  cam.startedAt = Date.now();
  a.intervalId = setInterval(() => tickAndroid(camId), 1000);
  persist();
  updateAndroidDisplays(camId, a);
  updateCameraTimers(take);
}

function stopAndroidRecording(camId, reset = false) {
  const take = currentTake();
  if (!take || !take.cameras || !take.cameras[camId]) return;
  const cam = take.cameras[camId];
  const a = cam.android;
  if (!a) return;
  if (a.intervalId) {
    clearInterval(a.intervalId);
    a.intervalId = null;
  }
  a.recording = false;
  if (reset) {
    a.memRemainingGb = 20;
    a.memRemainingMs = a.resolution === "4K" ? 8 * 60 * 1000 : 20 * 60 * 1000;
  }
  persist();
  updateAndroidDisplays(camId, a);
}

function tickAndroid(camId) {
  const take = currentTake() || findTakeWithCamera(camId);
  if (!take || !take.cameras || !take.cameras[camId]) return;
  const cam = take.cameras[camId];
  const a = cam.android;
  if (!a) return;
  if (!a.powerbank) {
    const minutesToZero = a.recording ? (a.resolution === "4K" ? 40 : 60) : 120;
    const drainPerSec = 100 / (minutesToZero * 60);
    a.batteryPercent = Math.max(0, a.batteryPercent - drainPerSec);
  }
  if (a.recording) {
    a.memRemainingMs = Math.max(0, a.memRemainingMs - 1000);
    const rateGbPerSec = (a.resolution === "4K" ? 45 : 16) / 8 / 1024;
    a.memRemainingGb = Math.max(0, a.memRemainingGb - rateGbPerSec);
    if (a.batteryPercent <= 0 || a.memRemainingMs <= 0 || a.memRemainingGb <= 0) {
      stopAndroidRecording(camId, false);
    }
  }
  persist();
  updateAndroidDisplays(camId, a);
}

function updateAndroidDisplays(camId, android) {
  const memEl = document.getElementById(`android-mem-${camId}`);
  if (memEl) {
    memEl.textContent = `${formatMinutesRemaining(android.memRemainingMs)} | ${formatGbRemaining(android.memRemainingGb)}`;
    memEl.classList.toggle("warning", android.memRemainingMs <= 5 * 60 * 1000 || android.memRemainingGb <= 5);
  }
  const battEl = document.getElementById(`android-batt-${camId}`);
  if (battEl) {
    battEl.textContent = `${android.batteryPercent.toFixed(0)}%`;
    const warn = !android.powerbank && android.batteryPercent <= 5;
    battEl.classList.toggle("warning", warn);
  }
}

function renderBlackmagicOptions(camId, camState) {
  const b = camState.blackmagic || {};
  const powerButtons = `
    <button class="blackmagic-opt ${!b.plugged ? "active" : ""}" data-type="power" data-value="battery">Battery</button>
    <button class="blackmagic-opt ${b.plugged ? "active" : ""}" data-type="power" data-value="plugged">Plugged</button>
  `;
  const modes = [
    "BRAW 3:1",
    "BRAW 5:1",
    "BRAW 8:1",
    "BRAW 12:1",
    "BRAW Q0 (low)",
    "BRAW Q0 (high)",
    "BRAW Q1 (low)",
    "BRAW Q1 (high)",
  ];
  const modeButtons = modes
    .map(
      (m) =>
        `<button class="blackmagic-opt ${b.mode === m ? "active" : ""}" data-type="mode" data-value="${m}">${m}</button>`
    )
    .join("");
  return `
    <div class="blackmagic-options" data-id="${camId}">
      <div class="blackmagic-row">
        <div class="blackmagic-label">Power</div>
        <div class="blackmagic-buttons">${powerButtons}</div>
        <div class="blackmagic-readout" id="blackmagic-batt-${camId}">${b.plugged ? "Plugged" : formatMinutesRemaining(b.batteryRemainingMs)}</div>
      </div>
      <div class="blackmagic-row">
        <div class="blackmagic-label">Mode</div>
        <div class="blackmagic-buttons">${modeButtons}</div>
      </div>
      <div class="blackmagic-row">
        <div class="blackmagic-label">Memory</div>
        <div class="blackmagic-readout" id="blackmagic-mem-${camId}">${formatGbRemaining(b.memRemainingGb)}</div>
      </div>
      <div class="blackmagic-row record-row">
        <button class="gopro-record-btn" data-cam="${camId}">Record</button>
      </div>
    </div>
  `;
}

function wireBlackmagicOptions(card, camId) {
  const btns = card.querySelectorAll(".blackmagic-opt");
  btns.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const type = btn.dataset.type;
      const value = btn.dataset.value;
      setBlackmagicOption(camId, type, value);
      renderStageCam();
    });
  });
  const recBtn = card.querySelector(".gopro-record-btn");
  if (recBtn) {
    recBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      startBlackmagicRecording(camId);
    });
  }
}

function setBlackmagicOption(camId, type, value) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.blackmagic) return;
  const b = cam.blackmagic;
  switch (type) {
    case "power":
      b.plugged = value === "plugged";
      break;
    case "mode":
      b.mode = value;
      break;
    default:
      break;
  }
  persist();
}

function startBlackmagicRecording(camId) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  const cam = take.cameras[camId];
  if (!cam || !cam.blackmagic) return;
  const b = cam.blackmagic;
  if (b.intervalId) clearInterval(b.intervalId);
  b.memRemainingGb = b.memRemainingGb || 90;
  b.batteryRemainingMs = b.plugged ? b.batteryRemainingMs : 40 * 60 * 1000;
  b.recording = true;
  cam.startedAt = Date.now();
  b.intervalId = setInterval(() => tickBlackmagic(camId), 1000);
  persist();
  updateBlackmagicDisplays(camId, b);
  updateCameraTimers(take);
}

function stopBlackmagicRecording(camId, reset = false) {
  const take = currentTake();
  if (!take || !take.cameras || !take.cameras[camId]) return;
  const cam = take.cameras[camId];
  const b = cam.blackmagic;
  if (!b) return;
  if (b.intervalId) {
    clearInterval(b.intervalId);
    b.intervalId = null;
  }
  b.recording = false;
  if (reset) {
    b.memRemainingGb = 90;
    b.batteryRemainingMs = b.plugged ? b.batteryRemainingMs : 40 * 60 * 1000;
  }
  persist();
  updateBlackmagicDisplays(camId, b);
}

function tickBlackmagic(camId) {
  const take = currentTake() || findTakeWithCamera(camId);
  if (!take || !take.cameras || !take.cameras[camId]) return;
  const cam = take.cameras[camId];
  const b = cam.blackmagic;
  if (!b) return;
  if (b.recording) {
    const rate = blackmagicRateGbPerSec(b.mode);
    b.memRemainingGb = Math.max(0, b.memRemainingGb - rate);
    if (!b.plugged) {
      b.batteryRemainingMs = Math.max(0, b.batteryRemainingMs - 1000);
    }
    if ((!b.plugged && b.batteryRemainingMs <= 0) || b.memRemainingGb <= 0) {
      stopBlackmagicRecording(camId, false);
    }
  }
  persist();
  updateBlackmagicDisplays(camId, b);
}

function blackmagicRateGbPerSec(mode) {
  const map = {
    "BRAW 3:1": 0.135,
    "BRAW 5:1": 0.0817,
    "BRAW 8:1": 0.05,
    "BRAW 12:1": 0.0333,
    "BRAW Q0 (low)": 0.04,
    "BRAW Q0 (high)": 0.16,
    "BRAW Q1 (low)": 0.02,
    "BRAW Q1 (high)": 0.08,
  };
  return map[mode] || 0.05;
}

function updateBlackmagicDisplays(camId, bm) {
  const battEl = document.getElementById(`blackmagic-batt-${camId}`);
  if (battEl) {
    battEl.textContent = bm.plugged ? "Plugged" : formatMinutesRemaining(bm.batteryRemainingMs);
    battEl.classList.toggle("warning", !bm.plugged && bm.batteryRemainingMs <= 5 * 60 * 1000);
  }
  const memEl = document.getElementById(`blackmagic-mem-${camId}`);
  if (memEl) {
    memEl.textContent = formatGbRemaining(bm.memRemainingGb);
    memEl.classList.toggle("warning", bm.memRemainingGb <= 5);
  }
}

function formatMinutesRemaining(ms) {
  if (!Number.isFinite(ms)) return "--:--";
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSec / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (totalSec % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function formatGbRemaining(gb) {
  if (!Number.isFinite(gb)) return "-- GB";
  return `${gb.toFixed(1)} GB`;
}

function selectCameraCard(index) {
  const items = stageCameraItems();
  appState.cameraSelectionIndex = clamp(index, 0, items.length - 1);
  const cards = Array.from(document.querySelectorAll(".camera-card"));
  cards.forEach((card, idx) => {
    const selected = idx === appState.cameraSelectionIndex;
    card.classList.toggle("selected", selected);
    if (selected) {
      card.scrollIntoView({ block: "nearest" });
    }
  });
}

function startCameraRecording(camId) {
  const take = currentTake();
  if (!take) return;
  ensureCameraDefaults(take);
  if (!take.cameras[camId]) {
    take.cameras[camId] = { startedAt: null };
  }
  take.cameras[camId].startedAt = Date.now();
  persist();
  updateCameraTimers(take);
  if (appState.stage === "stageCam") {
    renderStageCam();
  }
  if (camId.startsWith("gopro")) {
    startGoproRecording(camId);
  } else if (camId === "android") {
    startAndroidRecording(camId);
  } else if (camId === "iphone") {
    startIphoneRecording(camId);
  } else if (camId === "blackmagic") {
    startBlackmagicRecording(camId);
  }
}

function stopCameraRecording(camId) {
  const take = currentTake();
  if (!take || !take.cameras || !take.cameras[camId]) return;
  take.cameras[camId].startedAt = null;
  if (camId.startsWith("gopro")) {
    stopGoproRecording(camId, true);
  } else if (camId === "android") {
    stopAndroidRecording(camId, true);
  } else if (camId === "iphone") {
    stopIphoneRecording(camId, true);
  } else if (camId === "blackmagic") {
    stopBlackmagicRecording(camId, true);
  }
  persist();
  updateCameraTimers(take);
  if (appState.stage === "stageCam") {
    renderStageCam();
  }
}

function handleCameraActivation(camId) {
  if (camId === "stop-all") {
    const take = currentTake();
    stopAllCameraTimers(take);
    if (appState.stage === "stageCam") {
      renderStageCam();
    }
    return;
  }
  if (camId === "open-full") {
    appState.simpleCameraMode = false;
    goToStage("stageCam");
    return;
  }
  if (camId.startsWith("gopro") && !appState.simpleCameraMode) {
    // Toggle open state to reveal options; recording handled by Record button
    const card = document.querySelector(`[data-cam="${camId}"]`) || document.querySelector(`[data-id="${camId}"]`);
    if (card) card.classList.toggle("open");
    return;
  }
  if (camId === "continue") {
    if (appState.simpleCameraMode) {
      appState.simpleCameraMode = false;
      const rollNumber = prepareNextRoll();
      appState.rollStartCode = null;
      goToStage("stage2");
      playReferenceTone(rollNumber || 1);
    } else {
      startHoldProgress(() => {
        goToStage("stage2");
      });
    }
    return;
  }
  startCameraRecording(camId);
}

function selectTake(index) {
  appState.selectedTakeIndex = clamp(index, 0, Math.max(appState.takes.length - 1, 0));
  const cards = Array.from(document.querySelectorAll(".take-card"));
  cards.forEach((card, idx) => {
    card.classList.toggle("selected", idx === appState.selectedTakeIndex);
    if (idx === appState.selectedTakeIndex) {
      card.scrollIntoView({ block: "nearest" });
    }
  });
}

function goToSelectedTake() {
  const take = appState.takes[appState.selectedTakeIndex];
  if (!take) return;
  appState.currentTakeId = take.id;
  ensureTakeStart();
  goToStage("stageCam");
}

async function clearAllData() {
  const pwd = prompt("Enter password to clear all information:");
  if (pwd === null) return;
  if (pwd !== "ivr2hagE") {
    alert("Incorrect password.");
    return;
  }
  if (!confirm("This will delete all saved rolls and mappings. Continue?")) return;
  try {
    localStorage.removeItem("clapperboard-takes");
    localStorage.removeItem(MAPPER_STORAGE_KEY);
  } catch (e) {
    console.warn("Failed to clear localStorage", e);
  }
  appState.takes = [];
  appState.currentTakeId = null;
  appState.selectedTakeIndex = 0;
  stopTakeTimer();
  await loadTakesFromCsv();
  goToStage("stage1");
  alert("All information cleared and reloaded from CSV.");
}

async function importTakes() {
  try {
    await loadTakesFromCsv();
    stopTakeTimer();
    stopHoldProgress(true);
    stopFinishHold(true);
    appState.currentTakeId = null;
    appState.selectedTakeIndex = 0;
    goToStage("stage1");
    alert("Takes reloaded from CSV.");
  } catch (e) {
    console.error("Failed to import takes", e);
    alert("Failed to import takes from CSV.");
  }
}

function ensureTakeStart() {
  const take = currentTake();
  if (!take.startedAt) {
    take.startedAt = Date.now();
    persist();
  }
  startTakeTimer();
}

function renderStage2() {
  const take = currentTake();
  if (!take) return;
  ensureTakeStart();

  const rollNumber = prepareNextRoll();
  stopHoldProgress(true);

  document.getElementById("take-title").textContent = take.name;
  document.getElementById("roll-title").textContent = `Roll ${rollNumber} color reference`;

  setInfoText("info-hack", take.music?.hack);
  setInfoText("info-rm", take.music?.rm);
  setInfoText("info-m", take.music?.m);
  setInfoText("info-music-notes", take.music?.notes, true);

  setInfoText("info-take", take.video?.take);
  setInfoText("info-set", take.video?.set);
  setInfoText("info-lights", take.video?.lights);
  setInfoText("info-video-notes", take.video?.notes, true);

  setInfoText("info-dia", take.schedule?.dia);
  setInfoText("info-hora", take.schedule?.hora);
  setInfoText("info-rec", take.schedule?.recTime);

  const confirmBtn = document.getElementById("confirm-take-btn");
  confirmBtn.addEventListener("click", () => {
    startHoldProgress(() => {
      appState.rollStartCode = null;
      goToStage("stage3");
      playReferenceTone(rollNumber);
    }, 5000);
  });

  const backBtn = document.getElementById("back-to-menu-btn");
  backBtn.addEventListener("click", () => {
    goToStage("stage1");
  });

  updateTimerDisplay();
}

function renderStage3() {
  const take = currentTake();
  if (!take) return;
  const bpmInput = document.getElementById("bpm-input");
  const cfg = computeMetronomeConfig(take);
  bpmInput.value = cfg.displayBpm;
  bpmInput.addEventListener("change", (e) => {
    const userBpm = clamp(parseInt(e.target.value, 10) || cfg.displayBpm, 30, 300);
    if (!take.metronome) take.metronome = {};
    take.metronome.bpm = userBpm;
    persist();
    const newCfg = computeMetronomeConfig(take);
    startMetronome(newCfg);
  });
  startMetronome(cfg);
  const stageEl = document.querySelector(".stage.stage-countdown");
  if (stageEl) {
    stageEl.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      stopCountdown();
    });
    stageEl.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      stopCountdown();
      const refreshedCfg = computeMetronomeConfig(take);
      startMetronome(refreshedCfg);
    });
  }
}

function renderStage4() {
  appState.cutState = "question";
}

function renderStage4b() {
  const codeEl = document.getElementById("roll-start-code");
  codeEl.textContent = appState.rollStartCode || "00:00.0";
  const cutText = document.getElementById("cut-text");
  setCutText("CUT?");
  appState.cutState = "question";
}

function renderStage5() {
  const recordBtn = document.getElementById("record-toggle-btn");
  const notesText = document.getElementById("notes-text");
  const statusEl = document.getElementById("rec-status");

  recordBtn.addEventListener("click", () => {
    if (appState.listening) {
      stopListening();
    } else {
      startListening(notesText, statusEl, recordBtn, false);
    }
  });

  const completeBtn = document.getElementById("complete-roll-btn");
  completeBtn.addEventListener("click", () => {
    stopListening();
    saveRoll(notesText.value);
    goToStage("stage6");
  });
}

function renderStage6() {
  const anotherBtn = document.getElementById("another-roll-btn");
  anotherBtn.addEventListener("click", () => {
    appState.simpleCameraMode = true;
    goToStage("stageCam");
  });

  const finishBtn = document.getElementById("finish-take-btn");
  finishBtn.addEventListener("pointerdown", () => {
    const take = currentTake();
    startFinishHold(() => {
      stopAllCameraTimers(take);
      appState.currentTakeId = null;
      goToStage("stage1");
      stopTakeTimer();
    });
  });
  finishBtn.addEventListener("pointerup", () => {
    stopFinishHold();
  });
  finishBtn.addEventListener("pointerleave", () => {
    stopFinishHold();
  });
}

function finishTake(status) {
  const take = currentTake();
  if (take) {
    take.status = status;
    stopAllCameraTimers(take);
    persist();
  }
  appState.currentTakeId = null;
  stopTakeTimer();
  goToStage("stage1");
}

function stopAllCameraTimers(take = currentTake()) {
  if (!take || !take.cameras) return;
  Object.keys(take.cameras).forEach((camId) => {
    if (!take.cameras[camId]) return;
    take.cameras[camId].startedAt = null;
    if (camId.startsWith("gopro")) {
      stopGoproRecording(camId, true);
    } else if (camId === "android") {
      stopAndroidRecording(camId, true);
    } else if (camId === "iphone") {
      stopIphoneRecording(camId, true);
    } else if (camId === "blackmagic") {
      stopBlackmagicRecording(camId, true);
    }
  });
  updateCameraTimers(take);
  persist();
}

function renderStageMap() {
  appState.mapperWaiting = null;
  const status = document.getElementById("map-status");
  const setStatus = (text) => {
    if (status) status.textContent = text;
  };

  const slots = [
    { id: "map-right-btn", name: "right" },
    { id: "map-left-btn", name: "left" },
    { id: "map-up-btn", name: "up" },
    { id: "map-down-btn", name: "down" },
  ];

  slots.forEach((slot) => {
    const btn = document.getElementById(slot.id);
    if (!btn) return;
    btn.classList.remove("mapped");
    const existing = appState.mapperResults?.[slot.name];
    if (existing) {
      btn.classList.add("mapped");
      btn.textContent = `${slot.name.toUpperCase()}: ${existing.code} (${existing.key || ""})`;
    } else {
      btn.textContent = `Map: ${btn.textContent.split(":")[1].trim()}`;
    }
    btn.addEventListener("click", () => {
      appState.mapperWaiting = slot.name;
      setStatus(`Press the ${slot.name.toUpperCase()} button on your presenter…`);
    });
  });

  const doneBtn = document.getElementById("map-done-btn");
  doneBtn.addEventListener("click", () => {
    console.log("Presenter mapping results:", appState.mapperResults);
    saveMapping();
    goToStage("stage1");
  });

  appState.mapperKeyHandler = (e) => {
    if (!appState.mapperWaiting) return;
    e.preventDefault();
    const slotName = appState.mapperWaiting;
    appState.mapperResults[slotName] = { code: e.code, key: e.key };
    const slot = slots.find((s) => s.name === slotName);
    if (slot) {
      const btn = document.getElementById(slot.id);
      if (btn) {
        btn.classList.add("mapped");
        btn.textContent = `${slot.name.toUpperCase()}: ${e.code} (${e.key})`;
      }
    }
    saveMapping();
    setStatus(`Captured ${slotName.toUpperCase()}: code=${e.code}, key=${e.key}. Select another slot.`);
    appState.mapperWaiting = null;
  };

  document.addEventListener("keydown", appState.mapperKeyHandler);
}

function saveMapping() {
  try {
    localStorage.setItem(MAPPER_STORAGE_KEY, JSON.stringify(appState.mapperResults));
  } catch (e) {
    console.warn("Could not save mapping", e);
  }
}

function loadSavedMapping() {
  try {
    const raw = localStorage.getItem(MAPPER_STORAGE_KEY);
    if (raw) {
      appState.mapperResults = JSON.parse(raw);
    }
  } catch (e) {
    console.warn("Could not load saved mapping", e);
  }
}

function startTakeTimer() {
  if (appState.takeTimerInterval) return;
  appState.takeTimerInterval = setInterval(updateTimerDisplay, 100);
}

function stopTakeTimer() {
  if (appState.takeTimerInterval) {
    clearInterval(appState.takeTimerInterval);
    appState.takeTimerInterval = null;
  }
  statusTimer.textContent = "";
}

function updateTimerDisplay() {
  const take = currentTake();
  if (!take || !take.startedAt) {
    statusTimer.textContent = "";
    return;
  }
  const elapsed = Date.now() - take.startedAt;
  const display = formatTimecode(elapsed);
  statusTimer.textContent = display;
  const timerEl = document.getElementById("take-timer");
  if (timerEl) timerEl.textContent = display;
  const camStageTimer = document.getElementById("camera-stage-timer");
  if (camStageTimer) camStageTimer.textContent = display;
  updateCameraTimers();
}

function formatTimecode(ms) {
  const totalSeconds = ms / 1000;
  const minutes = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (totalSeconds % 60).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

function updateCameraTimers(takeOverride = null) {
  const take = takeOverride || currentTake();
  const container = document.getElementById("camera-timers");
  if (container) {
    container.innerHTML = "";
  }
  if (!take || !take.cameras) return;
  ensureCameraDefaults(take);
  CAMERAS.forEach((cam) => {
    const state = take.cameras[cam.id];
    if (!state) return;

    let text = "Not started";
    let warning = false;
    if (cam.id.startsWith("gopro") && state.gopro) {
      const g = state.gopro;
      const heatText = formatMinutesRemaining(g.heatRemainingMs);
      const memText = formatGbRemaining(g.memRemainingGb);
      warning = g.heatRemainingMs <= 5 * 60 * 1000 || g.memRemainingGb <= 5;
      const modeText = g.recording ? "Rec" : "Idle";
      const cooldownText = g.cooldownRemainingMs && g.cooldownRemainingMs > 0 ? ` | Cool ${formatMinutesRemaining(g.cooldownRemainingMs)}` : "";
      text = `${modeText} | Heat ${heatText} | Mem ${memText}${cooldownText}`;
      updateGoproDisplays(cam.id, g);
    } else if (cam.id === "android" && state.android) {
      const a = state.android;
      const memText = formatMinutesRemaining(a.memRemainingMs);
      const dataText = formatGbRemaining(a.memRemainingGb);
      warning = a.batteryPercent <= 5 || a.memRemainingMs <= 5 * 60 * 1000 || a.memRemainingGb <= 5;
      const modeText = a.recording ? "Rec" : "Idle";
      const pbank = a.powerbank ? "PB On" : "PB Off";
      text = `${modeText} | Batt ${a.batteryPercent.toFixed(0)}% | Mem ${memText} ${dataText} | ${a.resolution} | ${pbank}`;
      updateAndroidDisplays(cam.id, a);
    } else if (cam.id === "iphone" && state.iphone) {
      const ip = state.iphone;
      const memText = formatMinutesRemaining(ip.memRemainingMs);
      const dataText = formatGbRemaining(ip.memRemainingGb);
      warning = ip.batteryPercent <= 5 || ip.memRemainingMs <= 5 * 60 * 1000 || ip.memRemainingGb <= 5;
      const modeText = ip.recording ? "Rec" : "Idle";
      const pbank = ip.powerbank ? "PB On" : "PB Off";
      text = `${modeText} | Batt ${ip.batteryPercent.toFixed(0)}% | Mem ${memText} ${dataText} | ${ip.resolution} | ${pbank}`;
      updateIphoneDisplays(cam.id, ip);
    } else if (cam.id === "blackmagic" && state.blackmagic) {
      const bm = state.blackmagic;
      const battText = bm.plugged ? "Plugged" : formatMinutesRemaining(bm.batteryRemainingMs);
      const memText = formatGbRemaining(bm.memRemainingGb);
      warning = (!bm.plugged && bm.batteryRemainingMs <= 5 * 60 * 1000) || bm.memRemainingGb <= 5;
      const modeText = bm.recording ? "Rec" : "Idle";
      text = `${modeText} | Batt ${battText} | Mem ${memText} | ${bm.mode}`;
      updateBlackmagicDisplays(cam.id, bm);
    } else if (state.startedAt) {
      const elapsed = Date.now() - state.startedAt;
      text = formatTimecode(elapsed);
    }

    if (container) {
      const chip = document.createElement("div");
      chip.className = "camera-chip";
      if (warning) chip.classList.add("warning");
      if (cam.id.startsWith("gopro") && state.gopro && state.gopro.cooldownRemainingMs > 0) {
        chip.classList.add("cooling");
      }
      chip.textContent = `${cam.name}: ${text}`;
      container.appendChild(chip);
    }

    const timerEl = document.getElementById(`cam-timer-${cam.id}`);
    if (timerEl) timerEl.textContent = text;
    const statusEl = document.getElementById(`cam-status-${cam.id}`);
    if (statusEl) statusEl.textContent = state.startedAt || (state.gopro && state.gopro.recording) ? "Recording" : "Waiting";
  });
}

function setInfoText(id, value, allowMultiLine = false) {
  const el = document.getElementById(id);
  if (!el) return;
  const safe = value || "";
  if (allowMultiLine) {
    el.textContent = safe;
  } else {
    el.textContent = safe.replace(/\s+/g, " ").trim();
  }
}

function updateCountdownUI(beatsRemaining) {
  const textEl = document.getElementById("countdown-text");
  if (!textEl) return;
  if (beatsRemaining <= 0) {
    textEl.textContent = "Go!";
  } else {
    textEl.textContent = `${beatsRemaining} beats`;
  }
}

function blinkPulse() {
  const pulse = document.getElementById("countdown-visual");
  if (!pulse) return;
  pulse.animate([{ transform: "scale(1.1)" }, { transform: "scale(1)" }], {
    duration: 120,
    iterations: 1,
  });
}

function resetMetronomeState() {
  if (appState.countdownTimeouts.length) {
    appState.countdownTimeouts.forEach((t) => clearTimeout(t));
    appState.countdownTimeouts = [];
  }
  if (appState.metronomeCtx) {
    try {
      appState.metronomeCtx.close();
    } catch (_) {}
    appState.metronomeCtx = null;
  }
  appState.countdownInterval = null;
}

function stopCountdown() {
  resetMetronomeState();
  appState.countdownBeatsRemaining = 0;
  updateCountdownUI(0);
}

function computeMetronomeConfig(take) {
  const ts = (take.metronome?.timeSig || "4/4").trim();
  const refDur = (take.metronome?.refDuration || "quarter").toLowerCase();
  const bpmVal = take.metronome?.bpm || appState.bpm || 120;
  let beatsPerMeasure = 4;
  let denominator = 4;
  const m = ts.match(/(\d+)\s*\/\s*(\d+)/);
  if (m) {
    const num = parseInt(m[1], 10);
    const den = parseInt(m[2], 10);
    if (num > 0) beatsPerMeasure = num;
    if (den > 0) denominator = den;
  }
  const isCompound = denominator === 8 && (beatsPerMeasure === 6 || beatsPerMeasure === 9 || beatsPerMeasure === 12);
  if (isCompound) {
    beatsPerMeasure = beatsPerMeasure / 3; // dotted-quarter beats
  }
  let beatMs = 60000 / bpmVal;
  if (refDur === "quarterdotted") {
    beatMs = beatMs * 1.5;
  }
  const totalBeats = beatsPerMeasure * 2;
  return {
    beatsPerMeasure,
    beatMs,
    totalBeats,
    displayBpm: bpmVal,
    isCompound,
    subBeatMs: isCompound ? beatMs / 3 : null,
  };
}

function startMetronome(cfg) {
  if (appState.metronomeEditing) return;
  resetMetronomeState();
  appState.countdownBeatsRemaining = cfg.totalBeats;
  updateCountdownUI(cfg.totalBeats);
  const silenceMs = 1000;
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  appState.metronomeCtx = ctx;
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  const startTime = ctx.currentTime + silenceMs / 1000;
  for (let i = 0; i < cfg.totalBeats; i++) {
    const isStrong = i % cfg.beatsPerMeasure === 0;
    const when = startTime + (i * cfg.beatMs) / 1000;
    scheduleClick(ctx, when, isStrong);
    if (cfg.isCompound && cfg.subBeatMs) {
      // In compound time, each BPM beat must be subdivided into three equal sub-beats. Main beats follow BPM; sub-beats divide each main beat by 3.
      scheduleClick(ctx, when + cfg.subBeatMs / 1000, false, true);
      scheduleClick(ctx, when + (2 * cfg.subBeatMs) / 1000, false, true);
    }
    const flashTimeout = setTimeout(() => {
      blinkPulse();
      flashCountdown();
      appState.countdownBeatsRemaining -= 1;
      updateCountdownUI(appState.countdownBeatsRemaining);
    }, silenceMs + i * cfg.beatMs);
    appState.countdownTimeouts.push(flashTimeout);
  }
  const endTimeout = setTimeout(() => {
    goToStage("stage4");
  }, silenceMs + cfg.totalBeats * cfg.beatMs + 50);
  appState.countdownTimeouts.push(endTimeout);
}

function scheduleClick(ctx, when, strong, isSubdivision = false) {
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = strong ? 1400 : 1000;
    const amp = isSubdivision ? 0.12 : strong ? 0.4 : 0.2;
    gain.gain.setValueAtTime(amp, when);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.1);
    osc.connect(gain).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 0.12);
  } catch (e) {
    console.warn("Metronome click failed", e);
  }
}

function setCutText(text) {
  const el = document.getElementById("cut-text");
  if (el) el.textContent = text;
}

function confirmCut() {
  if (appState.cutState !== "question") return;
  appState.cutState = "confirming";
  setCutText("CUT!");
  playWhiteNoise(3, true);
  setTimeout(() => {
    appState.cutState = "done";
    goToStage("stage5");
  }, 3000);
}

function playWhiteNoise(seconds, strobe = false) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const bufferSize = ctx.sampleRate * seconds;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
    source.stop(ctx.currentTime + seconds);
    source.onended = () => ctx.close();
    if (strobe) {
      const colors = ["#ff0033", "#00e04f", "#0066ff", "#ffdd00", "#b300ff", "#ffffff"];
      let idx = 0;
      const target = document.getElementById("stage-container") || document.body;
      const interval = setInterval(() => {
        target.style.backgroundColor = colors[idx % colors.length];
        idx += 1;
      }, 100);
      setTimeout(() => {
        clearInterval(interval);
        target.style.backgroundColor = "";
      }, seconds * 1000);
    }
  } catch (e) {
    console.warn("White noise failed", e);
  }
}

function flashCountdown() {
  const color = appState.currentRollColor || "#ff0033";
  const target = document.getElementById("stage-container") || document.body;
  target.style.backgroundColor = color;
  setTimeout(() => {
    target.style.backgroundColor = "";
  }, 120);
}

function startMetronomeEdit() {
  const take = currentTake();
  if (!take) return;
  appState.metronomeEditing = true;
  document.body.classList.add("metronome-editing");
  resetMetronomeState();
  const tsCurrent = take.metronome?.timeSig || "4/4";
  const refCurrent = take.metronome?.refDuration || "quarter";
  const bpmCurrent = take.metronome?.bpm || appState.bpm || 120;
  const ts = prompt("Time signature (e.g., 4/4, 6/8)", tsCurrent)?.trim() || tsCurrent;
  const ref = prompt("Ref duration (quarter or quarterdotted)", refCurrent)?.trim().toLowerCase() || refCurrent;
  const bpm = parseInt(prompt("BPM (integer)", String(bpmCurrent)) || bpmCurrent, 10);
  take.metronome = {
    timeSig: ts,
    refDuration: ref,
    bpm: Number.isFinite(bpm) ? bpm : bpmCurrent,
  };
  persist();
  document.body.classList.remove("metronome-editing");
  appState.metronomeEditing = false;
  const cfg = computeMetronomeConfig(take);
  startMetronome(cfg);
}

function currentTake() {
  return appState.takes.find((t) => t.id === appState.currentTakeId);
}

function prepareNextRoll() {
  const take = currentTake();
  if (!take) return 1;
  const rollNumber = take.rolls.length + 1;
  const color = rollColors[(rollNumber - 1) % rollColors.length];
  document.documentElement.style.setProperty("--roll-color", color);
  appState.currentRollColor = color;
  return rollNumber;
}

function saveRoll(notes) {
  const take = currentTake();
  if (!take) return;
  const rollNumber = take.rolls.length + 1;
  const color = rollColors[(rollNumber - 1) % rollColors.length];
  const colorName = rollColorNames[(rollNumber - 1) % rollColorNames.length];
  const toneHz = 200 + (rollNumber - 1) * 20;
  const startCode = appState.rollStartCode || formatTimecode(Date.now() - take.startedAt);
  take.rolls.push({
    roll: rollNumber,
    color,
    colorName,
    toneHz,
    startCode,
    notes: notes.trim(),
    createdAt: new Date().toISOString(),
  });
  persist();
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function playReferenceTone(rollNumber) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = 320 + rollNumber * 30;
  gain.gain.value = 0.1;
  osc.connect(gain).connect(ctx.destination);
  osc.start();
  setTimeout(() => {
    osc.stop();
    ctx.close();
  }, 500);
}

function startListening(notesEl, statusEl, recordBtn, appendMode = false) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    statusEl.textContent = "Speech recognition not supported; use the text box.";
    return;
  }

  const recognizer = new SpeechRecognition();
  recognizer.continuous = true;
  recognizer.interimResults = true;
  recognizer.lang = "en-US";
  appState.speechBase = appendMode ? notesEl.value.trim() : "";

  recognizer.onresult = (event) => {
    let transcript = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      transcript += event.results[i][0].transcript;
    }
    const combined = (appState.speechBase + " " + transcript).trim();
    notesEl.value = combined;
  };

  recognizer.onstart = () => {
    appState.listening = true;
    appState.recorder = recognizer;
    statusEl.textContent = "Listening…";
    recordBtn.textContent = "Stop Listening";
  };

  recognizer.onend = () => {
    appState.listening = false;
    appState.recorder = null;
    statusEl.textContent = "Idle";
    recordBtn.textContent = "Start Listening";
  };

  recognizer.onerror = () => {
    appState.listening = false;
    appState.recorder = null;
    statusEl.textContent = "Speech recognition error";
    recordBtn.textContent = "Start Listening";
  };

  recognizer.start();
}

function stopListening() {
  if (appState.recorder) {
    appState.recorder.stop();
    appState.recorder = null;
  }
  appState.listening = false;
}

function startPushToTalk() {
  if (appState.listening) return;
  const notesEl = document.getElementById("notes-text");
  const statusEl = document.getElementById("rec-status");
  const recordBtn = document.getElementById("record-toggle-btn");
  if (!notesEl || !statusEl || !recordBtn) return;
  appState.pushToTalkActive = true;
  startListening(notesEl, statusEl, recordBtn, true);
}

function stopPushToTalk() {
  if (!appState.pushToTalkActive) return;
  appState.pushToTalkActive = false;
  stopListening();
}

function updateStatus() {
  const take = currentTake();
  statusTake.textContent = take ? take.name : "";
  if (take) {
    statusRoll.textContent = `Roll ${take.rolls.length + 1}`;
  } else {
    statusRoll.textContent = "";
  }
}

function attachExport() {
  exportBtn.addEventListener("click", () => {
    const content = buildExport();
    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `clapperboard-session-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  });
}

// Presenter remote / keyboard navigation support
const NEXT_KEYS = new Set(["ArrowRight", "PageDown", "Space", "Enter", "NumpadEnter"]);
const BACK_KEYS = new Set(["ArrowLeft", "PageUp", "Backspace"]);
const UP_KEYS = new Set(["ArrowUp", "VolumeUp"]);
const DOWN_KEYS = new Set(["ArrowDown", "VolumeDown"]);

function attachPresenterControls() {
  document.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (appState.stage === "stageMap") return;
    const mapped = actionFromCode(e.code);
    const defaultAction = NEXT_KEYS.has(e.code)
      ? "next"
      : BACK_KEYS.has(e.code)
      ? "back"
      : UP_KEYS.has(e.code)
      ? "up"
      : DOWN_KEYS.has(e.code)
      ? "down"
      : null;
    if (!isTypingFocus() && defaultAction) {
      e.preventDefault(); // stop focus/cursor movement
    }
  if (appState.stage === "stage3") return; // ignore presenter during pre-roll
    if (appState.stage === "stage6") {
      const stage6Action = mapped || defaultAction;
      if (stage6Action !== "next" && stage6Action !== "back" && stage6Action !== "up") return;
    }
  // Prevent text cursor movement while using presenter keys
  if (defaultAction) e.preventDefault();
  if (isTypingFocus()) return;
  enforceFullscreenLock();
  // Mapped keys take priority so your controller mapping always drives actions.
  const action = mapped || defaultAction;

    if (appState.stage === "stage5" && action === "back") {
      e.preventDefault();
      startPushToTalk();
      return;
    }
    if (action) {
      e.preventDefault();
      dispatchPresenterAction(action);
    }
  });
  document.addEventListener("keyup", (e) => {
    if (appState.stage === "stageMap") return;
    if (appState.stage === "stage6" && !NEXT_KEYS.has(e.code) && actionFromCode(e.code) !== "next") return;
    const mapped = actionFromCode(e.code);
    const defaultAction = NEXT_KEYS.has(e.code)
      ? "next"
      : BACK_KEYS.has(e.code)
      ? "back"
      : null;
    const action = mapped || defaultAction;
    if (!isTypingFocus() && defaultAction) {
      e.preventDefault();
    }
    if (appState.stage === "stage5" && action === "back") {
      e.preventDefault();
      stopPushToTalk();
      return;
    }
    if (action === "next") {
      stopHoldProgress();
    }
  });
}

function isTypingFocus() {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || active.isContentEditable;
}

function actionFromCode(code) {
  const map = appState.mapperResults || {};
  if (map.up && map.up.code === code) return "up";
  if (map.down && map.down.code === code) return "down";
  if (map.right && map.right.code === code) return "next";
  if (map.left && map.left.code === code) return "back";
  return null;
}

function dispatchPresenterAction(action) {
  switch (action) {
    case "up":
      handlePresenterUp();
      break;
    case "down":
      handlePresenterDown();
      break;
    case "next":
      handlePresenterNext();
      break;
    case "back":
      handlePresenterBack();
      break;
    default:
      break;
  }
}

function enforceFullscreenLock() {
  if (appState.fullscreenLocked && !document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  }
}

function attachFullscreen() {
  const btn = document.getElementById("fullscreen-btn");
  if (!btn) return;
  let lastEscapeAttempt = 0;
  const update = () => {
    btn.textContent = document.fullscreenElement ? "Exit Fullscreen" : "Fullscreen";
  };
  btn.addEventListener("click", async () => {
    try {
      if (!document.fullscreenElement) {
        appState.fullscreenLocked = true;
        await document.documentElement.requestFullscreen();
      } else {
        appState.fullscreenLocked = false;
        await document.exitFullscreen();
      }
    } catch (e) {
      console.warn("Fullscreen request failed", e);
    } finally {
      update();
    }
  });
  document.addEventListener("fullscreenchange", update);
  // Prevent accidental fullscreen exit on double-click; re-request if it happens.
  document.addEventListener(
    "dblclick",
    (e) => {
      if (document.fullscreenElement) {
        e.preventDefault();
        e.stopPropagation();
        // Ensure we stay in fullscreen after a double-click.
        document.documentElement.requestFullscreen().catch(() => {});
      }
    },
    { capture: true }
  );
  // Block ESC from exiting fullscreen; re-request if it slips through.
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.code === "Escape" && document.fullscreenElement) {
        lastEscapeAttempt = Date.now();
        e.preventDefault();
        e.stopPropagation();
        // Best effort re-entry if browser still exits.
        setTimeout(() => {
          if (!document.fullscreenElement && Date.now() - lastEscapeAttempt < 400 && appState.fullscreenLocked) {
            document.documentElement.requestFullscreen().catch(() => {});
          }
        }, 50);
      }
    },
    { capture: true }
  );
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && appState.fullscreenLocked) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  });
  update();
}

function handlePresenterNext() {
  switch (appState.stage) {
    case "stage1": {
      goToSelectedTake();
      break;
    }
    case "stageCam": {
      if (appState.cameraOptionMode && appState.activeCameraOptions) {
        changeCurrentCameraOption(1);
      } else {
        const cam = stageCameraItems()[appState.cameraSelectionIndex];
        if (cam) enterCameraOptionMode(cam);
      }
      break;
    }
    case "stage2": {
      startHoldProgress(() => {
        appState.rollStartCode = null;
        const take = currentTake();
        const rollNumber = take ? take.rolls.length + 1 : 1;
        goToStage("stage3");
        playReferenceTone(rollNumber);
      }, 5000);
      break;
    }
    case "stage3": {
      // Skip countdown and move on if the presenter requests next.
      goToStage("stage4");
      break;
    }
    case "stage4": {
      const take = currentTake();
      if (take && take.startedAt) {
        appState.rollStartCode = formatTimecode(Date.now() - take.startedAt);
      }
      goToStage("stage4b");
      break;
    }
    case "stage4b":
      if (appState.cutState === "question") {
        confirmCut();
      }
      break;
    case "stage5": {
      const notesEl = document.getElementById("notes-text");
      const notes = notesEl ? notesEl.value : "";
      stopListening();
      saveRoll(notes);
      goToStage("stage6");
      break;
    }
    case "stage6":
      startFinishHold(() => finishTake("good"));
      break;
    default:
      break;
  }
}

function handlePresenterUp() {
  if (appState.stage === "stage1") {
    const nextIndex = Math.max(0, appState.selectedTakeIndex - 1);
    selectTake(nextIndex);
  } else if (appState.stage === "stageCam") {
    if (appState.cameraOptionMode) {
      moveCameraOptionFocus(-1);
    } else {
      const nextIndex = Math.max(0, appState.cameraSelectionIndex - 1);
      selectCameraCard(nextIndex);
    }
  } else if (appState.stage === "stage6") {
    startFinishHold(() => finishTake("bad"));
  }
}

function handlePresenterDown() {
  if (appState.stage === "stage1") {
    const nextIndex = Math.min(appState.takes.length - 1, appState.selectedTakeIndex + 1);
    selectTake(nextIndex);
  } else if (appState.stage === "stageCam") {
    if (appState.cameraOptionMode) {
      moveCameraOptionFocus(1);
    } else {
      const nextIndex = Math.min(stageCameraItems().length - 1, appState.cameraSelectionIndex + 1);
      selectCameraCard(nextIndex);
    }
  }
}

function handlePresenterBack() {
  // No action on stage2; other stages behave as before.
  switch (appState.stage) {
    case "stage3":
      startMetronomeEdit();
      break;
    case "stageCam":
      if (appState.cameraOptionMode) {
        exitCameraOptionMode();
        return;
      }
      if (appState.simpleCameraMode) {
        const current = stageCameraItems()[appState.cameraSelectionIndex];
        if (current) {
          if (current.id === "stop-all") {
            stopAllCameraTimers();
          } else if (current.id === "open-full") {
            appState.simpleCameraMode = false;
            goToStage("stageCam");
          } else if (current.id === "continue") {
            // ignore back on continue in simple mode
          } else {
            stopCameraRecording(current.id);
          }
          return;
        }
      }
      appState.simpleCameraMode = false;
      goToStage("stage1");
      break;
    case "stage4":
      goToStage("stage2");
      break;
    case "stage4b":
      if (appState.cutState === "question") {
        goToStage("stage4");
      }
      break;
    case "stage5":
      stopListening();
      goToStage("stage4b");
      break;
    case "stage6":
      appState.simpleCameraMode = true;
      goToStage("stageCam");
      break;
    default:
      break;
  }
}

function startHoldProgress(callback, durationMs = 1000) {
  appState.holdDurationMs = durationMs;
  appState.holdCallback = callback;
  appState.holdActive = true;
  if (appState.stage === "stage2") {
    stageContainer.classList.add("hold-only-bar");
  }
  startHoldTone();
  if (!appState.holdTimer) {
    appState.holdTimer = setInterval(updateHoldProgress, 50);
  }
}

function stopHoldProgress(forceReset = false) {
  appState.holdActive = false;
  stopHoldTone();
  if (forceReset) {
    appState.holdProgress = 0;
    if (appState.holdTimer) {
      clearInterval(appState.holdTimer);
      appState.holdTimer = null;
    }
    const bar = document.getElementById("hold-bar-fill");
    if (bar) bar.style.width = "0%";
    stageContainer.classList.remove("hold-only-bar");
  }
}

function updateHoldProgress() {
  const durationMs = appState.holdDurationMs || 1000;
  const step = 50 / durationMs;
  if (appState.holdActive) {
    appState.holdProgress = Math.min(1, appState.holdProgress + step);
  } else {
    appState.holdProgress = Math.max(0, appState.holdProgress - step);
  }
  const bar = document.getElementById("hold-bar-fill");
  if (bar) {
    bar.style.width = `${(appState.holdProgress * 100).toFixed(1)}%`;
  }
  if (appState.holdProgress >= 1) {
    if (appState.holdTimer) {
      clearInterval(appState.holdTimer);
      appState.holdTimer = null;
    }
    appState.holdActive = false;
    stopHoldTone();
    appState.holdProgress = 0;
    const bar2 = document.getElementById("hold-bar-fill");
    if (bar2) bar2.style.width = "0%";
    stageContainer.classList.remove("hold-only-bar");
    const cb = appState.holdCallback;
    appState.holdCallback = null;
    if (cb) cb();
  }
}

function startFinishHold(callback) {
  appState.finishHoldCallback = callback;
  appState.finishHoldActive = true;
  appState.finishHoldProgress = 0;
  const bar = document.getElementById("finish-hold-bar-fill");
  if (bar) bar.style.width = "0%";
  if (!appState.finishHoldTimer) {
    appState.finishHoldTimer = setInterval(updateFinishHold, 50);
  }
}

function stopFinishHold(forceReset = false) {
  appState.finishHoldActive = false;
  if (forceReset) {
    appState.finishHoldProgress = 0;
    if (appState.finishHoldTimer) {
      clearInterval(appState.finishHoldTimer);
      appState.finishHoldTimer = null;
    }
    const bar = document.getElementById("finish-hold-bar-fill");
    if (bar) bar.style.width = "0%";
  }
}

function updateFinishHold() {
  const step = 50 / 2000; // 2 seconds
  if (appState.finishHoldActive) {
    appState.finishHoldProgress = Math.min(1, appState.finishHoldProgress + step);
  } else {
    appState.finishHoldProgress = Math.max(0, appState.finishHoldProgress - step);
  }
  const bar = document.getElementById("finish-hold-bar-fill");
  if (bar) {
    bar.style.width = `${(appState.finishHoldProgress * 100).toFixed(1)}%`;
  }
  if (appState.finishHoldProgress >= 1) {
    if (appState.finishHoldTimer) {
      clearInterval(appState.finishHoldTimer);
      appState.finishHoldTimer = null;
    }
    appState.finishHoldActive = false;
    appState.finishHoldProgress = 0;
    if (bar) bar.style.width = "0%";
    const cb = appState.finishHoldCallback;
    appState.finishHoldCallback = null;
    if (cb) cb();
  }
}

function startHoldTone() {
  try {
    const take = currentTake();
    const rollNumber = take ? take.rolls.length + 1 : 1;
    const freq = 200 + (rollNumber - 1) * 20;
    const ctx = appState.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    appState.audioCtx = ctx;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.value = 0.95; // near clipping
    osc.connect(gain).connect(ctx.destination);
    const now = ctx.currentTime;
    osc.start(now);
    appState.holdAudio = { ctx, osc, gain };
  } catch (e) {
    console.warn("Failed to start hold tone", e);
  }
}

function stopHoldTone() {
  const audio = appState.holdAudio;
  if (!audio) return;
  try {
    audio.osc.stop();
  } catch (e) {
    console.warn("Failed to stop hold tone", e);
  }
  appState.holdAudio = null;
}

function buildExport() {
  let lines = [];
  lines.push("Clapperboard Session");
  lines.push(`Exported: ${new Date().toLocaleString()}`);
  lines.push("");
  appState.takes.forEach((take) => {
    const dia = take.schedule?.dia || "";
    const hora = take.schedule?.hora || "";
    lines.push(`Take ${take.takeNumber || take.name} | Dia: ${dia} | Hora: ${hora}`);
    if (take.rolls.length === 0) {
      lines.push("  No rolls recorded.");
    } else {
      take.rolls.forEach((r) => {
        const colorName = r.colorName || r.color || "";
        const tone = r.toneHz ? ` | Tone: ${r.toneHz} Hz` : "";
        lines.push(`  Roll ${r.roll} | Start: ${r.startCode} | Color: ${colorName}${tone}`);
        lines.push(`    Comments: ${r.notes || "(none)"}`);
      });
    }
    lines.push("");
  });
  return lines.join("\n");
}

init();
