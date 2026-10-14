// The still image the app shows before (and instead of) the Rive file: the artboard at rest, transparent,
// 512 x 512. Writes preview/sinapse-mascot-still.webp and the copy the app ships.
import { copyFileSync, readFileSync } from 'node:fs';
import { capture } from './rive-client.mjs';
import { sharp } from './lib.mjs';
const png = 'qa/still-capture.png';
await capture(png, { longEdge: 1024 });
const meta = await sharp(readFileSync(png)).metadata();
const out = 'preview/sinapse-mascot-still.webp';
await sharp(readFileSync(png)).resize(512, 512, { fit: 'fill', kernel: 'lanczos3' }).webp({ quality: 90, alphaQuality: 100, effort: 6 }).toFile(out);
copyFileSync(out, '../../restaurant-os/apps/web/public/assets/sinapse/sinapse-mascot-still.webp');
const st = await sharp(out).stats(); const m2 = await sharp(out).metadata();
console.log('capture', meta.width, 'x', meta.height, 'alpha', meta.hasAlpha, '-> still', m2.width, 'x', m2.height, 'alpha min', st.channels[3]?.min, 'max', st.channels[3]?.max);
