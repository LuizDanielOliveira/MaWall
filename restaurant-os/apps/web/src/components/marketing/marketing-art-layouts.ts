import type { MarketingStyle } from "./marketing-art-catalog";
import { drawExpandedMarketingLayout } from "./marketing-art-layouts-expanded";

export type ArtRect = { x: number; y: number; width: number; height: number };
export type PhotoShape = "rect" | "arch" | "circle" | "slant" | "diamond" | "wave";
type TextOptions = { color?: string; align?: "left" | "center" | "right"; emphasis?: number };
export type MarketingLayoutPainter = {
  context: CanvasRenderingContext2D; area: ArtRect; width: number;
  horizontal: boolean; hasPhoto: boolean;
  colors: { background: string; ink: string; accent: string };
  photo: (rect: ArtRect, shape?: PhotoShape) => void;
  title: (rect: ArtRect, options?: TextOptions) => void;
  price: (rect: ArtRect, options?: TextOptions) => void;
  brand: (rect: ArtRect, options?: TextOptions) => void;
};

/** Each composition owns its geometry. The reserved commercial footer is outside this area. */
export function drawMarketingLayout(style: MarketingStyle, p: MarketingLayoutPainter) {
  const { context: c, area: a, colors: k, horizontal: wide, hasPhoto } = p;
  const r = (x: number, y: number, w: number, h: number): ArtRect => ({
    x: a.x + x * a.width, y: a.y + y * a.height, width: w * a.width, height: h * a.height,
  });
  const box = (rect: ArtRect, color = k.accent) => { c.fillStyle = color; c.fillRect(rect.x, rect.y, rect.width, rect.height); };
  const line = (x: number, y: number, w: number, h = 2, color = k.ink) => {
    const q = r(x, y, w, 0); c.fillStyle = color; c.fillRect(q.x, q.y, q.width, h);
  };
  const outline = (q: ArtRect, color = k.ink, thickness = 2) => {
    c.strokeStyle = color; c.lineWidth = thickness; c.strokeRect(q.x, q.y, q.width, q.height);
  };
  const circle = (q: ArtRect, color = k.accent) => {
    c.fillStyle = color; c.beginPath(); c.ellipse(q.x + q.width / 2, q.y + q.height / 2, q.width / 2, q.height / 2, 0, 0, Math.PI * 2); c.fill();
  };
  const polygon = (points: [number, number][], color = k.accent) => {
    c.fillStyle = color; c.beginPath(); points.forEach(([x, y], i) => { const q = r(x, y, 0, 0); if (i) c.lineTo(q.x, q.y); else c.moveTo(q.x, q.y); }); c.closePath(); c.fill();
  };
  const inverse = { color: k.background };

  switch (style) {
    case "gazette": {
      p.brand(r(0, 0, 1, .09), { align: "center" }); line(0, .105, 1, 4); line(0, .12, 1);
      if (hasPhoto) {
        p.title(r(0, .16, 1, .23), { emphasis: 1.08 });
        p.photo(r(0, .43, .61, .57));
        const rule = r(.65, .43, 0, .57); box({ ...rule, width: 2 }, k.ink);
        p.price(r(.70, .47, .30, .34));
        line(.70, .87, .30); line(.70, .91, .30); line(.70, .95, .19);
      } else {
        p.title(r(0, .18, .64, .76), { emphasis: 1.35 });
        const rule = r(.68, .18, 0, .82); box({ ...rule, width: 2 }, k.ink);
        p.price(r(.73, .35, .27, .42)); line(.73, .84, .27); line(.73, .91, .27);
      }
      break;
    }
    case "postcard": {
      outline(r(0, 0, 1, 1), k.accent, 4); outline(r(.018, .025, .964, .95), k.accent);
      if (wide && hasPhoto) {
        p.photo(r(.04, .07, .48, .86));
        p.brand(r(.57, .08, .37, .14)); p.title(r(.57, .28, .37, .42)); p.price(r(.57, .75, .37, .18));
      } else if (hasPhoto) {
        p.brand(r(.05, .045, .90, .07)); p.photo(r(.05, .15, .90, .48));
        p.title(r(.05, .68, .59, .27)); p.price(r(.69, .70, .26, .22));
      } else {
        p.brand(r(.07, .07, .86, .12));
        p.title(r(.08, .25, .84, .45), { align: "center", emphasis: 1.2 });
        p.price(r(.25, .76, .50, .17), { align: "center" });
      }
      break;
    }
    case "arch": {
      p.brand(r(0, 0, 1, .085), { align: "center" });
      if (hasPhoto && wide) {
        p.photo(r(0, .13, .45, .87), "arch");
        p.title(r(.52, .20, .48, .48)); p.price(r(.52, .78, .48, .20));
      } else if (hasPhoto) {
        p.photo(r(.11, .13, .78, .57), "arch");
        p.title(r(0, .75, .62, .25)); p.price(r(.68, .77, .32, .22));
      } else {
        const arch = r(.09, .13, .82, .87);
        c.fillStyle = k.accent; c.beginPath(); const radius = Math.min(arch.width / 2, arch.height * .35);
        c.moveTo(arch.x, arch.y + arch.height); c.lineTo(arch.x, arch.y + radius);
        c.quadraticCurveTo(arch.x, arch.y, arch.x + radius, arch.y);
        c.lineTo(arch.x + arch.width - radius, arch.y); c.quadraticCurveTo(arch.x + arch.width, arch.y, arch.x + arch.width, arch.y + radius);
        c.lineTo(arch.x + arch.width, arch.y + arch.height); c.closePath(); c.fill();
        p.title(r(.18, .29, .64, .43), { ...inverse, align: "center" });
        p.price(r(.18, .79, .64, .16), { ...inverse, align: "center" });
      }
      break;
    }
    case "diptych": {
      p.brand(r(0, 0, 1, .09));
      if (hasPhoto) {
        p.photo(r(0, .14, .47, .86));
        p.title(r(.54, .17, .46, .55)); p.price(r(.54, .79, .46, .21));
        const q = r(.505, .14, 0, .86); box({ ...q, width: 2 });
      } else {
        box(r(0, .14, .49, .86));
        p.title(r(.04, .22, .41, .65), inverse);
        p.price(r(.56, .30, .40, .50), { align: "center", emphasis: 1.25 });
      }
      break;
    }
    case "roundel": {
      p.brand(r(0, 0, 1, .09));
      if (wide) {
        const diameter = Math.min(a.width * .42, a.height * .85);
        const photo = { x: a.x + a.width * .03, y: a.y + a.height * .15, width: diameter, height: diameter };
        if (hasPhoto) p.photo(photo, "circle"); else circle(photo);
        p.title(r(.48, .19, .52, .47));
        if (hasPhoto) { box(r(.48, .74, .52, .26)); p.price(r(.51, .78, .46, .18), inverse); }
        else p.price({ x: photo.x + diameter * .12, y: photo.y + diameter * .30, width: diameter * .76, height: diameter * .40 }, { ...inverse, align: "center" });
      } else {
        p.title(r(0, .14, 1, .25), { align: "center" });
        const diameter = Math.min(a.width * .79, a.height * .56);
        const photo = { x: a.x + (a.width - diameter) / 2, y: a.y + a.height * .43, width: diameter, height: diameter };
        if (hasPhoto) p.photo(photo, "circle"); else circle(photo);
        if (hasPhoto) { box(r(.51, .79, .49, .21)); p.price(r(.55, .82, .41, .15), inverse); }
        else p.price({ x: photo.x + diameter * .12, y: photo.y + diameter * .30, width: diameter * .76, height: diameter * .40 }, { ...inverse, align: "center" });
      }
      break;
    }
    case "ticket": {
      box(r(0, .025, 1, .95));
      const notch = Math.min(a.width, a.height) * .045;
      for (const x of [a.x - notch, a.x + a.width - notch]) circle({ x, y: a.y + a.height * .51 - notch, width: 2 * notch, height: 2 * notch }, k.background);
      p.brand(r(.07, .08, .86, .12), inverse);
      c.save(); c.strokeStyle = k.background; c.lineWidth = 2; c.setLineDash([8, 8]); c.beginPath(); c.moveTo(a.x + a.width * .06, a.y + a.height * .72); c.lineTo(a.x + a.width * .94, a.y + a.height * .72); c.stroke(); c.restore();
      if (hasPhoto) { p.title(r(.07, .25, .46, .40), inverse); p.photo(r(.59, .25, .34, .40)); }
      else p.title(r(.07, .25, .86, .40), { ...inverse, emphasis: 1.15 });
      p.price(r(.07, .79, .86, .14), { ...inverse, align: "right" });
      break;
    }
    case "placard": {
      const full = { x: 0, y: 0, width: p.width, height: a.y + a.height };
      if (hasPhoto) p.photo(full); else { box(full); circle(r(.39, .12, .56, .76), k.background); }
      box(r(0, 0, .79, .14), k.background); p.brand(r(.025, .025, .74, .09));
      box(r(0, .50, .79, .50), k.background);
      p.title(r(.035, .54, .72, .27)); p.price(r(.035, .85, .72, .12));
      break;
    }
    case "magazine": {
      p.brand(r(0, 0, 1, .085)); line(0, .11, 1, 4);
      if (hasPhoto) p.photo(r(.34, .25, .66, .75));
      else { outline(r(.34, .25, .66, .75), k.accent, 14); line(.42, .83, .50, 7, k.accent); }
      box(r(0, .16, .68, .47), k.background);
      p.title(r(0, .18, .64, .42), { emphasis: 1.2 });
      box(r(0, .73, .31, .27), k.accent); p.price(r(.025, .77, .26, .19), inverse);
      break;
    }
    case "diagonal": {
      polygon([[.69, 0], [1, 0], [1, 1], [.37, 1]]);
      p.brand(r(0, 0, .62, .10));
      p.title(r(0, .18, .43, .50), { emphasis: 1.08 });
      if (hasPhoto) { p.photo(r(.46, .14, .54, .86), "slant"); p.price(r(0, .77, .42, .21)); }
      else { box(r(.48, .68, .49, .27), k.accent); p.price(r(.53, .73, .39, .17), inverse); }
      break;
    }
    case "checker": {
      const size = Math.min(a.width / 12, a.height * .065);
      for (let row = 0; row < 2; row++) for (let col = 0; col < Math.ceil(a.width / size); col++) if ((row + col) % 2 === 0)
        box({ x: a.x + col * size, y: a.y + row * size, width: Math.min(size, a.x + a.width - (a.x + col * size)), height: size });
      p.brand(r(0, .17, 1, .10));
      p.title(r(0, .33, .55, hasPhoto ? .31 : .59));
      box(r(.61, .33, .39, hasPhoto ? .31 : .67)); p.price(r(.65, .38, .31, hasPhoto ? .21 : .50), inverse);
      if (hasPhoto) p.photo(r(0, .70, 1, .30));
      break;
    }
    case "type-stack": {
      p.brand(r(0, 0, 1, .09)); line(0, .13, 1, 6, k.accent);
      p.title(r(0, .21, hasPhoto ? .60 : 1, .48), { emphasis: 1.4 });
      if (hasPhoto) p.photo(r(.67, .22, .33, .47));
      box(r(0, .77, 1, .23)); p.price(r(.035, .80, .93, .17), { ...inverse, align: "right", emphasis: 1.4 });
      break;
    }
    case "offset": {
      box(r(.09, .08, .91, .69));
      if (hasPhoto) p.photo(r(0, 0, .91, .69));
      else { box(r(0, 0, .91, .69), k.ink); outline(r(.035, .035, .84, .61), k.background, 3); }
      box(r(.03, .04, .67, .13), k.background); p.brand(r(.055, .065, .62, .08));
      box(r(.16, .57, .84, .43), k.background); outline(r(.16, .57, .84, .43), k.accent, 3);
      p.title(r(.20, .61, .76, .21)); p.price(r(.20, .85, .76, .12), { align: "right" });
      break;
    }
    case "window": {
      p.brand(r(0, 0, 1, .10), { align: "center" });
      if (hasPhoto) {
        p.photo(r(0, .17, 1, .46));
        box(r(.325, .17, .015, .46), k.background); box(r(.66, .17, .015, .46), k.background);
        p.title(r(0, .70, .65, .30)); p.price(r(.72, .73, .28, .24));
      } else {
        outline(r(0, .17, .66, .83), k.accent, 5); outline(r(.70, .17, .30, .83), k.accent, 5);
        p.title(r(.04, .26, .58, .65)); p.price(r(.74, .37, .22, .42));
      }
      break;
    }
    case "manifesto": {
      box(r(0, 0, .018, 1)); p.brand(r(.065, 0, .935, .09));
      p.title(r(.065, .18, .935, .49), { emphasis: 1.6 });
      if (hasPhoto) p.photo(r(.065, .74, .28, .26));
      else { line(.065, .77, .30, 5, k.accent); line(.065, .85, .22, 5, k.accent); line(.065, .93, .14, 5, k.accent); }
      p.price(r(.43, .77, .57, .23), { align: "right", emphasis: 1.25 });
      break;
    }
    case "menu-board": {
      outline(r(0, 0, 1, 1), k.ink, 5); outline(r(.018, .025, .964, .95), k.ink);
      p.brand(r(.06, .065, .88, .12), { align: "center" });
      if (hasPhoto && wide) {
        p.photo(r(.06, .27, .29, .62), "circle"); p.title(r(.42, .27, .50, .37), { align: "center" });
        p.price(r(.42, .74, .50, .17), { align: "center" });
      } else if (hasPhoto) {
        const diameter = Math.min(a.width * .46, a.height * .36);
        p.photo({ x: a.x + (a.width - diameter) / 2, y: a.y + a.height * .23, width: diameter, height: diameter }, "circle");
        p.title(r(.07, .64, .86, .18), { align: "center" }); p.price(r(.20, .86, .60, .10), { align: "center" });
      } else {
        line(.10, .23, .80, 3); p.title(r(.08, .31, .84, .39), { align: "center", emphasis: 1.2 });
        p.price(r(.16, .79, .68, .15), { align: "center" });
      }
      break;
    }
    default: drawExpandedMarketingLayout(style, p);
  }
}
