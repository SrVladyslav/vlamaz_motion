import type { en } from "./en";

export type PluralSuffix = "one" | "few" | "many" | "other";
type EnKey = keyof typeof en;
type PluralKey = Extract<EnKey, `${string}_${PluralSuffix}`>;
type PluralBase = PluralKey extends `${infer B}_${PluralSuffix}` ? B : never;
type PlainKey = Exclude<EnKey, PluralKey>;

/**
 * Shape every translation must have: all plain keys, and for each plural family at least `_other`
 * (`_one`, `_few`, `_many` are optional: Russian and Ukrainian use them, English and Spanish mostly do not).
 */
export type Dict = Record<PlainKey | `${PluralBase}_other`, string> & Partial<Record<`${PluralBase}_${PluralSuffix}`, string>>;
