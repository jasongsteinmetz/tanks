// How wide a made map may be.

/** Half the side of a map in metres. */
export const HALF = 570;
/** The widest that the public map maker offers, as wide as Tampa. */
export const WIDE = 700;
/** Half the sides to choose from, narrowest first. */
export const HALVES: readonly number[] = [403, HALF, WIDE, 806];
/** Half the side of the smallest square that somebody can drag. */
export const LEAST = 300;
