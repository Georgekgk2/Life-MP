import { describe, expect, it } from "vitest";

import {
  checkModerationRationale,
  composeModerationRationale,
  moderationVariantHeader,
  moderationVariantIndex,
  moderationVariantPrefixLength,
  parseModerationRationale,
} from "@/lib/moderation-variant";
import { RATIONALE_MAX } from "@/schema/team-portal";

const variants = [
  { label: "Мала" },
  { label: "Набір із трьох" },
  { label: "Подарункова коробка" },
] as const;

describe("composeModerationRationale", () => {
  it("puts the variant header on its own first line", () => {
    expect(
      composeModerationRationale("  Уточніть склад.  ", {
        index: 1,
        label: "Набір із трьох",
      }),
    ).toBe("Варіант №2 — Набір із трьох\nУточніть склад.");
  });

  it("keeps a general note unchanged apart from trimming", () => {
    expect(composeModerationRationale("  Додайте фото. ", null)).toBe(
      "Додайте фото.",
    );
  });

  it("flattens whitespace in the label and names an empty one", () => {
    expect(
      moderationVariantHeader({ index: 0, label: " Мала\n  банка " }),
    ).toBe("Варіант №1 — Мала банка");
    expect(moderationVariantHeader({ index: 2, label: "   " })).toBe(
      "Варіант №3 — Без назви",
    );
  });

  it("round-trips through the parser", () => {
    const text = composeModerationRationale("Рядок 1\nРядок 2", {
      index: 2,
      label: "Подарункова коробка",
    });
    expect(parseModerationRationale(text)).toEqual({
      number: 3,
      label: "Подарункова коробка",
      header: "Варіант №3 — Подарункова коробка",
      body: "Рядок 1\nРядок 2",
    });
    expect(moderationVariantIndex(text, variants)).toBe(2);
  });
});

describe("moderationVariantIndex", () => {
  it("returns the zero-based position when number and label agree", () => {
    expect(
      moderationVariantIndex("Варіант №2 — Набір із трьох\nТекст", variants),
    ).toBe(1);
  });

  it("matches labels tolerant of case, spacing, apostrophes and CRLF", () => {
    expect(
      moderationVariantIndex(
        "Варіант №2 —   набір  ІЗ трьох  \r\nТекст",
        variants,
      ),
    ).toBe(1);
    expect(
      moderationVariantIndex("Варіант №1 — Зв'язка\nТекст", [
        { label: "Зв’язка" },
      ]),
    ).toBe(0);
  });

  it("follows a moved variant by its unique label", () => {
    const moved = [
      { label: "Подарункова коробка" },
      { label: "Мала" },
      { label: "Набір із трьох" },
    ];
    expect(
      moderationVariantIndex("Варіант №2 — Набір із трьох\nТекст", moved),
    ).toBe(2);
  });

  it("follows a variant whose old number is now out of range", () => {
    expect(moderationVariantIndex("Варіант №7 — Мала\nТекст", variants)).toBe(
      0,
    );
  });

  it("returns null when the variant was removed or renamed", () => {
    expect(
      moderationVariantIndex("Варіант №2 — Набір із трьох\nТекст", [
        { label: "Мала" },
        { label: "Набір із п’яти" },
      ]),
    ).toBeNull();
  });

  it("returns null when a moved label is ambiguous", () => {
    expect(
      moderationVariantIndex("Варіант №1 — Набір\nТекст", [
        { label: "Мала" },
        { label: "Набір" },
        { label: "набір" },
      ]),
    ).toBeNull();
  });

  it("keeps the exact position even when the label repeats elsewhere", () => {
    expect(
      moderationVariantIndex("Варіант №2 — Набір\nТекст", [
        { label: "Мала" },
        { label: "Набір" },
        { label: "Набір" },
      ]),
    ).toBe(1);
  });

  it("returns null without an explicit header line", () => {
    for (const rationale of [
      null,
      undefined,
      "",
      "Додайте фото.",
      "Варіант №2 — Набір із трьох",
      "Уточніть: Варіант №2 — Набір із трьох\nТекст",
      "Варіант 2 — Набір із трьох\nТекст",
      "Варіант №2 - Набір із трьох\nТекст",
      "Варіант №0 — Мала\nТекст",
      "Варіант №02 — Набір із трьох\nТекст",
      "Варіант №2 — \nТекст",
    ]) {
      expect(moderationVariantIndex(rationale, variants)).toBeNull();
    }
  });

  it("returns null for an empty variant list", () => {
    expect(moderationVariantIndex("Варіант №1 — Мала\nТекст", [])).toBeNull();
  });
});

describe("checkModerationRationale", () => {
  const target = { index: 1, label: "Набір із трьох" };

  it("rejects whitespace-only text without composing anything", () => {
    expect(
      checkModerationRationale({
        text: " \n\t ",
        required: true,
        target,
        maxLength: RATIONALE_MAX,
      }),
    ).toEqual({
      ok: false,
      reason: "empty",
      message: "Напишіть пояснення для майстра.",
    });
  });

  it("accepts exactly the shared limit including the header", () => {
    const room = RATIONALE_MAX - moderationVariantPrefixLength(target);
    const result = checkModerationRationale({
      text: "я".repeat(room),
      required: true,
      target,
      maxLength: RATIONALE_MAX,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rationale).toHaveLength(RATIONALE_MAX);
  });

  it("rejects one character over the shared limit", () => {
    const room = RATIONALE_MAX - moderationVariantPrefixLength(target);
    const result = checkModerationRationale({
      text: "я".repeat(room + 1),
      required: true,
      target,
      maxLength: RATIONALE_MAX,
    });
    expect(result).toMatchObject({ ok: false, reason: "too_long" });
    if (!result.ok) expect(result.message).toContain("на 1.");
  });

  it("gives a general note the whole limit", () => {
    expect(moderationVariantPrefixLength(null)).toBe(0);
    expect(
      checkModerationRationale({
        text: "я".repeat(RATIONALE_MAX),
        required: true,
        target: null,
        maxLength: RATIONALE_MAX,
      }).ok,
    ).toBe(true);
  });
});
