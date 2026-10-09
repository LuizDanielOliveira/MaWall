/** Encode the Blender PNG sequence for the experimental Login V5 visual.
 * No browser 3D runtime, remote assets, audio, or global tool installation.
 * Usage: node scripts/design/encode-login-motion.mjs --work /path/to/scene --ffmpeg /path/to/ffmpeg
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { writeLoginMotionAssetModule } from "./login-motion-assets.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
};
const ffmpeg = arg("--ffmpeg", process.env.FFMPEG_BIN || "ffmpeg");
const workArgument = arg("--work");
if (!workArgument) {
  throw new Error(
    "Pass --work with the reviewed scene directory; no previous experiment is selected automatically",
  );
}
const work = resolve(root, workArgument);
// Relative validation paths belong to the reviewed scene directory, not cwd.
const validationPath = resolve(
  work,
  arg("--validation", "validation-report.json"),
);
// Stage all four outputs before publishing a visually consistent asset set.
const assets = resolve(root, arg("--output", resolve(work, "encoded")));
const publicRelative = relative(resolve(root, "apps/web/public"), assets);
if (
  publicRelative === "" ||
  (publicRelative !== ".." &&
    !publicRelative.startsWith(`..${sep}`) &&
    !isAbsolute(publicRelative))
) {
  throw new Error(
    "Encode into a staging directory outside apps/web/public; publish all four reviewed media files with the generated TypeScript module together",
  );
}
const frames = resolve(work, "frames");
const manifest = JSON.parse(
  await readFile(resolve(work, "scene-manifest.json"), "utf8"),
);
const fps = manifest.fps;
const count = manifest.frames;
const [sourceWidth, sourceHeight] = manifest.resolution;
const highFrameRate = fps === 60;
const desktopSize = highFrameRate ? 1440 : 1080;
const durationSeconds = count / fps;
// Ten seconds is approved for the new 60fps scene. Keep archived 24/30fps
// deliveries at eight seconds instead of accepting any internally consistent
// duration or silently extending the older delivery profiles.
const approvedDurations = highFrameRate ? [8, 10] : [8];
if (
  !Number.isInteger(fps) ||
  ![24, 30, 60].includes(fps) ||
  !Number.isInteger(count) ||
  !approvedDurations.includes(durationSeconds) ||
  !Number.isInteger(sourceWidth) ||
  sourceWidth !== sourceHeight ||
  sourceWidth < desktopSize ||
  sourceWidth > 2160 ||
  !Number.isFinite(manifest.loop_transform_error) ||
  manifest.loop_transform_error > 0.0001 ||
  (manifest.endpoint !== undefined && manifest.endpoint !== count + 1) ||
  [manifest.seconds, manifest.duration_seconds, manifest.durationSeconds].some(
    (value) =>
      value !== undefined &&
      (!Number.isFinite(value) || value !== durationSeconds),
  )
) {
  throw new Error("Invalid scene timing, resolution, or loop seam in manifest");
}
const render = JSON.parse(
  await readFile(resolve(work, "render-report.json"), "utf8"),
);
const renderDurationSeconds = render.frames?.length / render.fps;
const savedRenderRangeRequired =
  durationSeconds === 10 ||
  render.frameStart !== undefined ||
  render.frameEnd !== undefined;
const requestedRenderSequenceRequired =
  durationSeconds === 10 || render.framesRequested !== undefined;
const savedRenderRangeVerified =
  render.frameStart === 1 && render.frameEnd === count;
const requestedRenderSequenceVerified =
  Array.isArray(render.framesRequested) &&
  render.framesRequested.length === count &&
  render.framesRequested.every((frame, index) => frame === index + 1);
const projectHash = createHash("sha256")
  .update(await readFile(resolve(work, manifest.editable_project)))
  .digest("hex");
if (
  render.status !== "complete" ||
  render.mode !== "animation" ||
  render.sourceSHA256 !== projectHash ||
  !render.sourceUnchanged ||
  !Array.isArray(render.frames) ||
  render.frames.length !== count ||
  render.fps !== fps ||
  !Number.isFinite(renderDurationSeconds) ||
  Math.abs(renderDurationSeconds - durationSeconds) > 0.000001 ||
  (savedRenderRangeRequired && !savedRenderRangeVerified) ||
  (requestedRenderSequenceRequired && !requestedRenderSequenceVerified) ||
  (render.durationSeconds !== undefined &&
    (!Number.isFinite(render.durationSeconds) ||
      Math.abs(render.durationSeconds - renderDurationSeconds) > 0.000001)) ||
  render.resolution[0] !== sourceWidth ||
  render.resolution[1] !== sourceHeight ||
  render.frames.some((entry, index) => entry.frame !== index + 1)
) {
  throw new Error(
    "The complete render receipt does not match this Blender scene",
  );
}
const validation = JSON.parse(await readFile(validationPath, "utf8"));
if (
  validation.status !== "passed" ||
  validation.blend_sha256 !== projectHash ||
  validation.blend_sha256_after_audit !== projectHash ||
  validation.source_file_stable_during_audit !== true ||
  validation.sampling?.useful_frames?.length !== 2 ||
  validation.sampling.useful_frames[0] !== 1 ||
  validation.sampling.useful_frames[1] !== count ||
  validation.sampling.exclusive_endpoint !== count + 1 ||
  validation.sampling.fps !== fps ||
  !Number.isFinite(validation.sampling.duration_seconds) ||
  Math.abs(validation.sampling.duration_seconds - durationSeconds) > 0.000001 ||
  (highFrameRate &&
    (durationSeconds === 10 ||
      validation.sampling.full_cycle_samples !== undefined ||
      validation.sampling.subframes !== undefined) &&
    (validation.sampling.full_cycle_samples !== count * 4 ||
      !Array.isArray(validation.sampling.subframes) ||
      validation.sampling.subframes.length !== 4 ||
      validation.sampling.subframes.some(
        (subframe, index) => subframe !== index / 4,
      )))
) {
  throw new Error(
    `The passed validation report does not match this Blender scene: ${validationPath}`,
  );
}
const cropHeight = Math.round((sourceHeight * 2) / 3 / 2) * 2;
const cropY = Number(
  arg("--crop-y", Math.round((sourceHeight - cropHeight) / 2)),
);
if (!Number.isInteger(cropY) || cropY < 0 || cropY + cropHeight > sourceHeight)
  throw new Error("Mobile crop must stay inside the rendered image");
const mobileFilter = `crop=${sourceWidth}:${cropHeight}:0:${cropY},scale=720:480:flags=lanczos`;
// Fail before replacing an existing preview if rendering did not finish.
for (let frame = 1; frame <= count; frame++) {
  const file = resolve(frames, `frame_${String(frame).padStart(4, "0")}.png`);
  const info = await stat(file);
  if (!info.isFile() || info.size < 1000)
    throw new Error(`Incomplete frame: ${file}`);
}
await mkdir(assets, { recursive: true });

function run(args) {
  return new Promise((done, reject) => {
    const child = spawn(ffmpeg, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let diagnostics = "";
    let progress = "";
    child.stdout.on("data", (chunk) => {
      progress = (progress + chunk).slice(-8000);
    });
    child.stderr.on("data", (chunk) => {
      diagnostics = (diagnostics + chunk).slice(-8000);
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? done({ progress, diagnostics })
        : reject(new Error(`FFmpeg ${code}: ${diagnostics}`)),
    );
  });
}

function parseDecodedVideoMetadata(diagnostics, expected) {
  const lines = diagnostics.split(/\r?\n/);
  const showinfo = (line) => /\[(?:Parsed_)?showinfo(?:_\d+)? @/.test(line);
  const first = lines.findIndex(
    (line) => showinfo(line) && /\bn:\s*0\s/.test(line),
  );
  const next = lines.findIndex(
    (line, index) =>
      index > first && showinfo(line) && /\bn:\s*\d+\s/.test(line),
  );
  const frameLine = first < 0 ? "" : lines[first];
  const colorLine =
    first < 0
      ? ""
      : lines
          .slice(first + 1, next < 0 ? undefined : next)
          .find((line) => showinfo(line) && line.includes("color_range:")) ||
        "";
  const field = (line, name) =>
    line.match(new RegExp(`(?:^|\\s)${name}:([^\\s]+)`))?.[1];
  const dimensions = field(frameLine, "s")?.match(/^(\d+)x(\d+)$/);
  const metadata = {
    width: Number(dimensions?.[1]),
    height: Number(dimensions?.[2]),
    pixelFormat: field(frameLine, "fmt"),
    sampleAspectRatio: field(frameLine, "sar")?.replace("/", ":"),
    colorRange: field(colorLine, "color_range"),
    colorSpace: field(colorLine, "color_space"),
    colorPrimaries: field(colorLine, "color_primaries"),
    colorTransfer: field(colorLine, "color_trc"),
  };
  if (
    metadata.width !== expected.width ||
    metadata.height !== expected.height ||
    metadata.pixelFormat !== "yuv420p" ||
    metadata.sampleAspectRatio !== "1:1" ||
    metadata.colorRange !== "tv" ||
    metadata.colorSpace !== "bt709" ||
    metadata.colorPrimaries !== "bt709" ||
    metadata.colorTransfer !== "bt709"
  ) {
    throw new Error(
      `${expected.name} decoded metadata must match delivery dimensions, YUV420p, SAR 1:1 and BT.709 limited range: ${JSON.stringify(metadata)}`,
    );
  }
  return {
    ...metadata,
    evidence: {
      method: "FFmpeg showinfo on decoded frame 0",
      frameLine: frameLine.trim(),
      colorLine: colorLine.trim(),
    },
  };
}

const common = ["-hide_banner", "-loglevel", "error", "-y"];
const outputs = [];
const warnings = [];
// Set AVFrame properties too: CLI codec flags alone left primaries/TRC
// unspecified in the SPS with this FFmpeg/libx264 build. This only tags pixels.
const colorProperties =
  "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709";
for (const variant of [
  {
    name: "login-motion.mp4",
    width: desktopSize,
    height: desktopSize,
    filter: `scale=${desktopSize}:${desktopSize}:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,${colorProperties}`,
    // Uniform I/P/B quantization avoids a texture reset at the loop boundary.
    // These values were compared with the complete 60fps kitchen render.
    qp: highFrameRate ? 6 : undefined,
    crf: highFrameRate ? undefined : 20,
    level: highFrameRate ? "4.2" : "4.0",
    // At 1440 squared, level 4.2's DPB holds four reference frames, not five.
    references: highFrameRate ? 4 : undefined,
    maxBytes: highFrameRate ? 9_000_000 : 2_000_000,
  },
  // Keep the central subject in a compact mobile header; crop is reviewable.
  {
    name: "login-motion-mobile.mp4",
    width: 720,
    height: 480,
    // An even 1366px crop of the 2048px source is not an exact 3:2 ratio.
    // Keep square delivery pixels so the video and WebP poster display alike.
    filter: `${mobileFilter}:out_color_matrix=bt709:out_range=tv,setsar=1,${colorProperties}`,
    qp: highFrameRate ? 4 : undefined,
    crf: highFrameRate ? undefined : 22,
    level: "3.1",
    maxBytes: highFrameRate ? 3_000_000 : 700_000,
  },
]) {
  const file = resolve(assets, variant.name);
  await run([
    ...common,
    // Keep the approved codec decisions reproducible and CPU usage bounded.
    ...(highFrameRate ? ["-threads", "2", "-filter_threads", "2"] : []),
    "-framerate",
    String(fps),
    "-start_number",
    "1",
    "-i",
    resolve(frames, "frame_%04d.png"),
    "-frames:v",
    String(count),
    "-vf",
    variant.filter,
    "-c:v",
    "libx264",
    ...(highFrameRate ? ["-threads", "2"] : []),
    "-preset",
    "slow",
    ...(variant.qp !== undefined
      ? ["-qp", String(variant.qp), "-x264-params", "ipratio=1:pbratio=1"]
      : ["-crf", String(variant.crf)]),
    "-profile:v",
    "main",
    "-level:v",
    variant.level,
    ...(variant.references ? ["-refs", String(variant.references)] : []),
    "-pix_fmt",
    "yuv420p",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-color_range",
    "tv",
    "-g",
    String(fps * 2),
    "-keyint_min",
    String(fps),
    "-movflags",
    "+faststart",
    "-an",
    file,
  ]);
  const info = await stat(file);
  // Decode the entire output; duration/first-frame checks alone miss corrupt GOPs.
  const decoded = await run([
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    file,
    "-progress",
    "pipe:1",
    "-f",
    "null",
    "-",
  ]);
  const decodedFrameCount = Number(
    [...decoded.progress.matchAll(/^frame=(\d+)\r?$/gm)].at(-1)?.[1],
  );
  if (!decoded.progress.includes("progress=end") || decodedFrameCount !== count)
    throw new Error(`${variant.name} did not fully decode all ${count} frames`);
  // Inspect actual decoded frame properties, not just requested codec flags.
  const metadataProbe = await run([
    "-hide_banner",
    "-loglevel",
    "info",
    "-i",
    file,
    "-vf",
    "showinfo",
    "-frames:v",
    "1",
    "-an",
    "-f",
    "null",
    "-",
  ]);
  const decodedMetadata = parseDecodedVideoMetadata(
    metadataProbe.diagnostics,
    variant,
  );
  if (info.size > variant.maxBytes)
    throw new Error(
      `${variant.name} exceeds its download budget: ${info.size} > ${variant.maxBytes} bytes; review the budget or encoder settings without lowering SSIM below 0.97`,
    );
  if (highFrameRate && info.size > variant.maxBytes * 0.9) {
    const warning = `${variant.name} uses more than 90% of its ${variant.maxBytes}-byte download budget`;
    warnings.push(warning);
    console.warn(warning);
  }
  const bytes = await readFile(file);
  const moov = bytes.indexOf(Buffer.from("moov"));
  const mdat = bytes.indexOf(Buffer.from("mdat"));
  if (moov < 0 || mdat < 0 || moov > mdat)
    throw new Error(`${variant.name} is missing faststart`);
  // Compare every rendered frame with the final decoded video at delivery size.
  const fidelity = await run([
    "-hide_banner",
    "-loglevel",
    "info",
    "-framerate",
    String(fps),
    "-i",
    resolve(frames, "frame_%04d.png"),
    "-i",
    file,
    "-filter_complex",
    `[0:v]${variant.filter},format=yuv420p[reference];[reference][1:v]ssim=shortest=1`,
    "-frames:v",
    String(count),
    "-an",
    "-f",
    "null",
    "-",
  ]);
  const ssim = Number(fidelity.diagnostics.match(/All:([\d.]+)/)?.[1]);
  if (!Number.isFinite(ssim) || ssim < 0.97)
    throw new Error(
      `${variant.name} loses too much render detail: SSIM ${ssim}`,
    );
  outputs.push({
    name: variant.name,
    bytes: info.size,
    width: variant.width,
    height: variant.height,
    fps,
    frames: count,
    durationSeconds,
    codec: "H.264 Main / YUV420p",
    colorSpace: "BT.709 / limited range",
    sampleAspectRatio: decodedMetadata.sampleAspectRatio,
    decodedMetadata,
    level: variant.level,
    ...(variant.qp !== undefined
      ? {
          qp: variant.qp,
          rateControl: "CQP",
          ipRatio: 1,
          pbRatio: 1,
          encodingThreads: 2,
        }
      : { crf: variant.crf, rateControl: "CRF" }),
    ...(variant.references ? { references: variant.references } : {}),
    downloadBudgetBytes: variant.maxBytes,
    audio: false,
    faststart: true,
    fullDecodePassed: true,
    decodedFrames: decodedFrameCount,
    ssim,
  });
  console.log(`${variant.name}: ${(info.size / 1024).toFixed(1)} KiB`);
}
for (const variant of [
  {
    name: "login-motion-poster.webp",
    width: desktopSize,
    height: desktopSize,
    video: "login-motion.mp4",
  },
  {
    name: "login-motion-poster-720w.webp",
    width: 720,
    height: 480,
    video: "login-motion-mobile.mp4",
  },
]) {
  const file = resolve(assets, variant.name);
  await run([
    ...common,
    "-i",
    resolve(assets, variant.video),
    "-frames:v",
    "1",
    "-vf",
    // Decode the delivered first frame to RGB before WebP's own color conversion.
    // Passing BT.709 YUV directly to WebP would reinterpret its color matrix.
    "format=bgra",
    "-pix_fmt",
    "bgra",
    "-c:v",
    "libwebp",
    "-quality",
    "88",
    "-compression_level",
    "6",
    file,
  ]);
  const info = await stat(file);
  outputs.push({
    name: variant.name,
    width: variant.width,
    height: variant.height,
    bytes: info.size,
    sourceVideo: variant.video,
    sourceFrame: 0,
  });
  console.log(`${variant.name}: ${(info.size / 1024).toFixed(1)} KiB`);
}
const frontend = await writeLoginMotionAssetModule(assets, outputs);
const encodingReport = {
  fps,
  frames: count,
  durationSeconds,
  renderTimeline: {
    frameStart: render.frameStart,
    frameEnd: render.frameEnd,
    frames: render.frames.length,
    fps: render.fps,
    durationSeconds: renderDurationSeconds,
    savedRangeVerified: savedRenderRangeVerified,
    requestedSequenceVerified: requestedRenderSequenceVerified,
  },
  sourceResolution: manifest.resolution,
  sourceSHA256: projectHash,
  validation: {
    report: validationPath,
    sourceSHA256: validation.blend_sha256,
    sourceStableDuringAudit: validation.source_file_stable_during_audit,
    status: validation.status,
    sampling: validation.sampling,
  },
  renderEngine: render.renderEngine,
  samples: render.samples,
  device: render.device,
  mobileCrop: { y: cropY, height: cropHeight },
  motionRois: manifest.motion_rois,
  compositionRois: manifest.composition_rois,
  stagedDirectory: assets,
  frontend,
  warnings,
  outputs,
};
await writeFile(
  resolve(work, "encoding-report.json"),
  `${JSON.stringify(encodingReport, null, 2)}\n`,
);
