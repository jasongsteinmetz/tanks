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
  /** Place in front of it that trees leave free: middle and radius. */
  clear?: readonly [number, number, number];
  /** For a building with walls of its own instead of a template. */
  own?: Own;
}

export interface Own {
  /** Where the middle of the outline on the map lies in the axes of the model. */
  mid: readonly [number, number];
  /** Other parts of it on the map, which are left out. */
  parts: readonly string[];
  /** What the map shows. */
  outline: readonly (readonly [number, number])[];
  /** Boxes that stop tanks and shells: middle, half sizes and height of the top. */
  solids: readonly (readonly [number, number, number, number, number])[];
  pictures: { facades: readonly string[]; walls: readonly string[]; roofs: readonly string[] };
}

/** Model axes of Plant Hall: x towards the river, z towards Kennedy Boulevard, from the middle of its outline. */
export const LANDMARKS: Readonly<Record<string, Landmark>> = {
  w25913559: {
    key: 'plant-hall', look: 'moorish-hotel', turn: -1,
    decks: [[24.4, -15.6, 1.9, 5.6, 1.1], [26.1, 0, 1.9, 9.9, 1.1], [24.4, 15.6, 1.9, 5.6, 1.1], [21.6, 51.2, 1.9, 6.1, 1.1], [21.6, -51, 1.9, 6.1, 1.1]],
  },
  // Sacred Heart: x from the doors on Florida Avenue to the altar, z from Twiggs Street to the south.
  w105949830: {
    key: 'sacred-heart', look: 'gothic-church', turn: 0,
    decks: [[-0.7, 0, 0.7, 6.7, 1.4], [-2.3, 0, 0.9, 6.9, 0.7]],
    clear: [-14, 0, 11],
    own: {
      mid: [23.82, 1.34],
      parts: ['w908116711', 'w908116710'],
      outline: [[0, -10.9], [1.5, -12.8], [3.9, -12.8], [5.4, -11.2], [5.4, -9.9], [23, -9.9], [23, -14.3], [34.8, -14.3], [34.8, -12.6], [38.3, -11.3], [38.5, -9.9], [42, -10], [46.2, -17.7], [59.2, -17.7], [59.2, 17.7], [34, 17.6], [34, 14.3], [23.4, 14.3], [23.4, 16.9], [6.3, 16.9], [4.9, 14.6], [4.9, 11.9], [3.9, 12.7], [1.5, 12.7], [0, 10.9]],
      solids: [
        // Front with its gable, and the two towers beside it.
        [0.75, 0, 0.75, 6.6, 19.2], [0.75, 0, 0.75, 4.4, 21], [0.75, 0, 0.75, 2.2, 23], [0.75, 0, 0.75, 0.9, 24.6], [0.55, -6.75, 0.9, 0.9, 22], [0.55, 6.75, 0.9, 0.9, 22], [-0.35, 0, 0.45, 6.5, 8],
        [2.7, -10, 2.65, 1.1, 15.8], [2.7, -10, 1.1, 2.65, 15.8], [2.7, -10, 1.95, 1.95, 15.8], [2.7, 10, 2.65, 1.1, 15.8], [2.7, 10, 1.1, 2.65, 15.8], [2.7, 10, 1.95, 1.95, 15.8], [7.2, 14.6, 2, 2, 16.6],
        // Aisles, nave and roof.
        [23.7, 0, 22.3, 9.9, 10.2], [23.7, 0, 22.3, 9, 10.9], [23.7, 0, 22.3, 8, 11.6], [23.7, 0, 22.3, 6.8, 16.8], [23.7, 0, 22.3, 5.8, 17.8], [23.7, 0, 22.3, 4.6, 18.9], [23.7, 0, 22.3, 3.4, 20.1], [23.7, 0, 22.3, 2.2, 21.2], [23.7, 0, 22.3, 1, 22.6],
        [28.9, 0, 5.9, 14.2, 17.4], [28.9, 0, 4.9, 14.2, 18.5], [28.9, 0, 3.8, 14.2, 19.8], [28.9, 0, 2.6, 14.2, 21.2], [28.9, 0, 1.3, 14.2, 22.8], [23.5, -13.9, 0.8, 0.8, 21], [34.3, -13.9, 0.8, 0.8, 21], [23.5, 13.9, 0.8, 0.8, 21], [34.3, 13.9, 0.8, 0.8, 21], [28.9, 0, 6.4, 13.9, 10.3],
        // Choir, vestries, stair tower and the south side.
        [46, 0, 6.6, 2.6, 17], [46, 0, 5.5, 4.6, 17], [46, 0, 3.2, 6.5, 17], [46, 0, 4.6, 5.6, 17], [46, 0, 4, 4, 19], [46, 0, 2, 2, 21], [51.5, 0, 5.3, 13, 6], [52.7, 0, 6.5, 17.7, 5], [44.5, 0, 2, 14, 5], [36.4, -10.6, 1.8, 1.8, 11.4], [40, 13.3, 6, 4.2, 9.9], [15.2, 13, 8.2, 3.9, 14],
        // Dome.
        [28.9, 0, 6.2, 3.4, 27.2], [28.9, 0, 3.4, 6.2, 27.2], [28.9, 0, 4.9, 4.9, 30], [28.9, 0, 3.4, 3.4, 32.4], [28.9, 0, 1.9, 1.9, 37.6],
      ],
      pictures: { facades: ['church-windows'], walls: ['wall-granite-rough', 'wall-marble-ashlar'], roofs: ['roof-copper'] },
    },
  },
  w25913585: { key: 'fletcher-lounge', look: 'moorish-hotel', turn: -1, decks: [] },
};
