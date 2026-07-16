import type { SVGProps } from "react";

export type RestaurantOsMarkProps = SVGProps<SVGSVGElement> & {
  title?: string;
};

/**
 * Four coordinated service stations around one shared table. The open corners
 * keep the mark directional instead of turning it into another generic app grid.
 */
export function RestaurantOsMark({ title, ...props }: RestaurantOsMarkProps) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      {...props}
    >
      <path
        d="M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z"
        fill="currentColor"
      />
      <path
        d="M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z"
        fill="currentColor"
        opacity=".72"
      />
      <path
        d="M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z"
        fill="currentColor"
      />
      <path
        d="M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z"
        fill="currentColor"
        opacity=".72"
      />
      <circle cx="24" cy="24" r="5.5" fill="currentColor" />
      <circle cx="24" cy="24" r="11.5" stroke="currentColor" strokeWidth="1.5" opacity=".25" />
    </svg>
  );
}
