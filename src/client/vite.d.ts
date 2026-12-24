interface ImportMeta {
  glob: <T>(files: string, how: { eager: true; query: string; import: string }) => Record<string, T>;
}
declare module '*?worker&inline' {
  const Packed: new () => Worker;
  export default Packed;
}
