export const config = {
  apiUrl: import.meta.env.VITE_API_URL ?? 'http://localhost:3333/api',
  realtimeUrl:
    import.meta.env.VITE_REALTIME_URL ?? 'http://localhost:3333/realtime',
};
