// Gambar ".s": mengubah foto atau video jadi stiker 1x1.
import { spawn } from "child_process";
import { tmpdir } from "os";
import path from "path";
import fs from "fs/promises";

async function resolveBin(pkg, prop, fallback) {
  try {
    const mod = await import(pkg);
    const val = mod.default ?? mod;
    return (prop ? val?.[prop] : val) || fallback;
  } catch {
    return fallback;
  }
}
const ffmpegBin = await resolveBin("ffmpeg-static", null, "ffmpeg");
const ffprobeBin = await resolveBin("ffprobe-static", "path", "ffprobe");

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => reject(e));
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim().slice(-500) || `exit ${code}`))));
  });
}

export async function hasAudioTrack(inPath) {
  try {
    const out = await run(ffprobeBin, ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", inPath]);
    return out.trim().length > 0;
  } catch {
    return false;
  }
}

export async function makeSticker(buffer, mediaType) {
  const dir = await fs.mkdtemp(path.join(tmpdir(), "stk-"));
  const inPath = path.join(dir, mediaType === "video" ? "in.mp4" : "in.jpg");
  const outPath = path.join(dir, "out.webp");
  await fs.writeFile(inPath, buffer);
  try {
    const audio = mediaType === "video" ? await hasAudioTrack(inPath) : false;
    const crop = "scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba";
    if (mediaType === "image") {
      await run(ffmpegBin, ["-y", "-i", inPath, "-vf", crop, "-c:v", "libwebp", "-lossless", "0", "-quality", "80", "-preset", "picture", "-an", "-vsync", "0", outPath]);
    } else {
      await run(ffmpegBin, ["-y", "-t", "6", "-i", inPath, "-vf", `fps=15,${crop}`, "-c:v", "libwebp", "-lossless", "0", "-quality", "60", "-preset", "default", "-loop", "0", "-an", "-vsync", "0", outPath]);
    }
    const stat = await fs.stat(outPath);
    if (stat.size > 1e6) throw new Error("Hasil stiker terlalu besar (>1MB). Coba video yang lebih pendek.");
    return { webp: await fs.readFile(outPath), hadAudio: audio };
  } finally {
    fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
