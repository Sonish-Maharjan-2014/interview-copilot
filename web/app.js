// Interview Copilot frontend: captures Google Meet tab audio, segments speech,
// sends each phrase to Gemini for transcription and streams suggested answers.

const $ = (id) => document.getElementById(id);
const SAMPLE_RATE = 16000;
const FRAME = 1024; // ~64 ms per frame at 16 kHz

// ------------------------------------------------------------------ settings
const DEFAULTS = {
  apiKey: "",
  transcribeModel: "",
  answerModel: "",
  style: "concise",
  transcriptLanguage: "auto",
  answerLanguage: "auto",
  vadThreshold: 0.01,
  silenceMs: 1000,
  fastMode: true,
  answerMyMic: false,
  autoAnswer: true,
  resume: "",
  job: "",
  notes: "",
  cvName: "",
  documents: [], // { id, name, text, chars, method, enabled }
};
const STORE_KEY = "interview-copilot-settings";
const settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) || "{}") };
const saveSettings = () => {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  } catch {
    toast("Browser storage is full — remove some reference documents.", true, 7000);
  }
  updateCtxInfo();
};

const FIELDS = ["apiKey", "transcribeModel", "answerModel", "style", "transcriptLanguage", "answerLanguage",
  "vadThreshold", "silenceMs", "fastMode", "answerMyMic", "resume", "job", "notes"];

function fillSettingsForm() {
  for (const f of FIELDS) {
    const el = $(f);
    if (el.type === "checkbox") el.checked = !!settings[f];
    else el.value = settings[f];
  }
  $("autoAnswer").checked = settings.autoAnswer;
  $("styleQuick").value = settings.style;
  $("langQuick").value = settings.answerLanguage;
  $("cvName").textContent = settings.cvName ? `· ${settings.cvName}` : "";
  renderDocs();
}

function readSettingsForm() {
  for (const f of FIELDS) {
    const el = $(f);
    if (el.type === "checkbox") settings[f] = el.checked;
    else if (el.type === "range" || el.type === "number") settings[f] = Number(el.value);
    else settings[f] = el.value.trim();
  }
  $("styleQuick").value = settings.style;
  $("langQuick").value = settings.answerLanguage;
  if (!settings.resume) settings.cvName = "";
  saveSettings();
}

// ------------------------------------------------------------------ ui helpers
function toast(msg, isError = false, ms = 4000) {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast" + (isError ? " error" : "");
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), ms);
}

function setStatus(text, cls) {
  const s = $("status");
  s.textContent = text;
  s.className = "pill " + cls;
}

function renderMarkdown(el, md) {
  if (window.marked && window.DOMPurify) {
    el.innerHTML = DOMPurify.sanitize(marked.parse(md));
  } else {
    el.textContent = md;
  }
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const headers = (extra = {}) => (settings.apiKey ? { ...extra, "X-Gemini-Key": settings.apiKey } : extra);

async function apiError(res) {
  try {
    const j = await res.json();
    return j.detail || JSON.stringify(j);
  } catch {
    return `${res.status} ${res.statusText}`;
  }
}

// ------------------------------------------------------------------ audio capture
const WORKLET_SRC = `
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${FRAME}); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("capture", Capture);`;
const workletUrl = URL.createObjectURL(new Blob([WORKLET_SRC], { type: "application/javascript" }));

function encodeWav(chunks) {
  const len = chunks.reduce((a, c) => a + c.length, 0);
  const buf = new ArrayBuffer(44 + len * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + len * 2, true); w(8, "WAVE");
  w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SAMPLE_RATE, true); v.setUint32(28, SAMPLE_RATE * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, len * 2, true);
  let o = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, c[i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
  }
  return new Blob([buf], { type: "audio/wav" });
}

/** Captures a MediaStream, detects speech with an energy-based VAD and emits WAV phrases. */
class SpeechSegmenter {
  constructor(stream, speaker, { onSegment, onLevel }) {
    this.stream = stream;
    this.speaker = speaker;
    this.onSegment = onSegment;
    this.onLevel = onLevel;
    this.preRoll = [];
    this.frames = [];
    this.speechFrames = 0;
    this.silentFrames = 0;
    this.active = false;
  }

