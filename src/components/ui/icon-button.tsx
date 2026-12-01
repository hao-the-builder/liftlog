"use client";

import Link from "next/link";
import clsx from "clsx";
import type { ButtonHTMLAttributes, ReactNode } from "react";

interface Common {
  /** Required: an icon alone tells a screen reader nothing. */
  label: string;
  children: ReactNode;
  className?: string;
  /** Hazard red on hover. For removing something, never for navigation. */
  destructive?: boolean;
}

type IconButtonProps = Common &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children" | "className">;

/**
 * An action carrying an icon instead of a word.
 *
 * It is a circle with a hairline, and the hairline is the point. These were
 * bare glyphs that only grew a background on hover, which meant that on a
 * phone -- where there is no hover -- a tappable gear and a decorative one
 * looked identical. The circle says it is a control before it is touched.
 *
 * It fits the rest of the vocabulary rather than being an exception to it: an
 * action in this design is a capsule, and a capsule with equal sides is a
 * circle.
 */
const SHAPE = [
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full",
  "border border-line bg-surface-2",
  "transition-[transform,color,border-color,background-color] duration-150 ease-out",
  "active:scale-[0.94]",
];

export function IconButton({
  label,
  children,
  className,
  destructive = false,
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      className={clsx(
        SHAPE,
        destructive
          ? "text-faint hover:border-danger hover:text-danger"
          : "text-muted hover:border-line-strong hover:text-text",
        "disabled:pointer-events-none disabled:text-faint disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/** The same mark as a link, for back and settings. */
export function IconLink({
  label,
  href,
  children,
  className,
}: Common & { href: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className={clsx(SHAPE, "text-muted hover:border-line-strong hover:text-text", className)}
    >
      {children}
    </Link>
  );
}
