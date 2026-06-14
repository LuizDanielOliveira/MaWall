const fallbackApiUrl = import.meta.env.PROD
  ? `${window.location.origin}/api`
  : "http://localhost:3333/api";
const apiUrl = (import.meta.env.VITE_API_URL ?? fallbackApiUrl).replace(
  /\/+$/,
  "",
);
const apiOrigin = apiUrl.replace(/\/api$/, "");

export const config = {
  apiUrl,
  realtimeUrl: (
    import.meta.env.VITE_REALTIME_URL ??
    import.meta.env.VITE_SOCKET_URL ??
    `${apiOrigin}/realtime`
  ).replace(/\/+$/, ""),
};
