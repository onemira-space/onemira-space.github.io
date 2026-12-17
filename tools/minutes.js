// Media never leaves the browser. Read just enough for duration, then release each blob.
"use strict";
const byId = (id) => document.getElementById(id);
const filePicker = byId("files");
const form = byId("manual");
const quota = byId("limit");
const rounded = byId("round");
const rows = [];
let unreadable = 0;
let revision = 0;
let stopReading;
const number = new Intl.NumberFormat(document.documentElement.lang, {
  maximumFractionDigits: 0,
});
const asMinutes = (ms) => Math.ceil(ms / 60000);
const sum = (values) => values.reduce((total, n) => total + n, 0);

function totals() {
  const all = sum(rows.map((group) => sum(group)));
  const used = rounded.checked
    ? sum(rows.map((group) => sum(group.map(asMinutes))))
    : asMinutes(all);
  const valid = quota.validity.valid && Number.isInteger(quota.valueAsNumber);
  const max = valid ? quota.valueAsNumber : 0;
  const excess = Math.max(0, used - max);
  return {
    all,
    used,
    valid,
    max,
    excess,
    left: Math.max(0, max - used),
    count: sum(rows.map((g) => g.length)),
  };
}
function draw() {
  const { used, valid, max, excess, left, count } = totals();
  byId("choose").disabled = filePicker.disabled;
  byId("amount").textContent = number.format(used);
  byId("left").textContent = valid ? number.format(left) : "–";
  byId("over").textContent = valid ? number.format(excess) : "–";
  byId("count").textContent = number.format(count);
  byId("failed").textContent = number.format(unreadable);
  byId("note").hidden = !unreadable;
  byId("invalid").hidden = valid;
  byId("balance").classList.toggle("over", valid && excess > 0);
  byId("bar").style.width =
    (valid && max > 0
      ? Math.min(100, (used / max) * 100)
      : valid && used
        ? 100
        : 0) + "%";
  byId("undo").disabled = !rows.length || filePicker.disabled;
  byId("save").disabled = !rows.length || !valid || filePicker.disabled;
}

// Some engines block even blob: media while offline. For uncompressed RIFF/WAVE,
// inspect chunk headers without opening the audio player or decoding a long file.
async function pcmDuration(file) {
  const read = async (offset, size) =>
    new DataView(await file.slice(offset, offset + size).arrayBuffer());
  const tag = (v, i) => String.fromCharCode(...new Uint8Array(v.buffer, i, 4));
  if (file.size < 12) return 0;
  const riff = await read(0, 12);
  if (tag(riff, 0) !== "RIFF" || tag(riff, 8) !== "WAVE") return null;
  const end = riff.getUint32(4, true) + 8;
  if (end > file.size) return 0;
  let rate = 0,
    frameSize = 0;
  for (let pos = 12, i = 0; pos + 8 <= end && i < 128; i++) {
    const chunk = await read(pos, 8);
    const kind = tag(chunk, 0);
    const length = chunk.getUint32(4, true);
    pos += 8;
    if (pos + length > end) return 0;
    if (kind === "fmt ") {
      if (length < 16) return 0;
      const fmt = await read(pos, 16);
      if (![1, 3].includes(fmt.getUint16(0, true))) return null;
      const channels = fmt.getUint16(2, true);
      const Hz = fmt.getUint32(4, true);
      rate = fmt.getUint32(8, true);
      frameSize = fmt.getUint16(12, true);
      const bits = fmt.getUint16(14, true);
      if (
        !rate ||
        rate !== Hz * frameSize ||
        channels * Math.ceil(bits / 8) !== frameSize
      )
        return 0;
    } else if (kind === "data") {
      if (!rate || length % frameSize !== 0) return 0;
      return Math.round((length * 1000) / rate);
    }
    pos += length + (length % 2);
  }
  return 0;
}

async function readDuration(file, batch) {
  try {
    const ms = await pcmDuration(file);
    if (ms !== null) return ms;
    if (revision !== batch) return 0;
    return await mediaDuration(file);
  } catch {
    return 0;
  }
}

function mediaDuration(file) {
  return new Promise((resolve) => {
    const sound = new Audio();
    const url = URL.createObjectURL(file);
    const done = (millis) => {
      clearTimeout(timer);
      stopReading = null;
      sound.onloadedmetadata = sound.onerror = null;
      sound.removeAttribute("src");
      sound.load();
      URL.revokeObjectURL(url);
      resolve(millis);
    };
    const timer = setTimeout(() => done(0), 10000);
    stopReading = () => done(0);
    sound.onerror = () => done(0);
    sound.onloadedmetadata = () => {
      const ms = Math.round(sound.duration * 1000);
      done(ms > 0 && Number.isSafeInteger(ms) ? ms : 0);
    };
    sound.preload = "metadata";
    sound.src = url;
  });
}

filePicker.addEventListener("change", async () => {
  const selected = Array.from(filePicker.files);
  if (!selected.length) return;
  const batch = ++revision;
  filePicker.value = "";
  filePicker.disabled = true;
  byId("add").disabled = true;
  byId("reading").hidden = false;
  const group = [];
  draw();
  for (const file of selected) {
    const ms = await readDuration(file, batch);
    if (revision !== batch) return;
    if (ms > 0) group.push(ms);
    else unreadable++;
  }
  if (group.length) rows.push(group);
  filePicker.disabled = byId("add").disabled = false;
  byId("reading").hidden = true;
  draw();
});
form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (filePicker.disabled || !form.reportValidity()) return;
  rows.push(
    Array(byId("quantity").valueAsNumber).fill(
      byId("minutes").valueAsNumber * 60000,
    ),
  );
  draw();
});
byId("choose").addEventListener("click", () => {
  if (!filePicker.disabled) filePicker.click();
});
byId("undo").addEventListener("click", () => {
  rows.pop();
  draw();
});
byId("clear").addEventListener("click", () => {
  revision++;
  stopReading?.();
  rows.length = 0;
  filePicker.value = "";
  filePicker.disabled = byId("add").disabled = false;
  byId("reading").hidden = true;
  unreadable = 0;
  quota.value = "300";
  rounded.checked = false;
  form.reset();
  draw();
});
quota.addEventListener("input", draw);
rounded.addEventListener("change", draw);
byId("save").addEventListener("click", () => {
  const { all, used, max, left, excess, count } = totals();
  const contents =
    [
      "files,seconds,rounding,minutes,allowance,remaining,over,skipped",
      [
        count,
        all / 1000,
        rounded.checked ? "per_file" : "total",
        used,
        max,
        left,
        excess,
        unreadable,
      ].join(","),
    ].join("\r\n") + "\r\n";
  const a = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([contents], { type: "text/csv;charset=utf-8" }),
  );
  a.href = url;
  a.download = "recording-minutes.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});
draw();
