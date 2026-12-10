import { useLayoutEffect, useRef } from "react";

/** Ref that always holds the latest value, for use in async callbacks and audio handlers. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
