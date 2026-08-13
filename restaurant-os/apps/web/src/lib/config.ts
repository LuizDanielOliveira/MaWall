import { resolveConfiguredUrl } from "./configured-url.js";

const fallbackApiUrl = import.meta.env.PROD
  ? `${window.location.origin}/api`
  : "http://localhost:3333/api";
const apiUrl = resolveConfiguredUrl(
  fallbackApiUrl,
  import.meta.env.VITE_API_URL,
);
const apiOrigin = apiUrl.replace(/\/api$/, "");

export const config = {
  apiUrl,
  realtimeUrl: resolveConfiguredUrl(
    `${apiOrigin}/realtime`,
    import.meta.env.VITE_REALTIME_URL,
    import.meta.env.VITE_SOCKET_URL,
  ),
};
