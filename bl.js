// Gambar ".bl": layar penuh tampilan tekan-tahan pesan, untuk teks atau foto yang dibalas.
import path from "path";
import { fileURLToPath } from "url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fonts");
let lib;

export async function renderBl({ text = "", photo = null, time = "", clock = "", light = false }) {
  if (!lib) {
    const m = await import("@napi-rs/canvas");
    for (const [file, name] of [["Inter-Regular.otf", "BLText"], ["Inter-Medium.otf", "BLMed"], ["Inter-SemiBold.otf", "BLBold"], ["NotoColorEmoji.ttf", "BLEmoji"]]) m.GlobalFonts.registerFromPath(path.join(dir, file), name);
    lib = m;
  }
  const W = 739, font = (n, face = "BLText") => `${n}px ${face}, BLEmoji`;
  const probe = lib.createCanvas(10, 10).getContext("2d");
  probe.font = font(28, "BLMed");
  const glossyEmoji = (e, size) => {
    const c = lib.createCanvas(size, size);
    const ctx = c.getContext("2d");
    ctx.textBaseline = "alphabetic";
    ctx.font = `${size * 0.88}px BLEmoji`;
    ctx.filter = "saturate(1.85) contrast(1.18) brightness(1.06)";
    ctx.fillText(e, size * 0.06, size * 0.82);
    ctx.filter = "none";
    ctx.globalCompositeOperation = "source-atop";
    const shine = ctx.createLinearGradient(0, 0, 0, size * 0.62);
    shine.addColorStop(0, "rgba(255,255,255,0.65)");
    shine.addColorStop(0.45, "rgba(255,255,255,0.14)");
    shine.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = shine;
    ctx.fillRect(0, 0, size, size * 0.62);
    const spot = ctx.createRadialGradient(size * 0.3, size * 0.26, 0, size * 0.3, size * 0.26, size * 0.26);
    spot.addColorStop(0, "rgba(255,255,255,0.8)");
    spot.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = spot;
    ctx.beginPath();
    ctx.ellipse(size * 0.3, size * 0.26, size * 0.22, size * 0.14, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    return c;
  };
  const width = (t) => probe.measureText(t).width;
  const img = photo ? await lib.loadImage(photo) : null;
  const scale = img ? Math.min(500 / img.width, 660 / img.height) : 0;
  const pw = img ? img.width * scale : 0, ph = img ? img.height * scale : 0;

  const limit = img ? Math.max(pw - 40, 200) : 500;
  const seg = new Intl.Segmenter();
  const lines = [];
  for (const par of text ? text.split("\n") : []) {
    let line = "";
    for (const word of par.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (width(next) <= limit) { line = next; continue; }
      if (line) lines.push(line);
      line = "";
      for (const { segment } of seg.segment(word)) {
        if (width(line + segment) > limit) { lines.push(line); line = segment; } else line += segment;
      }
    }
    lines.push(line);
  }
  const max = img ? 6 : 24;
  if (lines.length > max) lines.splice(max, lines.length, "…");

  let bw = 0, bh = 0;
  if (img) {
    bw = pw;
    bh = ph + (lines.length ? lines.length * 38 + 22 : 0);
  } else {
    bw = Math.max(0, ...lines.map(width)) + 44;
    let extra = 0;
    if (width(lines.at(-1) || "") + 120 > 540) extra = 24;
    else bw = Math.max(bw, width(lines.at(-1) || "") + 118);
    bh = lines.length * 38 + 24 + extra;
  }
  const items = [["Balas", "reply"], ["Teruskan", "forward"], ["Salin", "copy"], ...(img ? [["Simpan", "save"]] : []), ["Tanya AI", "ai"], ["Hapus", "trash"], ["Lainnya...", "more"]];
  const row = 78.6, menuH = row * items.length + 12;
  const total = 106 + 23 + bh + 24 + menuH;
  const H = Math.ceil(Math.max(1600, total + 230));

  const T = light
    ? { ink: "#0b0b0d", time: "#6c6c70", bar: "#fff", bubble: "#fff", card: "rgba(252,247,246,0.82)", line: "rgba(60,40,40,0.14)", gap: "rgba(60,40,40,0.11)", red: "#b90b34", plus: "#f2f0f0", plusInk: "#55555a" }
    : { ink: "#fff", time: "#a5a5aa", bar: "#232325", bubble: "#262628", card: "rgba(36,34,34,0.78)", line: "rgba(255,255,255,0.11)", gap: "rgba(0,0,0,0.4)", red: "#ff5c6c", plus: "#47474b", plusInk: "#d0d0d4" };

  // latar: obrolan yang diburamkan
  const back = lib.createCanvas(W, H);
  const b = back.getContext("2d");
  const rect = (x, y, w, h, color) => {
    b.fillStyle = color;
    b.beginPath();
    b.roundRect(x, y, w, h, 40);
    b.fill();
  };
  b.fillStyle = "#c0b2ad";
  b.fillRect(0, 0, W, H);
  [[0, 0, 500, 190, "#aaa6a5"], [460, 0, 290, 170, "#e3d6d3"], [0, 190, 115, 380, "#3b3736"], [70, 200, 390, 450, "#ab7a6c"], [150, 330, 250, 230, "#cf9d90"], [590, 380, 170, 620, "#e8cbc2"],
    [420, 170, 290, 125, "#d8e8cc"], [430, 315, 280, 105, "#d9e9ce"], [430, 435, 270, 100, "#d3e4c6"], [40, 570, 230, 120, "#ede7e5"], [0, 800, 130, 320, "#b9a49d"], [60, 880, 520, 420, "#93685b"],
    [500, 1035, 205, 165, "#cfdcc4"], [470, 1270, 280, 130, "#8e4b4b"], [40, 1310, 160, 140, "#f0ebea"], [330, 1370, 300, 100, "#6e4a42"], [100, 1466, 540, 62, "#eae2e0"], [652, 1462, 84, 70, "#6d9a76"]].forEach((r) => rect(...r));

  const canvas = lib.createCanvas(W, H);
  const g = canvas.getContext("2d");
  g.filter = "blur(30px)";
  g.drawImage(back, -50, -50, W + 100, H + 100);
  g.filter = "none";

  const box = (x, y, w, h, r, color) => {
    g.fillStyle = color;
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fill();
  };
  if (!light) box(0, 0, W, H, 0, "rgba(6,6,7,0.8)");
  const write = (t, x, y, size, color, face) => {
    g.font = font(size, face);
    g.fillStyle = color;
    g.fillText(t, x, y);
  };
  const stroke = (d, color, w = 2.6) => {
    g.strokeStyle = color;
    g.lineWidth = w;
    g.lineJoin = g.lineCap = "round";
    g.stroke(new lib.Path2D(d));
  };

  // bar status dan garis beranda
  write(clock, 78, 60, 31, T.ink, "BLBold");
  [10, 15, 20, 25].forEach((h, i) => box(541 + i * 9, 61 - h, 6, h, 2, i < 3 ? T.ink : "rgba(128,128,128,0.55)"));
  stroke("M593 45q14-12 28 0M598 52q9-8 18 0", T.ink, 4.5);
  box(603, 55, 8, 8, 4, T.ink);
  box(639, 37, 44, 25, 7, "#bdb6b3");
  box(639, 37, 20, 25, 7, "#ffcc00");
  box(685, 45, 3, 9, 2, "#bdb6b3");
  write("38", 649, 57, 20, "#000", "BLBold");
  box(238, H - 25, 263, 10, 5, light ? "#000" : "#fff");

  let y = Math.max(90, Math.min(609, H - total - 135));
  box(31, y, 636, 106, 53, T.bar);
  const emoSize = 58;
  ["👍", "❤️", "😂", "😮", "😢", "🙏"].forEach((e, i) => g.drawImage(glossyEmoji(e, emoSize), 52 + i * 81.3, y + 24, emoSize, emoSize));
  g.save();
  g.beginPath();
  g.rect(528, y + 15, 52, 76);
  g.clip();
  g.drawImage(glossyEmoji("🎉", emoSize), 530, y + 24, emoSize, emoSize);
  g.restore();
  box(580, y + 19, 68, 68, 34, T.plus);
  stroke(`M601 ${y + 53}h26M614 ${y + 40}v26`, T.plusInk, 4.5);
  y += 129;

  if (img) {
    if (lines.length) box(32, y, bw, bh, 30, T.bubble);
    g.save();
    g.beginPath();
    g.roundRect(32, y, pw, ph, 30);
    g.clip();
    g.drawImage(img, 32, y, pw, ph);
    g.restore();
    if (time) {
      g.shadowColor = "rgba(0,0,0,0.7)";
      g.shadowBlur = 6;
      write(time, 32 + pw - 80, y + ph - 16, 26, "#fff", "BLMed");
      g.shadowBlur = 0;
    }
    lines.forEach((l, i) => write(l, 52, y + ph + 38 + i * 38, 28, T.ink, "BLMed"));
  } else {
    box(32, y, bw, bh, 30, T.bubble);
    lines.forEach((l, i) => write(l, 54, y + 40 + i * 38, 28, T.ink, "BLMed"));
    if (time) write(time, 32 + bw - 73, y + bh - 12, 19, T.time, "BLMed");
  }
  y += bh + 24;

  box(31, y, 473, menuH, 24, T.card);
  const icons = {
    reply: "M15 5L3 15.5 15 26v-6c8.5 0 14 3 18 10 0-11-6-19-18-19.5Z",
    forward: "M21 5l12 10.5L21 26v-6c-8.5 0-14 3-18 10 0-11 6-19 18-19.5Z",
    copy: "M12 8V4q0-2 2-2h11l8 8v16q0 2-2 2h-6M24 2v7q0 2 2 2h7M5 8h11l9 9v15q0 2-2 2H5q-2 0-2-2V10q0-2 2-2ZM15 8v8q0 2 2 2h8",
    save: "M12 11H9q-3 0-3 3v16q0 3 3 3h18q3 0 3-3V14q0-3-3-3h-3M18 3v20M12 18l6 6 6-6",
    ai: "M18 3q2 13 15 15-13 2-15 15-2-13-15-15 13-2 15-15Z",
    trash: "M4 8h28M13 8V5q0-2 2-2h6q2 0 2 2v3M7 8l2 23q0 2 2 2h14q2 0 2-2l2-23M13 14l.5 13M18 14v13M23 14l-.5 13",
    more: "M18 3a15 15 0 1 0 0.1 0ZM11 18h.2M18 18h.2M25 18h.2",
  };
  items.forEach(([name, icon], i) => {
    const last = i === items.length - 1;
    const top = y + i * row + (last ? 12 : 0);
    const color = icon === "trash" ? T.red : T.ink;
    if (last) box(31, top - 12, 473, 12, 0, T.gap);
    else if (i) box(31, top, 473, 1.2, 0, T.line);
    write(name, 61, top + row / 2 + 10, 27, color, "BLMed");
    g.save();
    g.translate(433, top + row / 2 - 18);
    stroke(icons[icon], color);
    g.restore();
  });
  return canvas.toBuffer("image/jpeg", 92);
}
