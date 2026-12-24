// Lists of numbers that grow while a map is built. Plain arrays take eight bytes for each number
// and leave hundreds of megabytes behind.

type Store = Float32Array<ArrayBuffer> | Int8Array<ArrayBuffer> | Uint8Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;

export class Grow<T extends Store> {
  private data: T;
  length = 0;

  constructor(data: T) {
    this.data = data;
  }

  /** Makes room for more numbers and returns the store and the place of the first. */
  room(count: number): { data: T; at: number } {
    const at = this.length;
    this.length = at + count;
    if (this.length > this.data.length) {
      const old = this.data;
      this.data = new (old.constructor as new (n: number) => T)(Math.max(this.length, old.length * 2, 1024));
      this.data.set(old);
    }
    return { data: this.data, at };
  }

  push(...v: number[]): void {
    const { data, at } = this.room(v.length);
    for (let i = 0; i < v.length; i++) data[at + i] = v[i]!;
  }

  /** The numbers without spare room. */
  done(): T {
    return this.data.slice(0, this.length) as T;
  }
}

export const floats = (): Grow<Float32Array<ArrayBuffer>> => new Grow(new Float32Array(0));
export const signed = (): Grow<Int8Array<ArrayBuffer>> => new Grow(new Int8Array(0));
export const bytes = (): Grow<Uint8Array<ArrayBuffer>> => new Grow(new Uint8Array(0));
export const counts = (): Grow<Uint32Array<ArrayBuffer>> => new Grow(new Uint32Array(0));
