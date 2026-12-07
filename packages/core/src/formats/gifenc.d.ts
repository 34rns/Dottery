declare module "gifenc" {
  export function GIFEncoder(options?: { initialCapacity?: number }): {
    writeFrame(
      indices: Uint8Array,
      width: number,
      height: number,
      options: {
        palette: number[][];
        delay: number;
        repeat: number;
        transparent: boolean;
        transparentIndex: number;
        dispose: number;
      },
    ): void;
    finish(): void;
    bytes(): Uint8Array;
    bytesView(): Uint8Array;
  };
  export function quantize(
    rgba: Uint8Array,
    maxColors: number,
    options: { format: "rgb444" },
  ): number[][];
  export function applyPalette(rgba: Uint8Array, palette: number[][], format: "rgb444"): Uint8Array;
  const gifenc: {
    GIFEncoder: typeof GIFEncoder;
    quantize: typeof quantize;
    applyPalette: typeof applyPalette;
  };
  export default gifenc;
}
