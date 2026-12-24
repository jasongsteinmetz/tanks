interface ImportMeta {
  glob: {
    <T>(files: string, how: { eager: true; query: string; import: string }): Record<string, T>;
    (files: string, how: { query: string; import: string }): Record<string, () => Promise<string>>;
  };
}
declare module '*?worker&inline' {
  const Packed: new () => Worker;
  export default Packed;
}
