import { afterEach, describe, expect, it, vi } from "vitest";

import { focusFirstInvalidField } from "../src/lib/form-validation-scroll";

const FIELD_ORDER = [
  { field: "name", id: "artisan-name" },
  { field: "email", id: "artisan:email" },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("focusFirstInvalidField", () => {
  it("scrolls and focuses only the first invalid field in visual order", () => {
    const first = { scrollIntoView: vi.fn(), focus: vi.fn() };
    const later = { scrollIntoView: vi.fn(), focus: vi.fn() };
    const querySelector = vi.fn((selector: string) =>
      selector === "#artisan-name" ? first : later,
    );
    const form = { querySelector } as unknown as HTMLFormElement;
    const getElementById = vi.fn();
    vi.stubGlobal("CSS", { escape: (id: string) => id });
    vi.stubGlobal("document", { getElementById });

    focusFirstInvalidField(
      form,
      { email: "Invalid email", name: "Invalid name" },
      FIELD_ORDER,
    );

    expect(querySelector).toHaveBeenCalledExactlyOnceWith("#artisan-name");
    expect(getElementById).not.toHaveBeenCalled();
    expect(first.scrollIntoView).toHaveBeenCalledExactlyOnceWith({
      behavior: "smooth",
      block: "center",
    });
    expect(first.focus).toHaveBeenCalledExactlyOnceWith({
      preventScroll: true,
    });
    expect(later.scrollIntoView).not.toHaveBeenCalled();
    expect(later.focus).not.toHaveBeenCalled();
  });

  it("focuses without scrolling when CSS.escape and scrollIntoView are unavailable", () => {
    const focus = vi.fn();
    const querySelector = vi.fn();
    const form = { querySelector } as unknown as HTMLFormElement;
    const getElementById = vi.fn().mockReturnValue({ focus });
    vi.stubGlobal("CSS", undefined);
    vi.stubGlobal("document", { getElementById });

    focusFirstInvalidField(form, { email: "Invalid email" }, FIELD_ORDER);

    expect(querySelector).not.toHaveBeenCalled();
    expect(getElementById).toHaveBeenCalledExactlyOnceWith("artisan:email");
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });

  it("does nothing when the invalid control cannot be found", () => {
    const querySelector = vi.fn().mockReturnValue(null);
    const form = { querySelector } as unknown as HTMLFormElement;
    const getElementById = vi.fn().mockReturnValue(null);
    vi.stubGlobal("CSS", { escape: () => "artisan\\:email" });
    vi.stubGlobal("document", { getElementById });

    expect(() =>
      focusFirstInvalidField(form, { email: "Invalid email" }, FIELD_ORDER),
    ).not.toThrow();
    expect(querySelector).toHaveBeenCalledExactlyOnceWith("#artisan\\:email");
    expect(getElementById).toHaveBeenCalledExactlyOnceWith("artisan:email");
  });

  it("retries focus without options if the browser rejects them", () => {
    const focus = vi.fn().mockImplementationOnce(() => {
      throw new TypeError("Focus options unavailable");
    });
    const querySelector = vi.fn().mockReturnValue({ focus });
    const form = { querySelector } as unknown as HTMLFormElement;
    vi.stubGlobal("CSS", { escape: (id: string) => id });

    focusFirstInvalidField(form, { name: "Invalid name" }, FIELD_ORDER);

    expect(focus).toHaveBeenNthCalledWith(1, { preventScroll: true });
    expect(focus).toHaveBeenNthCalledWith(2);
  });
});