  async start() {
    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    await this.ctx.audioWorklet.addModule(workletUrl);
    const audioOnly = new MediaStream(this.stream.getAudioTracks());
    this.src = this.ctx.createMediaStreamSource(audioOnly);
    this.node = new AudioWorkletNode(this.ctx, "capture");
    this.node.port.onmessage = (e) => this.onFrame(e.data);
    // Route through a muted gain so the graph keeps pulling audio without echoing it.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.src.connect(this.node).connect(mute).connect(this.ctx.destination);
  }

  onFrame(frame) {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const rms = Math.sqrt(sum / frame.length);
    this.onLevel?.(rms);

    const frameMs = (FRAME / SAMPLE_RATE) * 1000;
    const isSpeech = rms > settings.vadThreshold;
    const maxFrames = Math.round(30000 / frameMs);
    const hangFrames = Math.round(settings.silenceMs / frameMs);

    if (!this.active) {
      this.preRoll.push(frame);
      if (this.preRoll.length > 5) this.preRoll.shift();
      if (isSpeech) {
        this.active = true;
        this.frames = [...this.preRoll];
        this.preRoll = [];
        this.speechFrames = 1;
        this.silentFrames = 0;
      }
      return;
    }

    this.frames.push(frame);
    if (isSpeech) {
      this.speechFrames++;
      this.silentFrames = 0;
    } else {
      this.silentFrames++;
    }
    if (this.silentFrames >= hangFrames || this.frames.length >= maxFrames) this.flush();
  }

  flush() {
    const enoughSpeech = this.speechFrames * (FRAME / SAMPLE_RATE) >= 0.35;
    if (this.active && enoughSpeech) {
      const trimmed = this.frames.slice(0, this.frames.length - Math.max(0, this.silentFrames - 3));
      this.onSegment(encodeWav(trimmed), this.speaker);
    }
    this.active = false;
    this.frames = [];
    this.speechFrames = 0;
    this.silentFrames = 0;
  }

  stop() {
    this.flush();
    this.node?.disconnect();
    this.src?.disconnect();
    this.ctx?.close();
    this.stream.getTracks().forEach((t) => t.stop());
  }
}

// ------------------------------------------------------------------ transcript
const transcript = []; // { speaker, text, isQuestion, el }
let pendingInterviewer = []; // interviewer lines since the last answered question
let inflight = 0;

function updatePending() {
  $("pending").hidden = inflight === 0;
  $("pending").textContent = `⏳ Transcribing ${inflight} phrase${inflight > 1 ? "s" : ""}…`;
}

function addPlaceholder(speaker) {
  const box = $("transcript");
  box.querySelector(".empty")?.remove();
  const el = document.createElement("div");
  el.className = "line" + (speaker === "Me" ? " me" : "");
  el.innerHTML = `<span class="who">${speaker === "Me" ? "You" : "Interviewer"}</span><span class="text muted">…</span>`;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
  return el;
}

function fillLine(el, entry) {
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  el.classList.toggle("question", entry.isQuestion);
  el.title = "Click to generate an answer for this line";
  el.innerHTML =
    `<span class="time">${time}</span>` +
    `<span class="who">${entry.speaker === "Me" ? "You" : "Interviewer"}</span>` +
    (entry.isQuestion ? `<span class="badge">QUESTION</span> ` : "") +
    `<span class="text">${escapeHtml(entry.text)}</span>`;
  el.onclick = () => answer(entry.text);
  const box = $("transcript");
  if (box.scrollHeight - box.scrollTop - box.clientHeight < 120) box.scrollTop = box.scrollHeight;
}

