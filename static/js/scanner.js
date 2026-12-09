const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const resultPanel = document.getElementById("result-panel");
const resultIcon = document.getElementById("result-icon");
const resultText = document.getElementById("result-text");
const toggleBtn = document.getElementById("toggle-btn");
const logoutBtn = document.getElementById("logout-btn");
const recentLog = document.getElementById("recent-log");
const recentTitle = document.getElementById("recent-title");
const tabBtns = document.querySelectorAll(".tab-btn");

const overlay = document.getElementById("oval-overlay");
const maskBg = document.getElementById("oval-mask-bg");
const dimRect = document.getElementById("oval-dim");
const holeShape = document.getElementById("oval-hole-shape");
const ovalRing = document.getElementById("oval-ring");
const ovalHint = document.getElementById("oval-hint");

let mode = "login";               // "login" | "logout"
let scanning = false;             // login-mode continuous loop only
let busy = false;
let timer = null;
let resetTimer = null;

const LOGIN_SCAN_INTERVAL_MS = 2500;
const LOGOUT_RESULT_SHOW_MS = 4000;   // how long a logout result stays before resetting
const OVAL_PAD = 1.15;                // crop margin around the oval

const RING_COLOR = { idle: "#ffffff", ok: "#22c55e", warn: "#f59e0b", err: "#ef4444" };
const LOGOUT_READY_TEXT = "Place your face inside the oval and press Mark Logout";

const recentCache = { login: [], logout: [] };

// ---------------------------------------------------------------- oval --

function ovalGeom(W, H) {
  const ry = H * 0.38;
  const rx = Math.min(ry * 0.78, W * 0.30);
  return { cx: W / 2, cy: H / 2, rx, ry };
}

function layoutOverlay() {
  const W = video.videoWidth, H = video.videoHeight;
  if (!W || !H) return;
  const g = ovalGeom(W, H);
  overlay.setAttribute("viewBox", `0 0 ${W} ${H}`);
  for (const r of [maskBg, dimRect]) {
    r.setAttribute("x", 0); r.setAttribute("y", 0);
    r.setAttribute("width", W); r.setAttribute("height", H);
  }
  for (const e of [holeShape, ovalRing]) {
    e.setAttribute("cx", g.cx); e.setAttribute("cy", g.cy);
    e.setAttribute("rx", g.rx); e.setAttribute("ry", g.ry);
  }
  ovalRing.setAttribute("stroke-width", Math.max(3, W * 0.005));
}

function setRing(kind) {
  ovalRing.setAttribute("stroke", RING_COLOR[kind] || RING_COLOR.idle);
}

// ------------------------------------------------------------ panel/log --

function setPanel(state, icon, text) {
  resultPanel.className = "result-panel result-" + state;
  resultIcon.textContent = icon;
  resultText.textContent = text;
}

function renderRecent() {
  recentTitle.textContent = mode === "login" ? "Last 10 — Logged In" : "Last 10 — Logged Out";
  recentLog.innerHTML = "";
  const items = recentCache[mode];
  if (!items.length) {
    const div = document.createElement("div");
    div.className = "log-line";
    div.textContent = "No punches yet.";
    recentLog.appendChild(div);
    return;
  }
  for (const item of items.slice(0, 10)) {
    const div = document.createElement("div");
    div.className = "log-line log-success";
    div.textContent = item.name + (item.roll_no ? " (Roll " + item.roll_no + ")" : "");
    recentLog.appendChild(div);
  }
}

function pushRecent(forMode, name, roll_no) {
  recentCache[forMode].unshift({ name, roll_no });
  recentCache[forMode] = recentCache[forMode].slice(0, 10);
  if (forMode === mode) renderRecent();
}

async function loadRecentFromServer(forMode) {
  try {
    const resp = await fetch(`/api/scan/recent?mode=${forMode}`);
    const data = await resp.json();
    recentCache[forMode] = (data.names || []).map((n) => ({ name: n.name, roll_no: n.roll_no }));
    if (forMode === mode) renderRecent();
  } catch (err) {
    // Non-fatal.
  }
}

// --------------------------------------------------------------- camera --

video.addEventListener("loadedmetadata", layoutOverlay);
window.addEventListener("resize", layoutOverlay);

