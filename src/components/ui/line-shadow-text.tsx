import { cn } from "@/lib/utils";

/**
 * Text with a diagonal-striped shadow offset behind it (adapted from Magic UI's LineShadowText,
 * MIT). The original wraps the element in `motion` only as a container, so this version uses a
 * plain element and needs no animation library. The shadow copy has empty alt text
 * (`content: attr(data-text) / ""`) so screen readers do not read the word twice. The stripes drift with `animate-line-shadow`;
 * the global reduced-motion rule stops them. String content only, since the shadow is drawn
 * from `data-text`.
 */
export function LineShadowText({
  children,
  shadowColor = "var(--signal)",
  className,
  as: Component = "span",
  ...props
}: Omit<React.HTMLAttributes<HTMLElement>, "children"> & {
  children: string;
  shadowColor?: string;
  as?: React.ElementType;
}) {
  return (
    <Component
      style={{ "--shadow-color": shadowColor } as React.CSSProperties}
      className={cn(
        "relative z-0 inline-flex",
        // nowrap: an absolute box shrinks to fit, so without it the shadow copy wraps word by word
        // and its second line drops onto the text below.
        "after:absolute after:top-[0.04em] after:left-[0.04em] after:whitespace-nowrap after:content-[attr(data-text)_/_'']",
        "after:bg-[linear-gradient(45deg,transparent_45%,var(--shadow-color)_45%,var(--shadow-color)_55%,transparent_0)]",
        "after:-z-10 after:bg-[length:0.06em_0.06em] after:bg-clip-text after:text-transparent",
        "after:animate-line-shadow",
        className,
      )}
      data-text={children}
      {...props}
    >
      {children}
    </Component>
  );
}
