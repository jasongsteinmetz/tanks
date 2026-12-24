// Buildings that people know a town by. The map maker finds them by their number in OpenStreetMap and
// gives them their own look, and `src/client/gfx/landmarks.ts` adds what no template has.

export interface Landmark {
  /** Name of the model. */
  key: string;
  /** Facade picture. */
  look: string;
  /** Quarter turns from the angle of the outline to the axes of the model. */
  turn: number;
  /** Raised floors in front of the walls: middle, half sizes and height in metres, in the axes of the model. */
  decks: readonly (readonly [number, number, number, number, number])[];
}

/** Model axes of Plant Hall: x towards the river, z towards Kennedy Boulevard, from the middle of its outline. */
export const LANDMARKS: Readonly<Record<string, Landmark>> = {
  w25913559: {
    key: 'plant-hall', look: 'moorish-hotel', turn: -1,
    decks: [[24.4, -15.6, 1.9, 5.6, 1.1], [26.1, 0, 1.9, 9.9, 1.1], [24.4, 15.6, 1.9, 5.6, 1.1], [21.6, 51.2, 1.9, 6.1, 1.1], [21.6, -51, 1.9, 6.1, 1.1]],
  },
  w25913585: { key: 'fletcher-lounge', look: 'moorish-hotel', turn: -1, decks: [] },
};
