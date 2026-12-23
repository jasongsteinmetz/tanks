// Builds the sounds away from the page, so that the picture never stops for them.

import { RECIPES } from './synth.ts';

const post = self as unknown as { postMessage: (m: unknown, move?: Transferable[]) => void };
for (const [name, recipe] of Object.entries(RECIPES)) {
  const wave = recipe();
  post.postMessage({ name, wave }, [wave.buffer as ArrayBuffer]);
}
post.postMessage({ name: '', wave: null });