async function startCamera() {
  const constraintAttempts = [
    { video: { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: "user" }, audio: false },
    { video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" }, audio: false },
    { video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false },
  ];
  let lastErr = null;
  for (const constraints of constraintAttempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      video.srcObject = stream;
      const track = stream.getVideoTracks()[0];
      const settings = track.getSettings ? track.getSettings() : {};
      if (mode === "logout") {
        setPanel("idle", "🙂", LOGOUT_READY_TEXT);
      } else {
        setPanel("idle", "⏸", `Camera ready (${settings.width || "?"}×${settings.height || "?"}). Press Start to scan.`);
      }
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  setPanel("error", "⚠️", "Camera access denied or unavailable: " + (lastErr ? lastErr.message : "unknown error"));
  logoutBtn.disabled = true;
  toggleBtn.disabled = true;
}

// -------------------------------------------------------------- capture --

function captureFrame() {
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.92);
}

// Crop to the oval (+ margin), grey out everything outside the ellipse.
function captureOval() {
  const W = video.videoWidth, H = video.videoHeight;
  const g = ovalGeom(W, H);
  const cw = Math.round(g.rx * 2 * OVAL_PAD);
  const ch = Math.round(g.ry * 2 * OVAL_PAD);
  const sx = Math.max(0, Math.round(g.cx - cw / 2));
  const sy = Math.max(0, Math.round(g.cy - ch / 2));
  const w = Math.min(cw, W - sx);
  const h = Math.min(ch, H - sy);

  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(g.cx - sx, g.cy - sy, g.rx, g.ry, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(video, sx, sy, w, h, 0, 0, w, h);
  ctx.restore();
  return canvas.toDataURL("image/jpeg", 0.92);
}

async function postScan(imageData, forMode) {
  const resp = await fetch("/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image: imageData, mode: forMode }),
  });
  if (resp.redirected) throw new Error("SESSION_EXPIRED");
  return resp.json();
}

function sessionExpired() {
  scanning = false;
  clearTimeout(timer);
  toggleBtn.textContent = "Start Scanning";
  setPanel("error", "🔒", "Session expired. Log in again.");
}

// ======================================================= LOGIN (loop) ==

function scheduleNext(delay) {
  clearTimeout(timer);
  if (scanning && mode === "login") timer = setTimeout(runLoginScan, delay);
}

async function runLoginScan() {
  if (!scanning || mode !== "login") return;
  if (busy || !video.videoWidth) {
    scheduleNext(LOGIN_SCAN_INTERVAL_MS);
    return;
  }
  busy = true;
  try {
    const data = await postScan(captureFrame(), "login");
    if (mode !== "login") return;   // switched to logout mid-request: drop it
    handleLoginResponse(data);
  } catch (err) {
    if (err.message === "SESSION_EXPIRED") { sessionExpired(); return; }
    setPanel("error", "⚠️", "Scan failed: " + err.message);
  } finally {
    busy = false;
    scheduleNext(LOGIN_SCAN_INTERVAL_MS);
  }
}

function handleLoginResponse(data) {
  if (data.status === "no_face" || data.status === "low_quality") {
    setPanel("idle", "🔍", data.message || "No face detected");
    return;
  }
  if (data.status === "error") {
    setPanel("error", "⚠️", data.message || "Scan error");
    return;
  }
  if (data.status === "no_match") {
    setPanel("warn", "❓", data.message || "Face not recognized");
    return;
  }
  if (data.status !== "ok" || !data.results || !data.results.length) return;

  const results = data.results;
  const r = results[0];
  const markedCount = results.filter((x) => x.status === "marked").length;

  let summary;
  if (results.length > 1) {
    summary = `${results.length} faces detected — ${markedCount} logged in`;
  } else if (r.status === "marked") {
    summary = `${r.name} (Roll ${r.roll_no}) — logged in`;
  } else if (r.status === "already_marked") {
    summary = `${r.name} already logged in today at ${r.marked_at}`;
  } else {
    summary = "Face not recognized in this center's records";
  }

  const icon = markedCount > 0 ? "✅" : r.status === "already_marked" ? "ℹ️" : "❓";
  setPanel(markedCount > 0 ? "success" : "warn", icon, summary);

  for (const res of results) {
    if (res.status === "marked") pushRecent("login", res.name, res.roll_no);
  }
}

// ================================================= LOGOUT (one click) ==

function resetLogoutPanelLater() {
  clearTimeout(resetTimer);
  resetTimer = setTimeout(() => {
    if (mode === "logout" && !busy) {
      setRing("idle");
      setPanel("idle", "🙂", LOGOUT_READY_TEXT);
    }
  }, LOGOUT_RESULT_SHOW_MS);
}

async function markLogout() {
  if (busy || mode !== "logout") return;
  if (!video.videoWidth) {
    setPanel("error", "⚠️", "Camera not ready yet.");
    return;
  }

  busy = true;
  clearTimeout(resetTimer);
  logoutBtn.disabled = true;
  logoutBtn.textContent = "Marking…";
  setRing("idle");
  setPanel("idle", "📸", "Checking…");

  try {
    const data = await postScan(captureOval(), "logout");
    if (mode !== "logout") return;
    handleLogoutResponse(data);
  } catch (err) {
    if (err.message === "SESSION_EXPIRED") { sessionExpired(); return; }
    setPanel("error", "⚠️", "Logout failed: " + err.message);
    setRing("err");
  } finally {
    busy = false;
    logoutBtn.disabled = false;
    logoutBtn.textContent = "Mark Logout";
    resetLogoutPanelLater();
  }
}

function handleLogoutResponse(data) {
  switch (data.status) {
    case "no_face":
      setPanel("warn", "🙂", "No face in the oval. Position your face and press Mark Logout again.");
      setRing("warn");
      return;
    case "face_too_small":
    case "low_quality":
      setPanel("warn", "↔️", (data.message || "Hold steady") + " Then press Mark Logout again.");
      setRing("warn");
      return;
    case "multiple_faces":
      setPanel("warn", "👥", data.message || "One learner at a time.");
      setRing("err");
      return;
    case "no_match":
      setPanel("warn", "❓", data.message || "Face not recognized in this center's records.");
      setRing("err");
      return;
    case "error":
      setPanel("error", "⚠️", data.message || "Scan error");
      setRing("err");
      return;
  }

  if (data.status !== "ok" || !data.results || !data.results.length) {
    setPanel("warn", "❓", "Face not recognized in this center's records.");
    setRing("err");
    return;
  }

  const r = data.results[0];
  if (r.status === "marked") {
    setPanel("success", "✅", `${r.name} (Roll ${r.roll_no}) — logged out`);
    setRing("ok");
    pushRecent("logout", r.name, r.roll_no);
  } else if (r.status === "already_marked") {
    setPanel("warn", "ℹ️", `${r.name} already logged out today at ${r.marked_at}`);
    setRing("warn");
  } else if (r.status === "not_logged_in") {
    setPanel("error", "🚫", `${r.name} is not logged in today — cannot log out`);
    setRing("err");
  } else {
    setPanel("warn", "❓", "Face not recognized in this center's records.");
    setRing("err");
  }
}

// ============================================================ controls ==

function applyModeUI() {
  const isLogout = mode === "logout";
  overlay.classList.toggle("hidden", !isLogout);
  ovalHint.classList.toggle("hidden", !isLogout);
  toggleBtn.style.display = isLogout ? "none" : "";
  logoutBtn.style.display = isLogout ? "" : "none";
  setRing("idle");
}

function switchMode(newMode) {
  if (newMode === mode) return;

  // Leaving login: kill the continuous loop entirely.
  scanning = false;
  clearTimeout(timer);
  clearTimeout(resetTimer);
  toggleBtn.textContent = "Start Scanning";

  mode = newMode;
  tabBtns.forEach((btn) => btn.classList.toggle("active", btn.dataset.mode === newMode));
  applyModeUI();
  renderRecent();

  if (mode === "logout") {
    setPanel("idle", "🙂", LOGOUT_READY_TEXT);
  } else {
    setPanel("idle", "⏸", "Scanning paused. Press Start to scan.");
  }
}

tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => switchMode(btn.dataset.mode));
});

toggleBtn.addEventListener("click", () => {
  if (mode !== "login") return;
  scanning = !scanning;
  toggleBtn.textContent = scanning ? "Pause Scanning" : "Start Scanning";
  setPanel("idle", scanning ? "🔍" : "⏸", scanning ? "Scanning…" : "Scanning paused");
  if (scanning) scheduleNext(0);
  else clearTimeout(timer);
});

logoutBtn.addEventListener("click", markLogout);

startCamera();
loadRecentFromServer("login");
loadRecentFromServer("logout");
applyModeUI();
renderRecent();