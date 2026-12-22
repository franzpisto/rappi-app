import { useState } from "react";

interface Props {
  src: string | null;
  name: string;
  // Fixed square of this many pixels. Without it the image fills its parent (fluid, square area from CSS).
  size?: number;
}

// Product photo in a square. Without a photo, or when it fails to load, a neutral box with the first letter.
export function ProductImage({ src, name, size }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  const fixed = size !== undefined;
  const style = fixed ? { width: size, height: size } : undefined;
  const cls = fixed ? "product-thumb" : "product-thumb product-thumb-fluid";
  if (src === null || failed === src) {
    return (
      <span className={`${cls} product-thumb-empty`} style={style} aria-hidden="true">
        {name.trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      className={cls}
      src={src}
      alt={name}
      width={size}
      height={size}
      style={style}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
    />
  );
}
