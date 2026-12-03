/**
 * 3D renders (three.js, rendered offline; see scripts/render-3d). Bundled as
 * local assets so they load inside the Forge iframe with no external fetch.
 */
import scale from './assets/3d/scale.webp';
import balanced from './assets/3d/balanced.webp';
import coin from './assets/3d/coin.webp';
import seal from './assets/3d/seal.webp';
import lock from './assets/3d/lock.webp';
import cards from './assets/3d/cards.webp';

export const ART = { scale, balanced, coin, seal, lock, cards } as const;
export type ArtName = keyof typeof ART;

/** A decorative 3D object. Hidden from assistive tech: the text says it all. */
export function Art({ name, className = '' }: { name: ArtName; className?: string }) {
  return (
    <img
      className={`art art-${name} ${className}`}
      src={ART[name]}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
