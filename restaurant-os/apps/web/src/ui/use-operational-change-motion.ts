import { useEffect, useRef } from "react";
import { playOperationalChange } from "./operational-motion";

/** A refetch or clock tick is not a new operational event. */
export function useOperationalChangeMotion<T extends HTMLElement>(
  identity: string,
  revision: string,
  selector?: string,
) {
  const element = useRef<T>(null);
  const previous = useRef<{ identity: string; revision: string } | null>(null);

  useEffect(() => {
    const before = previous.current;
    previous.current = { identity, revision };
    if (
      !before ||
      !before.revision ||
      !revision ||
      before.identity !== identity ||
      before.revision === revision
    ) {
      return;
    }
    const target = selector
      ? (element.current?.querySelector<HTMLElement>(selector) ?? null)
      : element.current;
    return playOperationalChange(target);
  }, [identity, revision, selector]);

  return element;
}
