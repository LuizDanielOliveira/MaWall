import type { ReactNode } from "react";
import type { RemoteDataState } from "../../lib/remote-data-state";
import { RemoteDataBoundary } from "./RemoteDataBoundary";

export type RemoteDataSourceBoundary = {
  state: RemoteDataState;
  updatedAt?: number;
  surface: string;
  onRetry?: () => Promise<unknown> | unknown;
  blockInteractionWhenStale?: boolean;
  enabled?: boolean;
};

/**
 * Composes independent authorities without merging their errors into an
 * invented empty result. Each source keeps its own retry and diagnostic
 * surface. Nested mode guards shared content; parallel mode exposes every
 * source notice independently and leaves the caller's already-masked content
 * mounted.
 */
export function RemoteDataGroup({
  sources,
  children,
  layout = "nested",
}: {
  sources: RemoteDataSourceBoundary[];
  children: ReactNode;
  layout?: "nested" | "parallel";
}) {
  if (layout === "parallel") {
    return (
      <>
        {sources.map((source) =>
          source.enabled === false ? null : (
            <RemoteDataBoundary
              key={source.surface}
              state={source.state}
              updatedAt={source.updatedAt}
              surface={source.surface}
              onRetry={source.onRetry}
              blockInteractionWhenStale={source.blockInteractionWhenStale}
            >
              {null}
            </RemoteDataBoundary>
          ),
        )}
        {children}
      </>
    );
  }

  let content = children;

  for (let index = sources.length - 1; index >= 0; index -= 1) {
    const source = sources[index];
    if (!source || source.enabled === false) continue;
    content = (
      <RemoteDataBoundary
        state={source.state}
        updatedAt={source.updatedAt}
        surface={source.surface}
        onRetry={source.onRetry}
        blockInteractionWhenStale={source.blockInteractionWhenStale}
      >
        {content}
      </RemoteDataBoundary>
    );
  }

  return content;
}
