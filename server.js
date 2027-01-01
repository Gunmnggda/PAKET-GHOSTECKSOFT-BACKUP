// ../proj/server.ts
import "dotenv/config";
import crypto from "crypto";
import fs from "fs";
import http from "http";
import path from "path";
import zlib from "zlib";
import { renderBl } from "./bl.js";
import { makeSticker } from "./sticker.js";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import express from "express";
import pino from "pino";
var baileys = createRequire(import.meta.url)("@aldy11/baileys");
var makeWASocket = baileys.makeWASocket || baileys.default;
var { useMultiFileAuthState, downloadMediaMessage, fetchLatestBaileysVersion, DisconnectReason, Browsers, getContentType } = baileys;
var __dirname = path.dirname(fileURLToPath(import.meta.url));
var DATA_DIR = path.join(__dirname, "data");
var REGISTRY_FILE = path.join(DATA_DIR, "registry.json");
var PORT = Number(process.env.PORT || process.env.SERVER_PORT || 3e3);
var ADMIN_PIN = String(process.env.ADMIN_PIN || "").trim();
var PER_DEVICE = 2;
var handled = new Set();
var KEEP_MS = 3 * 864e5;
var USED_MS = 12 * 36e5;
var stale = (m, now) => Boolean(m) && (now - m.at >= KEEP_MS || Boolean(m.used) && now - m.used >= USED_MS);
async function sweepMedia(now = Date.now()) {
  for (const s of sessions.values()) {
    for (const [id, p] of s.viewOnce) if (stale(await p, now)) s.viewOnce.delete(id);
    for (const a of s.archive.values()) if (a.media && stale(await a.media, now)) a.media = null;
    for (const list of s.deleted.values()) for (const e of list) if (stale(e.media, now)) e.media = null;
  }
}
var MEDIA_LIMIT = 15 * 1024 * 1024;
var TIME_ZONE = process.env.BOT_TZ || "Asia/Jayapura";
process.on("unhandledRejection", (e) => console.warn("[guard]", e?.message || e));
process.on("uncaughtException", (e) => console.error("[uncaughtException]", e?.message || e));
fs.mkdirSync(DATA_DIR, { recursive: true });
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if (e?.code !== "ENOENT") try {
      fs.copyFileSync(file, `${file}.rusak`);
    } catch {
    }
    return fallback;
  }
}
function writeJson(file, data) {
  try {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data), { mode: 384 });
    fs.renameSync(`${file}.tmp`, file);
  } catch (e) {
    console.warn("[simpan]", e?.message || e);
  }
}
var registry = readJson(REGISTRY_FILE, { sessions: {} });
var saveRegistry = () => writeJson(REGISTRY_FILE, registry);
var STATS_FILE = path.join(DATA_DIR, "stats.json");
var stats = readJson(STATS_FILE, { times: [] });
var sessions = /* @__PURE__ */ new Map();
var authDir = (id) => path.join(DATA_DIR, id, "auth");
function isRegistered(id) {
  try {
    const creds = JSON.parse(fs.readFileSync(path.join(authDir(id), "creds.json"), "utf8"));
    return Boolean(creds?.account || creds?.registered);
  } catch {
    return false;
  }
}
function numberOf(id) {
  try {
    return userPart(JSON.parse(fs.readFileSync(path.join(authDir(id), "creds.json"), "utf8")).me?.id);
  } catch {
    return "";
  }
}
function getSession(id) {
  let s = sessions.get(id);
  if (!s) {
    s = {
      id,
      sock: null,
      generation: 0,
      retry: null,
      retries: 0,
      state: {
        connected: false,
        pairing: false,
        connection: "close",
        pairingMode: null,
        qr: null,
        pairingCode: null,
        phone: null,
        userId: null,
        statusText: "Offline",
        lastError: null
      },
      logs: [],
      clients: /* @__PURE__ */ new Set(),
      viewOnce: /* @__PURE__ */ new Map(),
      archive: /* @__PURE__ */ new Map(),
      deleted: /* @__PURE__ */ new Map(),
      sent: /* @__PURE__ */ new Set(),
      store: /* @__PURE__ */ new Map()
    };
    sessions.set(id, s);
  }
  return s;
}
var jam = (d = /* @__PURE__ */ new Date()) => {
  const opts = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  try {
    return d.toLocaleTimeString("id-ID", { ...opts, timeZone: TIME_ZONE }).replace(".", ":");
  } catch {
    return d.toLocaleTimeString("id-ID", opts).replace(".", ":");
  }
};
var userPart = (jid) => String(jid || "").split("@")[0].split(":")[0];
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => {
    t = setTimeout(() => rej(new Error("timeout")), ms);
  })]).finally(() => clearTimeout(t));
}
function trim(map, max) {
  while (map.size > max) map.delete(map.keys().next().value);
}
function emit(s, event, data) {
  const payload = `event: ${event}
data: ${JSON.stringify(data)}

`;
  for (const res of s.clients) {
    try {
      res.write(payload);
    } catch {
      s.clients.delete(res);
    }
  }
}
function log(s, msg, type = "info") {
  const entry = { t: Date.now(), time: jam(), msg, line: msg, type };
  s.logs.push(entry);
  if (s.logs.length > 200) s.logs.shift();
  emit(s, "log", entry);
  console.log(`[${s.id.slice(4, 10)}] ${msg}`);
}
function clientStatus(s) {
  const rec = registry.sessions[s.id];
  return {
    ...s.state,
    role: rec?.role === "admin" ? "admin" : "member",
    registered: isRegistered(s.id),
    status: s.state.statusText,
    hasQr: Boolean(s.state.qr),
    ownerOnly: true,
    restricted: Boolean(rec?.restricted),
    brand: "GhosteckSoft",
    sessionId: s.id,
    sessionName: rec?.name || null
  };
}
function setState(s, patch) {
  Object.assign(s.state, patch);
  emit(s, "status", clientStatus(s));
}
function inner(message) {
  let m = message;
  for (let i = 0; m && i < 5; i++) {
    const next = m.deviceSentMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m.viewOnceMessageV2Extension?.message || m.ephemeralMessage?.message || m.documentWithCaptionMessage?.message;
    if (!next) break;
    m = next;
  }
  return m || null;
}
function content(message) {
  const m = inner(message);
  const type = m ? getContentType(m) : null;
  return { type: type || null, body: type ? m[type] : null, inner: m };
}
function textOf(message) {
  const { type, body } = content(message);
  if (type === "conversation") return typeof body === "string" ? body : "";
  if (type === "extendedTextMessage") return body?.text || "";
  return body?.caption || "";
}
var KINDS = {
  imageMessage: "image",
  videoMessage: "video",
  audioMessage: "audio",
  documentMessage: "document",
  stickerMessage: "sticker"
};
var LABELS = {
  image: "\u{1F4F7} foto",
  video: "\u{1F3AC} video",
  audio: "\u{1F3B5} audio",
  document: "\u{1F4C4} dokumen",
  sticker: "\u{1F3F7}\uFE0F stiker"
};
async function download(s, sock, msg) {
  const { type, body, inner: m } = content(msg.message);
  const mediaType = type ? KINDS[type] : null;
  if (mediaType !== "image" && mediaType !== "video" && mediaType !== "audio") return null;
  if (Number(body?.fileLength || 0) > MEDIA_LIMIT) return null;
  try {
    const buffer = await withTimeout(
      downloadMediaMessage({ key: msg.key, message: m }, "buffer", {}, {
        logger: pino({ level: "silent" }),
        reuploadRequest: (x) => sock.updateMediaMessage(x)
      }),
      15e3
    );
    if (!buffer?.length || buffer.length > MEDIA_LIMIT) return null;
    const media = { buffer, mediaType, mimetype: body.mimetype || "application/octet-stream", caption: body.caption || "", at: Date.now() };
    return media;
  } catch (e) {
    log(s, `[unduh] gagal: ${e?.message || e}`, "error");
    return null;
  }
}
var mediaPayload = (m, caption) => m.mediaType === "image" ? { image: m.buffer, mimetype: m.mimetype, caption } : m.mediaType === "video" ? { video: m.buffer, mimetype: m.mimetype, caption } : { audio: m.buffer, mimetype: m.mimetype };
async function markDeleted(s, chat, id) {
  const arch = s.archive.get(id);
  if (!arch) return;
  s.archive.delete(id);
  const entry = { id, text: arch.text, kind: arch.kind, time: jam(), media: null };
  const list = s.deleted.get(chat) || [];
  list.push(entry);
  if (list.length > 30) list.shift();
  s.deleted.set(chat, list);
  trim(s.deleted, 200);
  entry.media = await arch.media || null;
  log(s, "[hapus] satu pesan terhapus dicatat");
}
// Perintah khusus sesi mode admin. Tambahkan di sini, contoh: ".info": (reply) => reply({ text: "..." })
var ADMIN_COMMANDS = {
  ".r": async (reply, { s, sock, msg }) => {
    const quoted = content(msg.message).body?.contextInfo?.stanzaId;
    if (!quoted) return reply({ text: "Balas (reply) media *sekali lihat* dengan *.r* untuk mengirimkannya ke chat diri sendiri." });
    const media = await (s.viewOnce.get(quoted) || null);
    if (!media?.buffer.length) {
      return reply({ text: "Media sekali lihat tidak ada di cache.\nBot harus online saat media itu dikirim, atau media sudah terhapus otomatis." });
    }
    const self = bare(sock.user?.id || "");
    if (!self) return reply({ text: "Sesi belum tertaut ke WhatsApp." });
    await sock.sendMessage(self, mediaPayload(media, media.caption || "GhosteckSoft \xB7 R"));
    media.used ||= Date.now();
    if (!isSelfChat(sock, msg.key)) await reply({ text: "\u2705 Terkirim ke chat diri sendiri." });
  },
};
var isAdminSession = (id) => registry.sessions[id]?.role === "admin";
async function runCommand(s, sock, msg, text) {
  const chat = msg.key.remoteJid;
  const startedAt = Date.now();
  let measured = false;
  const reply = async (payload) => {
    const target = isSelfChat(sock, msg.key) && sock.user?.id ? bare(sock.user.id) : chat;
    const result = await sock.sendMessage(target, payload, { quoted: msg });
    if (result?.key?.id) {
      s.sent.add(result.key.id);
      if (s.sent.size > 300) s.sent.delete(s.sent.values().next().value);
    }
    if (!measured) {
      measured = true;
      stats.times = [...stats.times, Date.now() - startedAt].slice(-20);
      writeJson(STATS_FILE, stats);
    }
  };
  if (registry.sessions[s.id]?.restricted) return reply({ text: "\u26D4 Perintah bot sedang dibatasi oleh admin." });
  if (Object.hasOwn(ADMIN_COMMANDS, text)) {
    return isAdminSession(s.id) ? ADMIN_COMMANDS[text](reply, { s, sock, msg }) : reply({ text: "\u26D4 Perintah ini khusus admin." });
  }
  if (text === ".s") {
    const info = content(msg.message).body?.contextInfo;
    const quotedMsg = info?.quotedMessage;
    if (!quotedMsg) return reply({ text: "Balas (reply) foto atau video dengan *.s* untuk dijadikan stiker." });
    if (Object.keys(quotedMsg).some((k) => k.startsWith("viewOnce"))) return reply({ text: "Media sekali lihat tidak bisa dijadikan stiker." });
    const got = await download(s, sock, { key: { remoteJid: chat, id: info.stanzaId, participant: info.participant }, message: quotedMsg });
    if (!got) return reply({ text: "Balas (reply) foto atau video (bukan audio) dengan *.s*, dan pastikan ukurannya belum melebihi batas." });
    if (got.mediaType !== "image" && got.mediaType !== "video") return reply({ text: "Hanya foto atau video yang bisa dijadikan stiker." });
    try {
      const { webp, hadAudio } = await makeSticker(got.buffer, got.mediaType);
      await reply({ sticker: webp });
      if (hadAudio) await reply({ text: "\u2139\uFE0F Stiker WhatsApp tidak bisa memuat suara, jadi suaranya tidak ikut." });
    } catch (e) {
      log(s, `[.s] ${e?.message || e}`, "error");
      return reply({ text: "Gagal membuat stiker. Cek log di web." });
    }
    return;
  }
  if (text.startsWith(".bl")) {
    const info = content(msg.message).body?.contextInfo;
    const quoted = info?.quotedMessage;
    const q = quoted ? content(quoted) : null;
    if (quoted && (q.body?.viewOnce || Object.keys(quoted).some((k) => k.startsWith("viewOnce")))) return reply({ text: "Media sekali lihat tidak bisa dipakai untuk .bl" });
    let photo = null;
    if (q?.type === "imageMessage") {
      const got = await download(s, sock, { key: { remoteJid: chat, id: info.stanzaId, participant: info.participant }, message: quoted }) || await s.archive.get(info.stanzaId)?.media;
      photo = got?.buffer?.length ? got.buffer : null;
      if (!photo) return reply({ text: "Fotonya gagal diunduh. Coba kirim ulang fotonya." });
    }
    const isi = quoted ? textOf(quoted).trim() : "";
    if (!photo && !isi) return reply({ text: "Balas (reply) pesan teks atau foto, lalu ketik .bl y (terang) atau .bl n (gelap)" });
    const ts = s.times?.get(info.stanzaId);
    const hm = (d) => jam(d).slice(0, 5).replace(":", ".");
    try {
      const image = await renderBl({ text: isi.slice(0, 700), photo, time: ts ? hm(new Date(ts * 1e3)) : "", clock: hm(new Date()), light: text.endsWith("y") });
      return await reply(ts ? { image } : { image, caption: "Jam kirim pesan ini tidak tercatat, jadi tidak ditampilkan." });
    } catch (e) {
      log(s, `[.bl] ${e?.message || e}`, "error");
      return reply({ text: "Gagal membuat gambar. Cek log di web." });
    }
  }
  if (text === ".hai") {
    const hour = Number(jam().slice(0, 2));
    const salam = hour >= 4 && hour < 11 ? "pagi" : hour >= 11 && hour < 15 ? "siang" : hour >= 15 && hour < 18 ? "sore" : "malam";
    const nama = registry.sessions[s.id]?.name || "Kak";
    const daftar = [".rvo", ".pesan", ".bl", ".s", ...isAdminSession(s.id) ? Object.keys(ADMIN_COMMANDS) : []].map((c) => "`" + c + "`").join("\n");
    return reply({ text: `> Selamat ${salam} :  ${nama}\n*_GhosteckSoft siap melayani_*\n\n_\`List Perintah :\`_\n\n${daftar}` });
  }
  if (text === ".pesan") {
    const list = s.deleted.get(chat) || [];
    if (!list.length) return reply({ text: "Belum ada pesan terhapus di chat ini." });
    let out = "List Pesan Delete :\n\n";
    list.forEach((item, i) => {
      const tag = item.kind ? LABELS[item.kind] : "";
      const body = [item.text.trim(), tag].filter(Boolean).join(" + ") || "(tanpa teks)";
      out += `${i + 1}. ${body} (${item.time})
`;
    });
    await reply({ text: out });
    for (const item of list.slice(-10)) {
      if (!item.media?.buffer.length) continue;
      await reply(mediaPayload(item.media, item.text || `Pesan terhapus (${item.time})`));
      item.media.used ||= Date.now();
    }
    return;
  }
  const quoted = content(msg.message).body?.contextInfo?.stanzaId;
  if (!quoted) return reply({ text: "Balas (reply) media *sekali lihat* dengan *.rvo*" });
  const media = await (s.viewOnce.get(quoted) || null);
  if (!media?.buffer.length) {
    return reply({ text: "Media sekali lihat tidak ada di cache.\nBot harus online saat media itu dikirim, atau media sudah terhapus otomatis." });
  }
  await reply(mediaPayload(media, media.caption || "GhosteckSoft \xB7 RVO"));
  media.used ||= Date.now();
}
var bare = (jid) => String(jid || "").replace(/:\d+(?=@)/, "");
var ownJids = (sock) => [sock.user?.id, sock.user?.lid, sock.authState?.creds?.me?.lid].map(bare).filter(Boolean);
var isSelfChat = (sock, key) => [key.remoteJid, key.remoteJidAlt].map(bare).some((j) => j && ownJids(sock).includes(j));
function isOwn(sock, msg) {
  if (msg.key.fromMe || isSelfChat(sock, msg.key)) return true;
  const own = ownJids(sock);
  return [msg.key.participant, msg.key.participantAlt, msg.participant].map(bare).some((j) => j && own.includes(j));
}
function rememberTime(s, msg) {
  const ts = Number(msg?.messageTimestamp);
  if (!msg?.key?.id || !ts) return;
  s.times ||= new Map();
  s.times.set(msg.key.id, ts);
  if (s.times.size > 5e3) s.times.delete(s.times.keys().next().value);
}
function onMessage(s, sock, msg, source) {
  rememberTime(s, msg);
  const key = msg?.key;
  const chat = key?.remoteJid;
  if (!key?.id || !msg.message || !chat || chat.endsWith("@broadcast")) return;
  s.store.set(key.id, msg.message);
  trim(s.store, 500);
  const protocol = msg.message.protocolMessage;
  if (protocol) {
    if (protocol.type === 0 && protocol.key?.id) void markDeleted(s, chat, protocol.key.id);
    return;
  }
  const raw = msg.message;
  const { type, body } = content(raw);
  const once = Boolean(raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension || body?.viewOnce);
  if (!isOwn(sock, msg)) {
    if (once) {
      s.viewOnce.set(key.id, download(s, sock, msg));
      trim(s.viewOnce, 100);
      return;
    }
    const kind = type ? KINDS[type] || null : null;
    s.archive.set(key.id, { text: textOf(raw), kind, media: kind ? download(s, sock, msg) : null });
    trim(s.archive, 500);
    return;
  }
  if (s.sent.has(key.id)) return;
  const sentAt = Number(msg.messageTimestamp || 0) * 1e3;
  if (source !== "notify" && (!sentAt || Date.now() - sentAt > 6e4)) return;
  const text = textOf(raw).trim().toLowerCase();
  if (text !== ".hai" && text !== ".pesan" && text !== ".rvo" && text !== ".s" && !/^\.bl(\s+[yn])?$/.test(text) && !Object.hasOwn(ADMIN_COMMANDS, text)) return;
  if (s.archive.has(`cmd:${key.id}`)) return;
  s.archive.set(`cmd:${key.id}`, { text: "", kind: null, media: null });
  const once_ = `${userPart(sock.user?.id)}:${key.id}`;
  if (handled.has(once_)) return;
  log(s, `Perintah ${text} diterima${isSelfChat(sock, key) ? " (chat diri sendiri)" : ""}.`, "info");
  handled.add(once_);
  if (handled.size > 500) handled.delete(handled.values().next().value);
  runCommand(s, sock, msg, text).catch((e) => log(s, `[perintah] gagal: ${e?.message || e}`, "error"));
}
var version = null;
async function waVersion() {
  if (version) return version;
  try {
    version = (await withTimeout(fetchLatestBaileysVersion(), 3e3)).version;
  } catch {
    return [2, 3e3, 1015901307];
  }
  return version;
}
function stop(s) {
  s.generation++;
  if (s.retry) clearTimeout(s.retry);
  s.retry = null;
  if (s.sock) {
    try {
      s.sock.ev?.removeAllListeners();
      s.sock.end(void 0);
    } catch {
    }
    s.sock = null;
  }
  setState(s, { connected: false, pairing: false, connection: "close", pairingMode: null, qr: null, pairingCode: null, statusText: "Offline" });
}
var queues = /* @__PURE__ */ new Map();
function start(s, opts = {}) {
  const next = (queues.get(s.id) || Promise.resolve()).catch(() => {
  }).then(() => connect(s, opts));
  queues.set(s.id, next);
  return next;
}
async function connect(s, { phone = null, preferQr = false }) {
  if (!registry.sessions[s.id]) return;
  stop(s);
  const generation = s.generation;
  fs.mkdirSync(authDir(s.id), { recursive: true });
  const registered = isRegistered(s.id);
  const { state, saveCreds } = await useMultiFileAuthState(authDir(s.id));
  const v = await waVersion();
  if (generation !== s.generation || !registry.sessions[s.id]) return;
  const sock = makeWASocket({
    version: v,
    auth: state,
    logger: pino({ level: "silent" }),
    browser: Browsers?.android?.("Chrome") || ["Android", "Chrome", "14.0.0"],
    syncFullHistory: false,
    markOnlineOnConnect: false,
    maxMsgRetryCount: 3,
    getMessage: async (k) => s.store.get(k?.id),
    printQRInTerminal: false,
    defaultQueryTimeoutMs: 15e3
  });
  s.sock = sock;
  const alive = () => generation === s.generation;
  sock.ev.on("creds.update", saveCreds);
  setState(s, {
    pairing: !registered,
    connection: "connecting",
    pairingMode: preferQr ? "qr" : phone ? "number" : null,
    phone: phone || s.state.phone,
    lastError: null,
    statusText: registered ? "Menghubungkan\u2026" : "Menunggu pairing\u2026"
  });
  if (phone && !preferQr && !registered) {
    void (async () => {
      for (let attempt = 1; attempt <= 3; attempt++) {
        await sleep(1500);
        if (!alive() || s.state.connected) return;
        try {
          const code = await sock.requestPairingCode(phone);
          if (!alive() || !code) continue;
          setState(s, { pairingCode: code, statusText: "Kode pairing siap" });
          emit(s, "pairing_code", { code, phone });
          log(s, "[pairing] kode siap");
          return;
        } catch (e) {
          log(s, `[pairing] percobaan ${attempt} gagal: ${e?.message || e}`, "error");
        }
      }
      if (alive()) setState(s, { statusText: "Gagal dapat kode", lastError: "Gagal meminta kode pairing" });
    })();
  }
  sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    if (!alive()) return;
    if (qr) {
      setState(s, { qr, pairing: true, statusText: "Scan QR" });
      emit(s, "qr", { qr });
    }
    if (connection === "open") {
      s.retries = 0;
      setState(s, { connected: true, pairing: false, connection: "open", pairingMode: null, qr: null, pairingCode: null, userId: userPart(sock.user?.id), lastError: null, statusText: "Online" });
      log(s, "[bot] tersambung. Perintah: .hai | .rvo | .pesan");
    }
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        stop(s);
        fs.rmSync(authDir(s.id), { recursive: true, force: true });
        setState(s, { statusText: "Logged out", lastError: "Sesi keluar, tautkan ulang" });
        return;
      }
      setState(s, { connected: false, connection: "close", statusText: "Offline" });
      if (!isRegistered(s.id) && s.retries >= 3) return;
      const delay = Math.min(6e4, 2e3 * 2 ** Math.min(s.retries++, 5));
      log(s, `[bot] koneksi putus, sambung ulang ${delay / 1e3} detik`);
      s.retry = setTimeout(() => start(s, { phone: s.state.phone }).catch((e) => log(s, String(e?.message || e), "error")), delay);
    }
  });
  sock.ev.on("messages.upsert", ({ messages, type }) => {
    if (!alive()) return;
    for (const msg of messages || []) {
      try {
        onMessage(s, sock, msg, type);
      } catch (e) {
        log(s, `[pesan] ${e?.message || e}`, "error");
      }
    }
  });
  sock.ev.on("messaging-history.set", ({ messages }) => {
    for (const m of messages || []) rememberTime(s, m);
  });
  sock.ev.on("messages.update", (updates) => {
    if (!alive()) return;
    for (const u of updates || []) {
      const upd = u?.update || {};
      const protocol = upd.message?.protocolMessage || upd.protocolMessage;
      const revoked = protocol?.type === 0 || upd.messageStubType === 1;
      const target = protocol?.key || u?.key;
      if (revoked && target?.id && u.key?.remoteJid) void markDeleted(s, u.key.remoteJid, target.id);
    }
  });
}
function remove(id) {
  const s = getSession(id);
  delete registry.sessions[id];
  saveRegistry();
  stop(s);
  emit(s, "status", clientStatus(s));
  for (const res of s.clients) res.end();
  sessions.delete(id);
  queues.delete(id);
  fs.rmSync(path.join(DATA_DIR, id), { recursive: true, force: true });
}
var sha = (v) => crypto.createHash("sha256").update(v).digest();
var same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
var fails = [];
var adminTokens = /* @__PURE__ */ new Map();
function blocked(req) {
  const limit = Date.now() - 10 * 60 * 1e3;
  while (fails.length && fails[0].at < limit) fails.shift();
  return fails.length >= 30 || fails.filter((f) => f.ip === req.ip).length >= 5;
}
function requireSession(req, res, next) {
  const id = String(req.headers["x-session-id"] || "");
  const token = String(req.headers["x-session-token"] || "");
  const rec = Object.prototype.hasOwnProperty.call(registry.sessions, id) ? registry.sessions[id] : null;
  if (!rec || !token || !same(sha(token).toString("hex"), rec.tokenHash)) {
    res.status(403).json({ error: "Sesi tidak dikenali server. Buat sesi baru.", code: "SESSION_EXPIRED" });
    return;
  }
  res.locals.session = getSession(id);
  next();
}
function requireAdmin(req, res, next) {
  const token = String(req.headers.authorization || "").replace(/^Bearer /, "");
  if ((adminTokens.get(token) || 0) < Date.now()) {
    res.status(401).json({ error: "Sesi admin belum terautentikasi." });
    return;
  }
  next();
}
var app = express();
app.use(express.json({ limit: "32kb" }));
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
var connectedCount = () => [...sessions.values()].filter((s) => s.state.connected).length;
app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});
app.get("/api/ping", (_req, res) => {
  res.json({ ok: true });
});
app.get("/api/stats", (_req, res) => {
  const ids = Object.keys(registry.sessions);
  const online = connectedCount();
  const t = stats.times;
  res.json({
    brand: "GhosteckSoft",
    connected: online,
    onlineSessions: online,
    totalSessions: ids.length,
    offlineSessions: ids.length - online,
    registered: ids.filter(isRegistered).length,
    restrictedSessions: ids.filter((id) => registry.sessions[id].restricted).length,
    totalUsers: ids.filter(isRegistered).length,
    botResponseMs: t.length ? Math.max(1, Math.round(t.reduce((a, b) => a + b, 0) / t.length)) : null,
    cacheViewOnce: [...sessions.values()].reduce((n, x) => n + x.viewOnce.size, 0),
    deletedTracked: 0,
    logs: 0,
    serverAlive: true,
    statusText: online ? "Online" : "Offline"
  });
});
app.post("/api/sessions", (req, res) => {
  const name = String(req.body?.name || "").trim();
  if (!name || name.length > 60) return void res.status(400).json({ error: "Nama sesi wajib diisi, maksimal 60 karakter." });
  const deviceId = String(req.body?.deviceId || "");
  if (!/^[\w-]{8,64}$/.test(deviceId)) return void res.status(400).json({ error: "Muat ulang halaman lalu coba lagi." });
  if (Object.values(registry.sessions).filter((r) => r.deviceId === deviceId).length >= PER_DEVICE) return void res.status(409).json({ error: `Maksimal ${PER_DEVICE} sesi per perangkat. Hapus salah satu dulu.` });
  const role = req.body?.role === "admin" ? "admin" : "member";
  if (role === "admin") {
    if (!ADMIN_PIN) return void res.status(503).json({ error: "Isi ADMIN_PIN di file .env." });
    if (blocked(req)) return void res.status(429).json({ error: "Terlalu banyak percobaan salah. Coba 10 menit lagi." });
    if (!same(String(req.body?.pin || ""), ADMIN_PIN)) {
      fails.push({ ip: req.ip || "", at: Date.now() });
      return void res.status(401).json({ error: "PIN admin salah." });
    }
  }
  const sessionId = `XEN-${crypto.randomBytes(24).toString("hex")}`;
  const sessionToken = crypto.randomBytes(32).toString("base64url");
  registry.sessions[sessionId] = { name, role, deviceId, tokenHash: sha(sessionToken).toString("hex"), createdAt: (/* @__PURE__ */ new Date()).toISOString(), restricted: false };
  saveRegistry();
  res.status(201).json({ success: true, sessionId, sessionToken, name });
});
app.delete("/api/sessions/current", requireSession, (_req, res) => {
  remove(res.locals.session.id);
  res.json({ success: true, dataRetained: false });
});
app.get("/api/status", requireSession, (_req, res) => {
  res.json(clientStatus(res.locals.session));
});
app.get("/api/logs", requireSession, (_req, res) => {
  res.json({ logs: res.locals.session.logs.slice(-100) });
});
app.delete("/api/logs", requireSession, (_req, res) => {
  res.locals.session.logs.length = 0;
  res.json({ success: true });
});
app.post("/api/pair", requireSession, async (req, res) => {
  const s = res.locals.session;
  let phone = String(req.body?.phone || req.body?.number || "").replace(/\D/g, "");
  if (phone.startsWith("0")) phone = `62${phone.slice(1)}`;
  const preferQr = Boolean(req.body?.qr);
  if (!preferQr && (phone.length < 10 || phone.length > 15)) return void res.status(400).json({ error: "Nomor tidak valid. Contoh: 6281234567890" });
  try {
    s.retries = 0;
    s.state.pairingCode = null;
    if (!isRegistered(s.id)) {
      stop(s);
      fs.rmSync(authDir(s.id), { recursive: true, force: true });
    }
    await start(s, { phone: phone || null, preferQr });
    for (let i = 0; !preferQr && i < 56 && !s.state.pairingCode && !s.state.lastError; i++) await sleep(500);
    res.json({ success: true, phone: phone || null, pairingCode: s.state.pairingCode, pending: !preferQr && !s.state.pairingCode });
  } catch (e) {
    res.status(500).json({ error: e?.message || "Gagal pairing" });
  }
});
app.post("/api/pair/cancel", requireSession, (_req, res) => {
  stop(res.locals.session);
  res.json({ success: true });
});
app.post("/api/bot/:action", requireSession, async (req, res) => {
  const s = res.locals.session;
  const action = req.params.action;
  try {
    if (action === "start" || action === "restart") {
      s.retries = 0;
      if (action === "restart" || !s.sock || !s.state.connected) {
        await start(s, { phone: s.state.phone, preferQr: !isRegistered(s.id) });
      }
    } else if (action === "stop") stop(s);
    else return void res.status(400).json({ error: "Aksi tidak dikenal" });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e?.message || "Server error" });
  }
});
app.get("/api/events", requireSession, (req, res) => {
  const s = res.locals.session;
  if (s.clients.size >= 5) s.clients.values().next().value?.end();
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.write(`event: status
data: ${JSON.stringify(clientStatus(s))}

`);
  res.write(`event: logs
data: ${JSON.stringify(s.logs.slice(-50))}

`);
  s.clients.add(res);
  const beat = setInterval(() => res.write(": ping\n\n"), 25e3);
  res.on("close", () => {
    clearInterval(beat);
    s.clients.delete(res);
  });
});
app.get("/api/admin/auth-status", (_req, res) => {
  res.json({ configured: Boolean(ADMIN_PIN), claimed: true });
});
app.post("/api/admin/auth", (req, res) => {
  if (!ADMIN_PIN) return void res.status(503).json({ error: "Isi ADMIN_PIN di file .env." });
  if (blocked(req)) return void res.status(429).json({ error: "Terlalu banyak percobaan salah. Coba 10 menit lagi." });
  if (!same(String(req.body?.pin || ""), ADMIN_PIN)) {
    fails.push({ ip: req.ip || "", at: Date.now() });
    return void res.status(401).json({ error: "Kode akses salah." });
  }
  const token = crypto.randomBytes(32).toString("base64url");
  adminTokens.set(token, Date.now() + 12 * 60 * 60 * 1e3);
  res.json({ success: true, token });
});
app.get("/api/admin/sessions", requireAdmin, (_req, res) => {
  res.json({
    sessions: Object.entries(registry.sessions).map(([id, rec]) => {
      const s = getSession(id);
      const level = s.state.connected ? "online" : s.state.connection === "connecting" ? "standby" : "offline";
      const phone = String(s.state.userId || s.state.phone || "");
      return {
        sessionId: id,
        name: rec.name,
        connected: s.state.connected,
        registered: isRegistered(id),
        statusLevel: level,
        statusBadge: level === "online" ? "ONLINE" : level === "standby" ? "CONNECTING" : "STANDBY",
        statusDetail: s.state.statusText,
        phoneMasked: phone ? `${phone.slice(0, 4)}\u2022\u2022\u2022\u2022${phone.slice(-3)}` : null,
        restricted: rec.restricted,
        role: rec.role === "admin" ? "admin" : "member",
        ownerOnly: true,
        createdLabel: new Date(rec.createdAt).toLocaleDateString("id-ID")
      };
    })
  });
});
app.post("/api/admin/broadcast", requireAdmin, async (req, res) => {
  const message = String(req.body?.message || "").trim();
  if (!message || message.length > 2e3) return void res.status(400).json({ error: "Pesan wajib diisi (maksimal 2000 karakter)." });
  let ok = 0, fail = 0, skip = 0;
  for (const s of sessions.values()) {
    if (!s.state.connected || !s.sock?.user?.id) {
      skip++;
      continue;
    }
    try {
      await s.sock.sendMessage(`${userPart(s.sock.user.id)}@s.whatsapp.net`, { text: `\u{1F4E2} *Broadcast GhosteckSoft Admin*

${message}` });
      ok++;
    } catch {
      fail++;
    }
  }
  res.json({ success: true, ok, fail, skip });
});
app.post("/api/admin/restrict", requireAdmin, (req, res) => {
  const id = String(req.body?.sessionId || "");
  if (!Object.prototype.hasOwnProperty.call(registry.sessions, id)) return void res.status(404).json({ error: "Sesi tidak ditemukan." });
  const number = numberOf(id);
  const ids = Object.keys(registry.sessions).filter((x) => x === id || number && numberOf(x) === number);
  for (const x of ids) registry.sessions[x].restricted = Boolean(req.body?.restricted);
  saveRegistry();
  for (const x of ids) setState(getSession(x), {});
  res.json({ success: true, restricted: registry.sessions[id].restricted });
});
app.post("/api/admin/start-all", requireAdmin, (_req, res) => {
  void (async () => {
    for (const id of Object.keys(registry.sessions)) {
      const s = getSession(id);
      if (!isRegistered(id) || s.sock) continue;
      await start(s).catch((e) => console.warn("[start-all]", e?.message || e));
      await sleep(1500);
    }
  })();
  res.json({ success: true });
});
app.post("/api/admin/emergency-stop", requireAdmin, (_req, res) => {
  let stopped = 0;
  for (const s of sessions.values()) {
    if (s.sock || s.retry) stopped++;
    stop(s);
  }
  res.json({ success: true, stopped });
});
app.delete("/api/admin/sessions/:id", requireAdmin, (req, res) => {
  const id = String(req.params.id);
  if (!Object.prototype.hasOwnProperty.call(registry.sessions, id)) return void res.status(404).json({ error: "Sesi tidak ditemukan." });
  remove(id);
  res.json({ success: true });
});
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Endpoint tidak ditemukan" });
});
app.get("/versi", (req, res) => res.set("Cache-Control", "no-store").type("text").send("GhosteckSoft versi 18"));
var dist = path.join(__dirname, "dist");
var packed = new Map(["app.js", "style.css", "qrcode.min.js", "gs.js"].map((f) => {
  const raw = fs.readFileSync(path.join(dist, f));
  return [`/${f}`, { body: zlib.gzipSync(raw), etag: `"${sha(raw).toString("hex").slice(0, 20)}"`, type: path.extname(f) }];
}));
app.use((req, res, next) => {
  const f = packed.get(req.path);
  if (!f || !/\bgzip\b/.test(req.headers["accept-encoding"] || "")) return next();
  res.set({ "Content-Encoding": "gzip", "Cache-Control": "no-cache", ETag: f.etag, Vary: "Accept-Encoding" });
  res.type(f.type).send(f.body);
});
app.use(express.static(dist));
app.use((_req, res) => {
  res.sendFile(path.join(dist, "index.html"));
});
setInterval(() => sweepMedia().catch(() => {}), 5 * 6e4).unref();
console.log("GhosteckSoft versi 18 dimulai");
http.createServer(app).listen(PORT, "0.0.0.0", () => {
  console.log(`GhosteckSoft berjalan di port ${PORT} (${PER_DEVICE} sesi per perangkat)`);
  void (async () => {
    for (const id of Object.keys(registry.sessions)) {
      if (!isRegistered(id)) continue;
      await start(getSession(id)).catch((e) => console.warn("[boot]", e?.message || e));
      await sleep(1500);
    }
  })();
});