async function handleSegment(wav, speaker) {
  const el = addPlaceholder(speaker);
  inflight++;
  updatePending();
  try {
    const fd = new FormData();
    fd.append("audio", wav, "phrase.wav");
    if (settings.transcribeModel) fd.append("model", settings.transcribeModel);
    fd.append("recent", transcript.slice(-6).map((t) => `${t.speaker}: ${t.text}`).join("\n"));
    fd.append("language", settings.transcriptLanguage);
    const res = await fetch("/api/transcribe", { method: "POST", body: fd, headers: headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const { text, is_question } = await res.json();
    if (!text) {
      el.remove();
      return;
    }
    const entry = { speaker, text, isQuestion: is_question, el };
    transcript.push(entry);
    fillLine(el, entry);
    onNewLine(entry);
  } catch (err) {
    el.remove();
    toast("Transcription failed: " + err.message, true);
  } finally {
    inflight--;
    updatePending();
  }
}

function onNewLine(entry) {
  const fromInterviewer = entry.speaker !== "Me";
  if (fromInterviewer) {
    pendingInterviewer.push(entry.text);
    pendingInterviewer = pendingInterviewer.slice(-4);
  }
  const shouldAnswer = settings.autoAnswer && entry.isQuestion && (fromInterviewer || settings.answerMyMic);
  if (!shouldAnswer) return;
  const question = fromInterviewer ? pendingInterviewer.join(" ") : entry.text;
  pendingInterviewer = [];
  answer(question);
}

// ------------------------------------------------------------------ answering
let answerCtrl = null;
let current = null; // { question, text }
const history = [];

function archiveCurrent() {
  if (!current || !current.text.trim()) return;
  history.unshift(current);
  const item = document.createElement("div");
  item.className = "item";
  item.innerHTML = `<div class="q">${escapeHtml(current.question)}</div><div class="markdown"></div>`;
  renderMarkdown(item.querySelector(".markdown"), current.text);
  $("history").prepend(item);
  $("historyCount").textContent = history.length;
}

async function answer(question) {
  question = question.trim();
  if (!question) return;
  answerCtrl?.abort();
  archiveCurrent();
  const ctrl = (answerCtrl = new AbortController());
  current = { question, text: "" };

  $("currentQuestion").textContent = "❓ " + question;
  $("currentQuestion").classList.remove("muted");
  const out = $("answer");
  out.innerHTML = "";
  out.classList.add("streaming");

  let scheduled = false;
  const render = () => {
    scheduled = false;
    renderMarkdown(out, current.text);
  };

  try {
    const res = await fetch("/api/answer", {
      method: "POST",
      signal: ctrl.signal,
      headers: headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        question,
        transcript: transcript.slice(-30).map(({ speaker, text }) => ({
          speaker: speaker === "Me" ? "Candidate" : "Interviewer",
          text,
        })),
        profile: {
          resume: settings.resume,
          job: settings.job,
          notes: settings.notes,
          documents: settings.documents.filter((d) => d.enabled).map(({ name, text }) => ({ name, text })),
        },
        model: settings.answerModel || undefined,
        style: settings.style,
        language: settings.answerLanguage,
        fast: settings.fastMode,
      }),
    });
    if (!res.ok) throw new Error(await apiError(res));
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      current.text += dec.decode(value, { stream: true });
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(render);
      }
    }
    render();
  } catch (err) {
    if (err.name !== "AbortError") {
      out.innerHTML = `<p style="color:var(--err)">⚠️ ${escapeHtml(err.message)}</p>`;
      toast("Answer failed: " + err.message, true);
    }
  } finally {
    if (answerCtrl === ctrl) {
      out.classList.remove("streaming");
      answerCtrl = null;
    }
  }
}

// ------------------------------------------------------------------ capture controls
let tabSeg = null;
let micSeg = null;

function meter(rms) {
  const pct = Math.min(100, (rms / Math.max(settings.vadThreshold, 0.001)) * 35);
  const bar = $("meterTab");
  bar.style.width = pct + "%";
  bar.style.background = rms > settings.vadThreshold ? "var(--ok)" : "var(--muted)";
}

function refreshButtons() {
  const live = !!(tabSeg || micSeg);
  $("btnTab").disabled = !!tabSeg;
  $("btnStop").disabled = !live;
  $("btnMic").textContent = micSeg ? "🎙️ My mic: on" : "🎙️ My mic: off";
  $("btnMic").classList.toggle("active", !!micSeg);
  if (live) setStatus(tabSeg ? "Listening to meeting" : "Listening to mic", "live");
  else setStatus("Idle", "idle");
}

async function startTab() {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true, // Chrome requires video to offer tab audio sharing
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      preferCurrentTab: false,
      selfBrowserSurface: "exclude",
      surfaceSwitching: "include",
      systemAudio: "include",
    });
    if (!stream.getAudioTracks().length) {
      stream.getTracks().forEach((t) => t.stop());
      toast("No audio shared. Pick the Meet tab and tick “Also share tab audio”.", true, 7000);
      return;
    }
    tabSeg = new SpeechSegmenter(stream, "Interviewer", { onSegment: handleSegment, onLevel: meter });
    await tabSeg.start();
    stream.getTracks().forEach((t) => t.addEventListener("ended", stopTab));
    toast("Capturing meeting audio ✔");
  } catch (err) {
    if (err.name !== "NotAllowedError") toast("Could not capture tab: " + err.message, true);
  }
  refreshButtons();
}

