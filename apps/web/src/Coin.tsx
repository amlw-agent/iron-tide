import { currency } from "@game/design";

/** The game's currency mark (cog-coin), from the shared design tokens. Inherits the text colour and scales with the font. */
export function Coin({ className = "" }: { className?: string }) {
  return (
    <svg className={`coin ${className}`} viewBox={`0 0 ${currency.viewBox} ${currency.viewBox}`} role="img" aria-label="credits" fill="currentColor">
      <path fillRule="evenodd" d={currency.path} />
    </svg>
  );
}
