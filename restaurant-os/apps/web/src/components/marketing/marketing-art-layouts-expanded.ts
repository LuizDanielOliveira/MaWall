import type { MarketingStyle } from "./marketing-art-catalog";
import type { ArtRect, MarketingLayoutPainter } from "./marketing-art-layouts";

/** Curated geometries share only drawing primitives. All commercial copy lives outside decoration. */
export function drawExpandedMarketingLayout(style: MarketingStyle, p: MarketingLayoutPainter) {
  const { context: c, area: a, colors: k, horizontal: wide, hasPhoto } = p;
  const r = (x: number, y: number, width: number, height: number): ArtRect => ({
    x: a.x + x * a.width, y: a.y + y * a.height, width: width * a.width, height: height * a.height,
  });
  const box = (q: ArtRect, color = k.accent) => { c.fillStyle = color; c.fillRect(q.x, q.y, q.width, q.height); };
  const outline = (q: ArtRect, color = k.ink, thickness = 2) => {
    c.strokeStyle = color; c.lineWidth = thickness; c.strokeRect(q.x, q.y, q.width, q.height);
  };
  const circle = (q: ArtRect, color = k.accent, stroke = false) => {
    c.beginPath(); c.ellipse(q.x + q.width / 2, q.y + q.height / 2, q.width / 2, q.height / 2, 0, 0, Math.PI * 2);
    if (stroke) { c.strokeStyle = color; c.lineWidth = 3; c.stroke(); } else { c.fillStyle = color; c.fill(); }
  };
  const polygon = (points: [number, number][], color = k.accent) => {
    c.fillStyle = color; c.beginPath();
    points.forEach(([x, y], index) => { const q = r(x, y, 0, 0); if (index) c.lineTo(q.x, q.y); else c.moveTo(q.x, q.y); });
    c.closePath(); c.fill();
  };
  const rule = (y: number, thickness = 2, color = k.ink) => box({ ...r(0, y, 1, 0), height: thickness }, color);
  const inverse = { color: k.background };
  const wave = (q: ArtRect, color = k.accent) => {
    c.fillStyle = color; c.beginPath(); c.moveTo(q.x, q.y + q.height * .2);
    c.quadraticCurveTo(q.x + q.width * .25, q.y - q.height * .1, q.x + q.width * .5, q.y + q.height * .2);
    c.quadraticCurveTo(q.x + q.width * .75, q.y + q.height * .5, q.x + q.width, q.y + q.height * .2);
    c.lineTo(q.x + q.width, q.y + q.height); c.lineTo(q.x, q.y + q.height); c.closePath(); c.fill();
  };

  switch (style) {
    case "ribbons": {
      p.brand(r(0, 0, 1, .12));
      box(r(0, .18, .90, .38)); p.title(r(.035, .21, .83, .31), { ...inverse, emphasis: 1.2 });
      if (hasPhoto) p.photo(r(.42, .60, .58, .40));
      else for (let i = 0; i < 4; i++) box(r(.67 + i * .075, .63, .035, .37), i % 2 ? k.ink : k.accent);
      box(r(0, .70, .53, .26), k.ink); p.price(r(.035, .74, .46, .18), inverse);
      break;
    }
    case "mosaic": {
      p.brand(r(0, 0, 1, .12));
      if (wide) {
        if (hasPhoto) {
          p.photo(r(0, .18, .29, .82)); p.photo(r(.32, .18, .19, .38)); p.photo(r(.32, .62, .19, .38));
        } else { box(r(0, .18, .29, .82)); outline(r(.32, .18, .19, .38), k.accent, 4); box(r(.32, .62, .19, .38), k.ink); }
        p.title(r(.57, .18, .43, .49)); p.price(r(.57, .77, .43, .20));
      } else {
        if (hasPhoto) { p.photo(r(0, .18, .57, .49)); p.photo(r(.61, .18, .39, .225)); p.photo(r(.61, .445, .39, .225)); }
        else { box(r(0, .18, .57, .49)); outline(r(.61, .18, .39, .225), k.accent, 5); box(r(.61, .445, .39, .225), k.ink); }
        p.title(r(0, .74, .63, .26)); p.price(r(.70, .77, .30, .20));
      }
      break;
    }
    case "waves": {
      p.brand(r(0, 0, 1, .12));
      if (hasPhoto && wide) {
        wave(r(.48, .16, .52, .84)); p.photo(r(.50, .16, .50, .80), "wave");
        p.title(r(0, .22, .44, .46)); p.price(r(0, .77, .44, .20));
      } else if (hasPhoto) {
        wave(r(0, .18, 1, .49)); p.photo(r(.025, .16, .95, .50), "wave");
        p.title(r(0, .73, .62, .27)); p.price(r(.68, .77, .32, .20));
      } else {
        wave(r(0, .16, 1, .84));
        // Below the wave's deepest crest, every glyph has one opaque background.
        p.title(r(.07, .48, .86, .27), { ...inverse, align: "center", emphasis: 1.3 });
        p.price(r(.17, .81, .66, .16), { ...inverse, align: "center" });
      }
      break;
    }
    case "hero-poster": {
      p.brand(r(0, 0, 1, .12)); p.title(r(0, .17, 1, .30), { emphasis: 1.2 });
      const hero = { ...r(0, .53, 1, .47), x: 0, width: p.width };
      if (hasPhoto) p.photo(hero);
      else { box(hero, k.ink); for (let i = 0; i < 5; i++) outline(r(.03 + i * .025, .57 + i * .025, .48 - i * .05, .38 - i * .05), k.background, 2); }
      box(r(.53, .72, .47, .28)); p.price(r(.57, .77, .39, .18), inverse);
      break;
    }
    case "price-signal": {
      p.brand(r(0, 0, 1, .12));
      box(r(0, .18, hasPhoto ? .62 : 1, .40));
      p.price(r(.04, .23, hasPhoto ? .54 : .92, .30), { ...inverse, emphasis: 1.8 });
      if (hasPhoto) { p.photo(r(.68, .18, .32, .82)); p.title(r(0, .66, .62, .34)); }
      else { p.title(r(0, .66, .83, .34), { emphasis: 1.25 }); box(r(.90, .66, .10, .34), k.ink); }
      break;
    }
    case "seal": {
      p.brand(r(0, 0, 1, .12)); p.title(r(0, .18, 1, .30), { align: "center" });
      const diameter = Math.min(a.width * (hasPhoto ? .44 : .70), a.height * .47);
      const badge = wide ? r(hasPhoto ? .54 : .25, .54, hasPhoto ? .46 : .50, .46) : {
        x: a.x + a.width * (hasPhoto ? .76 : .50) - diameter / 2, y: a.y + a.height * .54, width: diameter, height: diameter,
      };
      if (hasPhoto) p.photo(r(0, .54, .48, .46), "arch");
      const cx = badge.x + badge.width / 2, cy = badge.y + badge.height / 2;
      c.beginPath(); c.fillStyle = k.accent;
      for (let i = 0; i < 48; i++) {
        const angle = i * Math.PI / 24 - Math.PI / 2, radius = i % 2 ? .45 : .50;
        const x = cx + Math.cos(angle) * badge.width * radius, y = cy + Math.sin(angle) * badge.height * radius;
        if (i) c.lineTo(x, y); else c.moveTo(x, y);
      }
      c.closePath(); c.fill();
      p.price({ x: badge.x + badge.width * .12, y: badge.y + badge.height * .29, width: badge.width * .76, height: badge.height * .42 }, { ...inverse, align: "center" });
      break;
    }
    case "cinema": {
      box(r(0, 0, 1, .33), k.ink); p.title(r(.035, .035, .93, .26), { ...inverse, align: "center", emphasis: 1.2 });
      if (hasPhoto) p.photo({ ...r(0, .37, 1, .36), x: 0, width: p.width });
      else {
        for (let i = 0; i < 9; i++) box(r(i / 9, .37, .07, .36), i % 2 ? k.ink : k.accent);
      }
      rule(.79, 4); p.brand(r(0, .85, .58, .15)); p.price(r(.64, .83, .36, .17), { align: "right" });
      break;
    }
    case "instant": {
      box(r(.025, .04, .95, .96), k.accent); box(r(0, 0, .95, .96), k.background); outline(r(0, 0, .95, .96), k.ink, 2);
      if (hasPhoto && wide) {
        p.photo(r(.035, .055, .43, .85)); p.brand(r(.52, .07, .39, .13));
        p.title(r(.52, .27, .39, .40)); p.price(r(.52, .75, .39, .17));
      } else if (hasPhoto) {
        p.photo(r(.04, .05, .87, .52)); p.brand(r(.06, .61, .83, .09));
        p.title(r(.06, .73, .53, .20)); p.price(r(.65, .76, .24, .17));
      } else {
        p.brand(r(.07, .10, .81, .12)); p.title(r(.08, .30, .79, .35), { align: "center", emphasis: 1.25 });
        p.price(r(.18, .76, .59, .17), { align: "center" });
      }
      box(r(.32, 0, .31, .035), k.ink);
      break;
    }
    case "swiss-grid": {
      p.brand(r(0, 0, .62, .12)); rule(.16, 5);
      p.price(r(.67, 0, .33, .13), { align: "right" });
      if (hasPhoto) { p.photo(r(0, .22, .55, .78)); p.title(r(.62, .27, .38, .61), { emphasis: 1.2 }); }
      else { p.title(r(0, .24, .72, .70), { emphasis: 1.5 }); box(r(.80, .24, .20, .22)); outline(r(.80, .54, .20, .46), k.ink, 5); }
      break;
    }
    case "layered-paper": {
      box(r(.08, .02, .92, .91), k.ink); box(r(0, .09, .94, .91));
      box(r(.055, .14, .83, .80), k.background);
      p.brand(r(.09, .19, .76, .12));
      if (hasPhoto) {
        p.photo(r(.49, .36, .36, .51)); p.title(r(.09, .37, .34, .33)); p.price(r(.09, .76, .34, .16));
      } else {
        p.title(r(.10, .39, .72, .31), { emphasis: 1.3 }); p.price(r(.10, .78, .72, .15), { align: "right" });
      }
      break;
    }
    case "contrast-duo": {
      p.brand(r(0, 0, 1, .12));
      if (hasPhoto && !wide) {
        p.photo(r(0, .19, .48, .54)); box(r(.52, .19, .48, .81));
        p.title(r(.56, .26, .40, .42), { ...inverse, emphasis: 1.1 }); p.price(r(.56, .78, .40, .18), inverse);
        box(r(0, .78, .48, .22), k.ink);
      } else {
        box(r(0, .19, .57, .81)); p.title(r(.04, .26, .49, .65), { ...inverse, emphasis: 1.3 });
        if (hasPhoto) p.photo(r(.62, .19, .38, .45)); else outline(r(.62, .19, .38, .45), k.ink, 6);
        p.price(r(.62, .73, .38, .22), { align: "center" });
      }
      break;
    }
    case "orbit": {
      p.brand(r(0, 0, 1, .12));
      if (wide) {
        const diameter = Math.min(a.width * .43, a.height * .77), q = { x: a.x + a.width * .03, y: a.y + a.height * .21, width: diameter, height: diameter };
        circle({ ...q, x: q.x - 8, y: q.y - 8, width: diameter + 16, height: diameter + 16 }, k.accent, true);
        circle({ ...q, x: q.x + 12 }, k.ink, true); if (hasPhoto) p.photo(q, "circle"); else circle(q);
        p.title(r(.48, .21, .52, .47)); p.price(r(.48, .78, .52, .20));
      } else {
        p.title(r(0, .18, 1, .24), { emphasis: 1.15 });
        const diameter = Math.min(a.width * .64, a.height * .52), q = { x: a.x + a.width * .03, y: a.y + a.height * .47, width: diameter, height: diameter };
        circle({ ...q, x: q.x - 12, y: q.y - 12, width: diameter + 24, height: diameter + 24 }, k.ink, true);
        circle({ ...q, x: q.x + 24, y: q.y - 4 }, k.accent, true); if (hasPhoto) p.photo(q, "circle"); else circle(q);
        box(r(.53, .78, .47, .22), k.background); p.price(r(.57, .81, .43, .16), { align: "right" });
      }
      break;
    }
    case "ledger": {
      p.brand(r(0, 0, 1, .12)); rule(.17, 3);
      p.title(r(0, .24, hasPhoto ? .63 : .76, .43), { emphasis: 1.15 });
      if (hasPhoto) p.photo(r(.70, .24, .30, .43)); else box(r(.83, .24, .17, .43));
      rule(.74, 3); p.price(r(.33, .80, .67, .18), { align: "right", emphasis: 1.25 });
      for (let i = 0; i < 5; i++) box(r(i * .046, .82, .02, .14), i % 2 ? k.ink : k.accent);
      break;
    }
    case "aperture": {
      p.brand(r(0, 0, 1, .12));
      if (wide) {
        polygon([[.22, .17], [.45, .57], [.22, .97], [0, .57]]);
        if (hasPhoto) { p.photo(r(.02, .20, .40, .74), "diamond"); p.price(r(.51, .78, .49, .20)); }
        else p.price(r(.09, .45, .26, .24), { ...inverse, align: "center" });
        p.title(r(.51, .22, .49, hasPhoto ? .45 : .65));
      } else {
        polygon([[.50, .16], [.94, .46], [.50, .76], [.06, .46]]);
        if (hasPhoto) { p.photo(r(.09, .18, .82, .55), "diamond"); p.price(r(.71, .79, .29, .20)); }
        else p.price(r(.26, .37, .48, .18), { ...inverse, align: "center" });
        p.title(r(0, .78, hasPhoto ? .64 : 1, .22));
      }
      break;
    }
    case "panorama": {
      p.brand(r(0, 0, 1, .12));
      const strip = { ...r(0, .19, 1, .36), x: 0, width: p.width };
      if (hasPhoto) p.photo(strip);
      else { box(strip); for (let i = 0; i < 6; i++) circle(r(i / 6, .24, .10, .26), k.background); }
      p.title(r(0, .64, .66, .36), { emphasis: 1.2 });
      box(r(.72, .64, .28, .36), k.ink); p.price(r(.75, .70, .22, .24), inverse);
      break;
    }
    case "corner-fold": {
      box(r(0, 0, 1, 1)); polygon([[.82, 0], [1, .23], [.82, .23]], k.ink);
      box(r(.04, .05, .73, .15), k.background); p.brand(r(.065, .07, .68, .11));
      if (hasPhoto) {
        p.photo(r(.04, .27, .49, .68)); box(r(.57, .27, .39, .68), k.background);
        p.title(r(.60, .32, .33, .38)); p.price(r(.60, .77, .33, .17));
      } else {
        p.title(r(.07, .32, .86, .38), { ...inverse, emphasis: 1.3 });
        p.price(r(.07, .79, .86, .16), { ...inverse, align: "right" });
      }
      break;
    }
    case "steps": {
      p.brand(r(0, 0, 1, .12));
      polygon([[0, .20], [.48, .20], [.48, .43], [.72, .43], [.72, .70], [1, .70], [1, 1], [0, 1]]);
      if (hasPhoto) p.photo(r(.55, .18, .45, .43)); else outline(r(.55, .18, .45, .43), k.ink, 6);
      p.title(r(.035, .27, .40, .33), inverse);
      p.price(r(.08, .78, .84, .18), { ...inverse, align: "right", emphasis: 1.3 });
      break;
    }
    case "gallery": {
      outline(r(0, 0, 1, 1), k.ink, 3);
      p.brand(r(.06, .06, .88, .12), { align: "center" });
      if (hasPhoto && wide) {
        outline(r(.055, .25, .41, .68), k.accent, 8); p.photo(r(.08, .29, .36, .60));
        p.title(r(.53, .27, .41, .43)); p.price(r(.53, .78, .41, .15));
      } else if (hasPhoto) {
        outline(r(.12, .23, .76, .43), k.accent, 8); p.photo(r(.15, .26, .70, .37));
        p.title(r(.07, .72, .86, .15), { align: "center" }); p.price(r(.20, .89, .60, .08), { align: "center" });
      } else {
        outline(r(.055, .25, .89, .69), k.accent, 8);
        p.title(r(.11, .34, .78, .36), { align: "center", emphasis: 1.3 });
        p.price(r(.20, .77, .60, .15), { align: "center" });
      }
      break;
    }
    default: throw new Error("style");
  }
}