function stopTab() {
  tabSeg?.stop();
  tabSeg = null;
  $("meterTab").style.width = "0";
  refreshButtons();
}

async function toggleMic() {
  if (micSeg) {
    micSeg.stop();
    micSeg = null;
  } else {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      micSeg = new SpeechSegmenter(stream, "Me", { onSegment: handleSegment, onLevel: tabSeg ? null : meter });
      await micSeg.start();
    } catch (err) {
      toast("Microphone error: " + err.message, true);
    }
  }
  refreshButtons();
}

function stopAll() {
  stopTab();
  micSeg?.stop();
  micSeg = null;
  refreshButtons();
}

// ------------------------------------------------------------------ models / health
let serverHasKey = false;

async function loadModels(showToast = false) {
  if (!serverHasKey && !settings.apiKey) return;
  try {
    const res = await fetch("/api/models", { headers: headers() });
    if (!res.ok) throw new Error(await apiError(res));
    const { models } = await res.json();
    $("modelList").innerHTML = models.map((m) => `<option value="${escapeHtml(m)}">`).join("");
    if (showToast) toast(`Loaded ${models.length} models`);
  } catch (err) {
    if (showToast) toast("Could not load models: " + err.message, true);
  }
}

async function init() {
  try {
    const h = await (await fetch("/api/health")).json();
    serverHasKey = h.server_key;
    settings.transcribeModel ||= h.transcribe_model;
    settings.answerModel ||= h.answer_model;
    $("keyHint").textContent = h.server_key
      ? "A server key is configured in .env — this field is optional."
      : "No server key found. Enter your key (get one at aistudio.google.com/apikey).";
    if (!h.server_key && !settings.apiKey) {
      toast("Add your Gemini API key in Settings to get started.", true, 6000);
    }
  } catch {
    setStatus("Server offline", "error");
  }
  fillSettingsForm();
  updateCtxInfo();
  loadModels();
}

