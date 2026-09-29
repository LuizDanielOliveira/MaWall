/** Navigation destinations only; the courier credential never enters these URLs. */
export type NavigationApp = "google" | "waze";

export const NAVIGATION_APPS: Readonly<Record<NavigationApp, string>> = {
  google: "Google Maps",
  waze: "Waze",
};

export function navigationApp(value: unknown): NavigationApp | null {
  return value === "google" || value === "waze" ? value : null;
}

export type NavigationPlace = Readonly<{
  lat: number | null;
  lng: number | null;
  address?: string | null;
}>;

export type NavigationLinks = Readonly<{
  google: string;
  waze: string | null;
}>;

/**
 * Open the navigator from the driver's current position. An explicit origin
 * would turn Google Maps into a route preview when the driver has left it.
 *
 * https://developers.google.com/maps/documentation/urls/guide
 * https://developers.google.com/waze/deeplinks
 */
export function navigationLinks(
  place: NavigationPlace,
): NavigationLinks | null {
  const coordinates =
    typeof place.lat === "number" &&
    typeof place.lng === "number" &&
    Number.isFinite(place.lat) &&
    Number.isFinite(place.lng) &&
    Math.abs(place.lat) <= 90 &&
    Math.abs(place.lng) <= 180
      ? `${place.lat},${place.lng}`
      : null;
  const address = typeof place.address === "string" ? place.address.trim() : "";
  const destination = coordinates ?? address;
  if (!destination) return null;

  const google = new URL("https://www.google.com/maps/dir/");
  google.search = new URLSearchParams({
    api: "1",
    destination,
    travelmode: "two-wheeler",
    dir_action: "navigate",
  }).toString();

  const waze = new URL("https://waze.com/ul");
  waze.search = new URLSearchParams({
    [coordinates === null ? "q" : "ll"]: destination,
    navigate: "yes",
    vehicle_type: "motorcycle",
  }).toString();

  return { google: google.href, waze: waze.href };
}
