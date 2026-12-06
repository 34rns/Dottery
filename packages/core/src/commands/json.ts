export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export function isUnsafeKey(key: string): boolean {
  return key === "__proto__" || key === "prototype" || key === "constructor";
}

/** Reject values JSON.stringify would silently lose, including array holes and accessors. */
export function copyJson(input: unknown): JsonValue {
  const ancestors = new Set<object>();
  let nodes = 0;
  const copy = (value: unknown, depth: number): JsonValue => {
    if (++nodes > 67_108_864 || depth > 64) throw new RangeError("JSON work limit exceeded");
    if (value === null || typeof value === "boolean" || typeof value === "string") return value;
    if (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)) return value;
    if (typeof value !== "object" || value === null) throw new TypeError("Expected lossless JSON");
    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (
      array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null
    )
      throw new TypeError("Expected plain JSON containers");
    if (ancestors.has(value)) throw new TypeError("Cyclic JSON is not supported");
    ancestors.add(value);
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors);
    if (array && (value.length > 4_194_304 || keys.length !== value.length + 1))
      throw new TypeError("Expected a bounded dense JSON array");
    const result: JsonValue[] | { [key: string]: JsonValue } = array ? [] : {};
    for (const key of keys) {
      if (array && key === "length") continue;
      if (typeof key !== "string" || isUnsafeKey(key)) throw new TypeError("Unsafe JSON key");
      const descriptor = descriptors[key];
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable)
        throw new TypeError("Expected enumerable JSON data properties");
      if (array) {
        const index = Number(key);
        if (
          !Number.isSafeInteger(index) ||
          index < 0 ||
          index >= value.length ||
          String(index) !== key
        )
          throw new TypeError("Unexpected array property");
        (result as JsonValue[])[index] = copy(descriptor.value, depth + 1);
      } else (result as { [key: string]: JsonValue })[key] = copy(descriptor.value, depth + 1);
    }
    ancestors.delete(value);
    return result;
  };
  return copy(input, 0);
}

export function equalJson(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.hasOwn(b, key) &&
        equalJson(
          (a as Record<string, JsonValue>)[key] as JsonValue,
          (b as Record<string, JsonValue>)[key] as JsonValue,
        ),
    )
  );
}

export function freezeJson(value: JsonValue): void {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
}

/** UTF-8 bytes of JSON text, without Node Buffer or the DOM TextEncoder. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes++;
    else if (code < 0x800) bytes += 2;
    else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      text.charCodeAt(i + 1) >= 0xdc00 &&
      text.charCodeAt(i + 1) <= 0xdfff
    ) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}
