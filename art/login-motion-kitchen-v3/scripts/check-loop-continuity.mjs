/**
 * Diagnóstico de continuidade do MP4 final; não renderiza nem altera a mídia.
 *
 * node art/login-motion-kitchen/scripts/check-loop-continuity.mjs \
 *   --video PATH/login-motion.mp4 --manifest PATH/scene-manifest.json \
 *   --ffmpeg PATH/ffmpeg.exe --out PATH/loop-continuity-desktop.json
 *
 * Para o mobile, acrescente --variant mobile --encoding-report PATH/encoding-report.json.
 * Como alternativa, --crop x,y,width,height descreve a janela do vídeo em coordenadas
 * normalizadas do master, por exemplo 0,0.1666666667,1,0.6666666667.
 * --size 192 é a largura de análise; a proporção do crop é preservada.
 *
 * Mede deltas RGB em escala reduzida, sem IA, optical flow, SSIM ou comparação com
 * os PNGs. A emenda N→1 é comparada aos pares interiores; os trios N-1/N/1 e N/1/2
 * são comparados aos trios interiores para diagnosticar mudanças abruptas de ritmo.
 * ROIs do manifesto são intersectadas com o crop antes de amostrar seus pixels.
 *
 * Um aviso exige valor >1,5×p99 E >p99+0,15 (pares) ou +0,30 (trios), em unidades
 * RGB de 8 bits. Os pisos evitam razões enormes sobre ruído quase zero. São heurísticas
 * transparentes para revisão, não certificação: quantização, denoise, compressão,
 * redução e área dos envelopes podem esconder ou exagerar uma diferença. Ausência
 * de aviso não garante invisibilidade perceptual, nem substitui a auditoria das
 * curvas, a conferência do encoder ou a revisão do loop em tamanho real.
 *
 * Só lê vídeo/manifesto/recibo; escreve exclusivamente o JSON solicitado em --out.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";

const HELP =
  "Required: --video PATH --manifest PATH --out PATH [--ffmpeg PATH] [--size 192] [--variant desktop|mobile --encoding-report PATH] [--crop x,y,width,height]";

function argumentsMap() {
  const values = {};
  const known = new Set([
    "video",
    "manifest",
    "out",
    "ffmpeg",
    "size",
    "variant",
    "encoding-report",
    "crop",
  ]);
  for (let index = 2; index < process.argv.length; index++) {
    const name = process.argv[index].replace(/^--/, "");
    if (name === "help") {
      console.log(HELP);
      return null;
    }
    if (!process.argv[index].startsWith("--") || !known.has(name))
      throw new Error(`Unknown argument: ${process.argv[index]}`);
    const value = process.argv[++index];
    if (!value || value.startsWith("--"))
      throw new Error(`Missing value for --${name}`);
    if (name in values) throw new Error(`Duplicate --${name}`);
    values[name] = value;
  }
  for (const key of ["video", "manifest", "out"])
    if (!values[key]) throw new Error(HELP);
  return values;
}

function quantile(sorted, fraction) {
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  return (
    sorted[lower] +
    (sorted[Math.ceil(position)] - sorted[lower]) * (position - lower)
  );
}

function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: sorted[0],
    p50: quantile(sorted, 0.5),
    p90: quantile(sorted, 0.9),
    p95: quantile(sorted, 0.95),
    p99: quantile(sorted, 0.99),
    max: sorted.at(-1),
    mean: values.reduce((a, b) => a + b, 0) / values.length,
  };
}

function comparison(observed, values, floor) {
  const reference = distribution(values);
  const threshold = Math.max(reference.p99 * 1.5, reference.p99 + floor);
  return {
    observed,
    reference,
    ratioToP95: reference.p95 > 0 ? observed / reference.p95 : null,
    ratioToP99: reference.p99 > 0 ? observed / reference.p99 : null,
    percentileRank:
      (values.filter((value) => value <= observed).length / values.length) *
      100,
    reviewThreshold: threshold,
    outlier: observed > threshold,
  };
}

function regionPixels(roi, crop, width, height) {
  if (
    !Array.isArray(roi) ||
    roi.length !== 4 ||
    roi.some((value) => !Number.isFinite(value))
  )
    throw new Error("Invalid normalized ROI in manifest");
  const [x, y, w, h] = crop;
  const left = Math.max(roi[0], x),
    top = Math.max(roi[1], y);
  const right = Math.min(roi[2], x + w),
    bottom = Math.min(roi[3], y + h);
  if (right <= left || bottom <= top)
    return { status: "OUTSIDE_CROP", masterBounds: roi };
  const bounds = [
    Math.floor(((left - x) / w) * width),
    Math.floor(((top - y) / h) * height),
    Math.ceil(((right - x) / w) * width),
    Math.ceil(((bottom - y) / h) * height),
  ];
  bounds[0] = Math.max(0, bounds[0]);
  bounds[1] = Math.max(0, bounds[1]);
  bounds[2] = Math.min(width, bounds[2]);
  bounds[3] = Math.min(height, bounds[3]);
  return {
    status: "SAMPLED",
    masterBounds: roi,
    croppedMasterBounds: [left, top, right, bottom],
    pixelBounds: bounds,
    pixels: (bounds[2] - bounds[0]) * (bounds[3] - bounds[1]),
    retainedEnvelopeFraction:
      ((right - left) * (bottom - top)) /
      ((roi[2] - roi[0]) * (roi[3] - roi[1])),
  };
}

function measure(a, b, c, region, width) {
  const [left, top, right, bottom] = region.pixelBounds;
  let absolute = 0,
    squared = 0,
    signedLuma = 0,
    absoluteLuma = 0,
    changed = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const offset = (y * width + x) * 3;
      const r = c
        ? c[offset] - 2 * b[offset] + a[offset]
        : b[offset] - a[offset];
      const g = c
        ? c[offset + 1] - 2 * b[offset + 1] + a[offset + 1]
        : b[offset + 1] - a[offset + 1];
      const blue = c
        ? c[offset + 2] - 2 * b[offset + 2] + a[offset + 2]
        : b[offset + 2] - a[offset + 2];
      absolute += Math.abs(r) + Math.abs(g) + Math.abs(blue);
      squared += r * r + g * g + blue * blue;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * blue;
      signedLuma += luma;
      absoluteLuma += Math.abs(luma);
      if (Math.max(Math.abs(r), Math.abs(g), Math.abs(blue)) > 3) changed++;
    }
  }
  return {
    rgbMAE: absolute / (region.pixels * 3),
    rgbRMSE: Math.sqrt(squared / (region.pixels * 3)),
    absoluteLumaDelta: absoluteLuma / region.pixels,
    signedLumaDelta: signedLuma / region.pixels,
    changedPixelFractionOver3: changed / region.pixels,
  };
}

async function decode(ffmpeg, video, width, height, regions) {
  const frameBytes = width * height * 3;
  const args = [
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-threads",
    "1",
    "-i",
    video,
    "-map",
    "0:v:0",
    "-an",
    "-sn",
    "-dn",
    "-vf",
    `scale=${width}:${height}:flags=area`,
    "-fps_mode",
    "passthrough",
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
    "pipe:1",
  ];
  const first = [],
    pairs = [],
    triples = [];
  let count = 0,
    previous = null,
    beforePrevious = null,
    pending = Buffer.alloc(0),
    diagnostics = "";
  const child = spawn(ffmpeg, args, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((done, reject) => {
    child.on("error", reject);
    child.stderr.on("data", (chunk) => {
      diagnostics = (diagnostics + chunk).slice(-8000);
    });
    child.stdout.on("data", (chunk) => {
      try {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= frameBytes) {
          const frame = pending.subarray(0, frameBytes);
          pending = pending.subarray(frameBytes);
          count++;
          if (count > 3000)
            throw new Error("Diagnostic is limited to 3000 frames");
          if (first.length < 2) first.push(Buffer.from(frame));
          if (previous) {
            const metrics = Object.fromEntries(
              Object.entries(regions).map(([name, region]) => [
                name,
                measure(previous, frame, null, region, width),
              ]),
            );
            pairs.push({ from: count - 1, to: count, metrics });
          }
          if (beforePrevious) {
            const metrics = Object.fromEntries(
              Object.entries(regions).map(([name, region]) => [
                name,
                measure(beforePrevious, previous, frame, region, width),
              ]),
            );
            triples.push({ centeredAt: count - 1, metrics });
          }
          beforePrevious = previous;
          previous = frame;
        }
      } catch (error) {
        child.kill();
        reject(error);
      }
    });
    child.on("close", (code) =>
      code === 0 ? done() : reject(new Error(`FFmpeg ${code}: ${diagnostics}`)),
    );
  });
  if (pending.length || count < 3)
    throw new Error("Incomplete RGB stream or fewer than three frames");
  return { count, first, previous, beforePrevious, pairs, triples, args };
}

async function main() {
  const args = argumentsMap();
  if (!args) return;
  const video = resolve(args.video),
    manifestPath = resolve(args.manifest),
    output = resolve(args.out);
  if (
    [
      video,
      manifestPath,
      args["encoding-report"] && resolve(args["encoding-report"]),
    ].includes(output)
  )
    throw new Error("--out must not overwrite an input file");
  const manifestBytes = await readFile(manifestPath);
  const manifest = JSON.parse(manifestBytes);
  const source = manifest.resolution;
  if (
    !Array.isArray(source) ||
    source.length !== 2 ||
    source.some((value) => !Number.isFinite(value) || value <= 0)
  )
    throw new Error("Invalid source resolution in manifest");
  if (!manifest.motion_rois)
    throw new Error("The manifest must declare motion_rois");
  const variant = args.variant || "desktop";
  if (!["desktop", "mobile"].includes(variant))
    throw new Error("--variant must be desktop or mobile");
  let crop = [0, 0, 1, 1],
    cropEvidence = "Full master frame, explicitly assumed for desktop";
  if (args.crop) {
    crop = args.crop.split(",").map(Number);
    cropEvidence = "Explicit --crop normalized to the master";
  } else if (variant === "mobile") {
    if (!args["encoding-report"])
      throw new Error(
        "Mobile needs --encoding-report or --crop to map master ROIs honestly",
      );
    const encoding = JSON.parse(
      await readFile(resolve(args["encoding-report"]), "utf8"),
    );
    if (
      !encoding.sourceResolution ||
      encoding.sourceResolution.some(
        (value, index) => value !== source[index],
      ) ||
      !encoding.mobileCrop
    )
      throw new Error(
        "Encoding report crop does not match manifest dimensions",
      );
    crop = [
      0,
      encoding.mobileCrop.y / source[1],
      1,
      encoding.mobileCrop.height / source[1],
    ];
    cropEvidence = resolve(args["encoding-report"]);
  }
  if (
    crop.length !== 4 ||
    crop.some((value) => !Number.isFinite(value)) ||
    crop[0] < 0 ||
    crop[1] < 0 ||
    crop[2] <= 0 ||
    crop[3] <= 0 ||
    crop[0] + crop[2] > 1 + 1e-8 ||
    crop[1] + crop[3] > 1 + 1e-8
  )
    throw new Error("Crop must stay within normalized master [0,1]");
  const width = Number(args.size || 192);
  if (!Number.isInteger(width) || width < 96 || width > 384)
    throw new Error("--size must be an integer from 96 to 384");
  const height = Math.max(
    1,
    Math.round((width * source[1] * crop[3]) / (source[0] * crop[2])),
  );
  if (height > 768)
    throw new Error("Crop aspect would exceed the lightweight analysis budget");
  const regionDescriptions = {
    fullFrame: {
      status: "SAMPLED",
      pixelBounds: [0, 0, width, height],
      pixels: width * height,
      retainedEnvelopeFraction: 1,
    },
  };
  for (const [name, bounds] of Object.entries(manifest.motion_rois)) {
    if (["fullFrame", "__proto__", "constructor", "prototype"].includes(name))
      throw new Error(`Reserved ROI name ${name}`);
    regionDescriptions[name] = regionPixels(bounds, crop, width, height);
  }
  const sampled = Object.fromEntries(
    Object.entries(regionDescriptions).filter(
      ([, value]) => value.status === "SAMPLED",
    ),
  );
  const decoded = await decode(
    args.ffmpeg || process.env.FFMPEG_BIN || "ffmpeg",
    video,
    width,
    height,
    sampled,
  );
  const results = {};
  for (const [name, region] of Object.entries(sampled)) {
    const seam = measure(
      decoded.previous,
      decoded.first[0],
      null,
      region,
      width,
    );
    const lastAcceleration = measure(
      decoded.beforePrevious,
      decoded.previous,
      decoded.first[0],
      region,
      width,
    );
    const firstAcceleration = measure(
      decoded.previous,
      decoded.first[0],
      decoded.first[1],
      region,
      width,
    );
    const adjacentValues = decoded.pairs.map(
      (pair) => pair.metrics[name].rgbMAE,
    );
    const accelerationValues = decoded.triples.map(
      (triple) => triple.metrics[name].rgbMAE,
    );
    const seamComparison = comparison(seam.rgbMAE, adjacentValues, 0.15);
    const lastComparison = comparison(
      lastAcceleration.rgbMAE,
      accelerationValues,
      0.3,
    );
    const firstComparison = comparison(
      firstAcceleration.rgbMAE,
      accelerationValues,
      0.3,
    );
    results[name] = {
      region,
      seam,
      seamComparison,
      seamAcceleration: {
        centeredAtLast: lastAcceleration,
        centeredAtFirst: firstAcceleration,
        lastComparison,
        firstComparison,
      },
      localCadence: {
        beforeSeam: decoded.pairs.at(-1).metrics[name],
        afterSeam: decoded.pairs[0].metrics[name],
      },
      adjacentRGBRMSE: distribution(
        decoded.pairs.map((pair) => pair.metrics[name].rgbRMSE),
      ),
      worstInteriorTransitions: [...decoded.pairs]
        .sort((a, b) => b.metrics[name].rgbMAE - a.metrics[name].rgbMAE)
        .slice(0, 5)
        .map((pair) => ({
          from: pair.from,
          to: pair.to,
          ...pair.metrics[name],
        })),
      reviewRecommended:
        seamComparison.outlier ||
        lastComparison.outlier ||
        firstComparison.outlier,
    };
  }
  const warnings = [];
  if (decoded.count !== manifest.frames)
    warnings.push(
      `Decoded ${decoded.count} frames; manifest says ${manifest.frames}. Actual last→first was measured, not assumed240→1.`,
    );
  for (const [name, region] of Object.entries(regionDescriptions))
    if (region.status !== "SAMPLED")
      warnings.push(
        `${name} lies outside the supplied crop and was not measured.`,
      );
  const report = {
    diagnostic: "visual-loop-continuity",
    status:
      decoded.count !== manifest.frames
        ? "INPUT_MISMATCH"
        : Object.values(results).some((result) => result.reviewRecommended)
          ? "REVIEW_RECOMMENDED"
          : "NO_OUTLIER_FLAGGED",
    absoluteCertification: false,
    generatedAt: new Date().toISOString(),
    video,
    manifest: manifestPath,
    videoSHA256: createHash("sha256")
      .update(await readFile(video))
      .digest("hex"),
    manifestSHA256: createHash("sha256").update(manifestBytes).digest("hex"),
    fpsFromManifest: manifest.fps,
    decodedFrames: decoded.count,
    expectedFrames: manifest.frames,
    seamFrames: [decoded.count, 1],
    analysisResolution: [width, height],
    normalizedSourceCrop: crop,
    cropEvidence,
    reduction:
      "FFmpeg area scale →RGB24; encoded-value metrics, no linear-light transform",
    method: {
      pair: "Mean/RMS absolute RGB difference plus approximate luminance difference",
      acceleration: "Absolute RGB second difference over three decoded frames",
      thresholds:
        "Observed >1.5*p99 AND >p99+0.15 for pairs; +0.30 for acceleration, in 8-bit RGB units",
      limits:
        "Diagnostic only. Codec I-frame/GOP changes, quantization, denoise, resize and ROI envelopes can affect results. Tiny or cropped motion can disappear at 192 px. Review real-size looping video and curve audit separately.",
    },
    warnings,
    regions: regionDescriptions,
    results,
    interiorTransitions: decoded.pairs,
    interiorAcceleration: decoded.triples,
    ffmpegArguments: decoded.args,
  };
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  console.log(
    JSON.stringify(
      {
        report: output,
        status: report.status,
        frames: decoded.count,
        regions: Object.fromEntries(
          Object.entries(results).map(([name, result]) => [
            name,
            {
              seamRGBMAE: result.seam.rgbMAE,
              adjacentP99: result.seamComparison.reference.p99,
              seamPercentile: result.seamComparison.percentileRank,
              reviewRecommended: result.reviewRecommended,
            },
          ]),
        ),
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
