import assert from "node:assert/strict";
import test from "node:test";

import { buildJourneyMapUrl, type JourneyMapGeometry } from "./journey-map.ts";

type Point = [number, number];
const TOKEN = "pk.test-public-token";
const OUTBOUND: Point[] = [
  [-47.46, -23.51],
  [-47.45, -23.5],
];
const RETURNING: Point[] = [
  [-47.451, -23.501],
  [-47.461, -23.511],
];

function journey(): JourneyMapGeometry {
  return {
    origin: { lng: -47.46, lat: -23.51 },
    destination: { lng: -47.45, lat: -23.5 },
    planned: { outbound: OUTBOUND, returning: RETURNING },
    observed: {
      outbound: { segments: [OUTBOUND] },
      returning: { segments: [RETURNING] },
    },
  };
}

function decodePolyline(value: string): Point[] {
  const encoded = decodeURIComponent(value);
  const coordinates: Point[] = [];
  let offset = 0;
  let lat = 0;
  let lng = 0;
  const delta = () => {
    let result = 0;
    let shift = 0;
    let byte = 0;
    do {
      assert.ok(offset < encoded.length, "complete polyline coordinate");
      byte = encoded.charCodeAt(offset++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return result & 1 ? ~(result >>> 1) : result >>> 1;
  };
  while (offset < encoded.length) {
    lat += delta();
    lng += delta();
    coordinates.push([lng / 100_000, lat / 100_000]);
  }
  return coordinates;
}

function paths(url: string): Point[][] {
  return [...new URL(url).pathname.matchAll(/path-[^()]+\(([^()]*)\)/g)].map(
    (match) => decodePolyline(match[1]),
  );
}

test("uses the official Static Images endpoint, public token, attribution and origin/destination pins", () => {
  const href = buildJourneyMapUrl(journey(), {
    leg: "all",
    source: "planned",
    token: TOKEN,
  });
  assert.ok(href);
  const url = new URL(href);
  assert.equal(url.origin, "https://api.mapbox.com");
  assert.ok(url.pathname.startsWith("/styles/v1/mapbox/streets-v12/static/"));
  assert.ok(url.pathname.endsWith("/auto/640x360@2x"));
  assert.equal(url.searchParams.get("access_token"), TOKEN);
  assert.equal(url.searchParams.get("attribution"), null);
  assert.equal(url.searchParams.get("logo"), null);
  assert.deepEqual([...url.searchParams.keys()], ["access_token", "padding"]);
  assert.ok(url.pathname.includes("pin-s-a+059669(-47.46000,-23.51000)"));
  assert.ok(url.pathname.includes("pin-s-b+e11d48(-47.45000,-23.50000)"));
  assert.deepEqual(paths(href), [OUTBOUND, RETURNING]);
});

test("encodes longitude/latitude DTO tuples as the documented precision-5 polyline", () => {
  const data = journey();
  data.planned.outbound = [
    [-120.2, 38.5],
    [-120.95, 40.7],
    [-126.453, 43.252],
  ];
  const href = buildJourneyMapUrl(data, {
    leg: "outbound",
    source: "planned",
    token: TOKEN,
  });
  assert.ok(href);
  assert.ok(href.includes(encodeURIComponent("_p~iF~ps|U_ulLnnqC_mqNvxq`@")));
  assert.deepEqual(paths(href), [data.planned.outbound]);
});

test("the selected leg and source are independent, without invented return geometry", () => {
  const data = journey();
  data.observed.returning.segments = [
    [
      [1, 2],
      [1.01, 2.01],
    ],
  ];
  const href = buildJourneyMapUrl(data, {
    leg: "returning",
    source: "observed",
    token: TOKEN,
    dark: true,
  });
  assert.ok(href);
  assert.ok(href.includes("/dark-v11/"));
  assert.ok(href.includes("path-4+c4b5fd-0.95("));
  assert.deepEqual(paths(href), data.observed.returning.segments);
  data.observed.returning.segments = [];
  assert.equal(
    buildJourneyMapUrl(data, {
      leg: "returning",
      source: "observed",
      token: TOKEN,
    }),
    null,
  );
});

test("GPS gaps remain separate paths in every leg and do not connect across return", () => {
  const data = journey();
  const later: Point[] = [
    [-47.4, -23.4],
    [-47.39, -23.39],
  ];
  data.observed.outbound.segments = [OUTBOUND, later];
  const href = buildJourneyMapUrl(data, {
    leg: "all",
    source: "observed",
    token: TOKEN,
  });
  assert.ok(href);
  assert.deepEqual(paths(href), [OUTBOUND, later, RETURNING]);
});

test("invalid coordinates break a segment rather than connecting its neighbors", () => {
  const invalid: Point[] = [
    [NaN, 0],
    [0, Infinity],
    [181, 0],
    [0, -90],
    [0, 85.05111],
  ];
  for (const point of invalid) {
    const data = journey();
    data.observed.outbound.segments = [[...OUTBOUND, point, ...RETURNING]];
    data.origin = { lng: Infinity, lat: -23 };
    data.destination = { lng: -47, lat: 90 };
    const href = buildJourneyMapUrl(data, {
      leg: "outbound",
      source: "observed",
      token: TOKEN,
    });
    assert.ok(href);
    assert.deepEqual(paths(href), [OUTBOUND, RETURNING]);
    assert.ok(!href.includes("pin-s-a"));
    assert.ok(!href.includes("pin-s-b"));
    assert.ok(!href.includes("NaN") && !href.includes("Infinity"));
  }
});

test("one GPS fix is a marker, not a fabricated route", () => {
  const data = journey();
  data.observed.outbound.segments = [[[0, 0]]];
  const href = buildJourneyMapUrl(data, {
    leg: "outbound",
    source: "observed",
    token: TOKEN,
  });
  assert.ok(href);
  assert.deepEqual(paths(href), []);
  assert.ok(href.includes("pin-s+2563eb(0.00000,0.00000)"));
});

test("absent, secret, temporary, malformed and excessive tokens never leave the browser", () => {
  for (const token of [
    null,
    "",
    "sk.secret",
    "tk.temporary",
    "pk.",
    " pk.value",
    "pk.value?secret=x",
    "pk.value#fragment",
    "pk.value/other",
    `pk.${"a".repeat(1_024)}`,
  ]) {
    assert.equal(
      buildJourneyMapUrl(journey(), { leg: "all", source: "planned", token }),
      null,
    );
  }
});

test("empty observed evidence does not fall back to planned geometry or endpoint pins", () => {
  const data = journey();
  data.observed = { outbound: { segments: [] }, returning: { segments: [] } };
  assert.equal(
    buildJourneyMapUrl(data, { leg: "all", source: "observed", token: TOKEN }),
    null,
  );
});

test("bounds long images by sampling each leg while preserving endpoints and original metrics", () => {
  const zigzag = (length: number, offset: number): Point[] =>
    Array.from({ length }, (_, index) => [
      index % 2 ? 179 - index / 100_000 : -179 + index / 100_000,
      index % 2 ? 80 - offset : -80 + offset,
    ]);
  const data = { ...journey(), observedMeters: 123_456, paymentCents: 4_000 };
  data.observed.outbound.segments = [zigzag(5_000, 0)];
  data.observed.returning.segments = [zigzag(5_000, 1)];
  const before = JSON.stringify(data);
  const href = buildJourneyMapUrl(data, {
    leg: "all",
    source: "observed",
    token: TOKEN,
  });
  assert.ok(href);
  assert.ok(href.length <= 8_192);
  const decoded = paths(href);
  assert.equal(decoded.length, 2);
  assert.ok(decoded.flat().length <= 400);
  for (const [index, leg] of ["outbound", "returning"].entries()) {
    const original = data.observed[leg as "outbound" | "returning"].segments[0];
    assert.deepEqual(decoded[index][0], original[0]);
    assert.deepEqual(decoded[index].at(-1), original.at(-1));
  }
  assert.equal(JSON.stringify(data), before);
  assert.ok(!href.includes("123456") && !href.includes("paymentCents"));
});

test("an irreducibly long request fails instead of dropping gaps or sending an invalid URL", () => {
  const data = journey();
  data.observed.outbound.segments = Array.from({ length: 128 }, () => [
    [5.07375, 5.07375],
    [10.1475, 10.1475],
  ]);
  assert.equal(
    buildJourneyMapUrl(data, {
      leg: "outbound",
      source: "observed",
      token: `pk.${"a".repeat(1_021)}`,
    }),
    null,
  );
});

test("unbounded input is rejected without connecting or mutating it", () => {
  const data = journey();
  data.observed.outbound.segments = Array.from({ length: 129 }, () => OUTBOUND);
  assert.equal(
    buildJourneyMapUrl(data, {
      leg: "outbound",
      source: "observed",
      token: TOKEN,
    }),
    null,
  );
  data.observed.outbound.segments = [
    Array.from({ length: 20_001 }, () => [0, 0]),
  ];
  assert.equal(
    buildJourneyMapUrl(data, {
      leg: "outbound",
      source: "observed",
      token: TOKEN,
    }),
    null,
  );
});

test("only coordinates and the explicitly supplied public token enter the URL", () => {
  const data = {
    ...journey(),
    token: "private-portal-token",
    customer: "PRIVATE CUSTOMER",
    address: "private address",
    deliveryId: "private-delivery-id",
  };
  const href = buildJourneyMapUrl(data, {
    leg: "all",
    source: "planned",
    token: TOKEN,
  });
  assert.ok(href);
  assert.ok(!href.includes("private") && !href.includes("PRIVATE"));
});
