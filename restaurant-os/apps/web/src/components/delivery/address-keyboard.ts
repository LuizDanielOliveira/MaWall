export type AddressPoint = { lat: number; lng: number };
export type AddressDirection = "north" | "east" | "south" | "west";
const BEARING = { north: 0, east: 90, south: 180, west: 270 } as const;

/** Short spherical step for manual adjustment; not a claim of survey accuracy. */
export function stepAddressPoint(point: AddressPoint, direction: AddressDirection, meters: number): AddressPoint {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng) ||
      Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180 ||
      !Number.isFinite(meters) || meters <= 0 || meters > 50) return point;
  const rad = Math.PI / 180;
  const distance = meters / 6_371_000;
  const bearing = BEARING[direction] * rad;
  const latitude = point.lat * rad;
  const longitude = point.lng * rad;
  const nextLatitude = Math.asin(Math.max(-1, Math.min(1,
    Math.sin(latitude) * Math.cos(distance) + Math.cos(latitude) * Math.sin(distance) * Math.cos(bearing),
  )));
  const nextLongitude = longitude + Math.atan2(
    Math.sin(bearing) * Math.sin(distance) * Math.cos(latitude),
    Math.cos(distance) - Math.sin(latitude) * Math.sin(nextLatitude),
  );
  return { lat: nextLatitude / rad, lng: ((nextLongitude / rad + 540) % 360) - 180 };
}
