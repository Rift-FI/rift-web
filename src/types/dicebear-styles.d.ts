// DiceBear ships each avatar style as a JSON definition under
// @dicebear/styles/<name>.json. Its package `exports` maps the `types` entry
// to the .json file itself (not a .d.ts), which TS can't consume as types, so
// we declare the subpath here. The value is passed straight to `new Style()`.
declare module "@dicebear/styles/*.json" {
  const definition: Record<string, unknown>;
  export default definition;
}