// ------------------------------------------------------------------ documents (CV + references)
const fmtChars = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k chars` : `${n} chars`);

function updateCtxInfo() {
  const el = $("ctxInfo");
  if (!el) return;
  const refs = settings.documents.filter((d) => d.enabled).length;
  const bits = [];
  if (settings.resume.trim()) bits.push("CV ✓");
  if (settings.job.trim()) bits.push("JD ✓");
  if (refs) bits.push(`📚 ${refs} reference${refs > 1 ? "s" : ""}`);
  el.textContent = bits.length ? bits.join(" · ") : "➕ Add CV & references";
}

async function extractFile(file) {
  const fd = new FormData();
  fd.append("file", file, file.name);
  const res = await fetch("/api/extract", { method: "POST", body: fd, headers: headers() });
  if (!res.ok) throw new Error(await apiError(res));
  return res.json();
}

function renderDocs() {
  const list = $("docList");
  list.innerHTML = "";
  for (const d of settings.documents) {
    const el = document.createElement("div");
    el.className = "doc" + (d.enabled ? "" : " off");
    el.innerHTML = `<div class="row">
        <input type="checkbox" ${d.enabled ? "checked" : ""} title="Use this document for answers" />
        <span class="name" title="Click to preview extracted text">📎 ${escapeHtml(d.name)}</span>
        <span class="meta">${fmtChars(d.chars)}${d.method === "gemini" ? " · read by Gemini" : ""}</span>
        <button type="button" class="ghost" title="Remove">✕</button>
      </div>`;
    el.querySelector("input").onchange = (e) => {
      d.enabled = e.target.checked;
      el.classList.toggle("off", !d.enabled);
      saveSettings();
    };
    el.querySelector(".name").onclick = () => {
      const pre = el.querySelector("pre");
      if (pre) return pre.remove();
      const p = document.createElement("pre");
      p.textContent = d.text.slice(0, 5000) + (d.text.length > 5000 ? "\n…" : "");
      el.appendChild(p);
    };
    el.querySelector("button").onclick = () => {
      settings.documents = settings.documents.filter((x) => x.id !== d.id);
      saveSettings();
      renderDocs();
    };
    list.appendChild(el);
  }
}

async function addReferenceFiles(files) {
  for (const file of files) {
    const row = document.createElement("div");
    row.className = "doc loading";
    row.innerHTML = `<div class="row"><span class="name">📎 ${escapeHtml(file.name)}</span></div>`;
    $("docList").appendChild(row);
    try {
      const r = await extractFile(file);
      settings.documents = settings.documents.filter((d) => d.name !== r.name);
      settings.documents.push({
        id: crypto.randomUUID(), name: r.name, text: r.text, chars: r.chars, method: r.method, enabled: true,
      });
      saveSettings();
      if (r.truncated) toast(`${r.name} was long; only the first ${fmtChars(r.chars)} are kept.`);
    } catch (err) {
      toast(`Could not read ${file.name}: ${err.message}`, true, 7000);
    }
    renderDocs();
  }
}

async function uploadCv(file) {
  const btn = $("btnUploadCv");
  btn.disabled = true;
  btn.textContent = "⏳ Reading CV…";
  try {
    const r = await extractFile(file);
    $("resume").value = r.text;
    settings.resume = r.text;
    settings.cvName = r.name;
    $("cvName").textContent = `· ${r.name}`;
    saveSettings();
    toast(`CV loaded (${fmtChars(r.chars)})`);
  } catch (err) {
    toast(`Could not read CV: ${err.message}`, true, 7000);
  } finally {
    btn.disabled = false;
    btn.textContent = "📄 Upload CV (PDF / DOCX / TXT)";
  }
}

$("btnUploadCv").onclick = () => $("cvFile").click();
$("cvFile").onchange = (e) => {
  if (e.target.files[0]) uploadCv(e.target.files[0]);
  e.target.value = "";
};
const dz = $("dropZone");
dz.onclick = () => $("refFiles").click();
dz.onkeydown = (e) => (e.key === "Enter" || e.key === " ") && $("refFiles").click();
$("refFiles").onclick = (e) => e.stopPropagation();
$("refFiles").onchange = (e) => {
  addReferenceFiles([...e.target.files]);
  e.target.value = "";
};
dz.ondragover = (e) => {
  e.preventDefault();
  dz.classList.add("over");
};
dz.ondragleave = () => dz.classList.remove("over");
dz.ondrop = (e) => {
  e.preventDefault();
  dz.classList.remove("over");
  addReferenceFiles([...e.dataTransfer.files]);
};
$("ctxInfo").onclick = () => $("btnSettings").click();

// ------------------------------------------------------------------ wiring
$("btnTab").onclick = startTab;
$("btnMic").onclick = toggleMic;
$("btnStop").onclick = stopAll;
$("btnSettings").onclick = () => {
  fillSettingsForm();
  $("settings").showModal();
};
$("settings").addEventListener("close", () => {
  readSettingsForm();
  loadModels();
});
$("btnLoadModels").onclick = () => {
  readSettingsForm();
  loadModels(true);
};
$("autoAnswer").onchange = (e) => {
  settings.autoAnswer = e.target.checked;
  saveSettings();
};
$("styleQuick").onchange = (e) => {
  settings.style = e.target.value;
  saveSettings();
};
$("langQuick").onchange = (e) => {
  settings.answerLanguage = e.target.value;
  saveSettings();
};
$("btnRegenerate").onclick = () => current && answer(current.question);
$("btnCopyAnswer").onclick = () => current && navigator.clipboard.writeText(current.text).then(() => toast("Answer copied"));
$("btnCopyTranscript").onclick = () =>
  navigator.clipboard
    .writeText(transcript.map((t) => `${t.speaker === "Me" ? "You" : "Interviewer"}: ${t.text}`).join("\n"))
    .then(() => toast("Transcript copied"));
$("btnClear").onclick = () => {
  transcript.length = 0;
  pendingInterviewer = [];
  $("transcript").innerHTML = "";
};
$("askForm").onsubmit = (e) => {
  e.preventDefault();
  const q = $("askInput").value;
  $("askInput").value = "";
  answer(q);
};
document.addEventListener("keydown", (e) => {
  // Ctrl/Cmd+Enter: answer the latest interviewer utterances right now.
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    const q = pendingInterviewer.join(" ") || transcript.filter((t) => t.speaker !== "Me").slice(-1)[0]?.text;
    pendingInterviewer = [];
    if (q) answer(q);
  }
});
window.addEventListener("beforeunload", stopAll);

init();
