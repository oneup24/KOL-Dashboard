import { useState } from "react";

interface InitialsAvatarProps {
  name: string;
  src?: string;
  /** Tailwind sizing/rounding classes, e.g. "w-14 h-14". */
  className?: string;
}

/** Deterministic 1–2 uppercase initials from a display name. */
export const initialsForName = (name: string): string => {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  const letters = parts
    .slice(0, 2)
    .map((part) => part.replace(/[^A-Za-z0-9]/g, "").charAt(0))
    .filter(Boolean)
    .join("")
    .toUpperCase();
  return letters || "?";
};

/**
 * A KOL avatar that never falls back to a stock photo: when there is no
 * image URL (or the URL fails to load) it renders the deterministic initials
 * on a soft slate/blue circle.
 */
const InitialsAvatar = ({ name, src, className = "w-14 h-14" }: InitialsAvatarProps) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const usableSrc = src?.trim() ?? "";
  const showImage = usableSrc.length > 0 && failedSrc !== usableSrc;

  if (showImage) {
    return (
      <img
        src={usableSrc}
        alt={name}
        onError={() => setFailedSrc(usableSrc)}
        className={className + " rounded-full object-cover border border-slate-200 flex-shrink-0"}
      />
    );
  }

  return (
    <span
      role="img"
      aria-label={name}
      className={
        className +
        " rounded-full bg-slate-100 text-slate-600 border border-slate-200 flex items-center justify-center font-semibold text-sm flex-shrink-0 select-none"
      }
    >
      {initialsForName(name)}
    </span>
  );
};

export default InitialsAvatar;
