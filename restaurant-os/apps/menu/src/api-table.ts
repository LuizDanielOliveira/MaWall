import { PUBLIC_READ, publicRequest } from "./api";
/** QR reads are no-store on the server and deliberately separate from cacheable catalog routes. */
export const apiTable = {
  resolve: (slug: string, token: string, signal?: AbortSignal) => publicRequest<{ tableLabel: string; sessionOpen: boolean }>(
    `/s/${encodeURIComponent(slug)}/table/${encodeURIComponent(token)}`, undefined,
    { ...PUBLIC_READ, signal, schema: { id: "public.table.response.v1", parse(value: unknown) {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid table response");
      const body = value as Record<string, unknown>;
      if (Object.keys(body).some((key) => key !== "tableLabel" && key !== "sessionOpen") ||
          typeof body.tableLabel !== "string" || typeof body.sessionOpen !== "boolean") throw new Error("Invalid table response");
      return { tableLabel: body.tableLabel, sessionOpen: body.sessionOpen };
    } } },
  ),
};
