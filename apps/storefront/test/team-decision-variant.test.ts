import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TeamDecisionDialog } from "@/components/team-decision-dialog";
import { RationaleText } from "@/components/team-listings-panel";
import { RATIONALE_MAX } from "@/schema/team-portal";

// Components use the classic JSX runtime under Vitest, as in other tests.
beforeEach(() => {
  vi.stubGlobal("React", React);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function renderDialog(variants?: readonly { label: string }[]) {
  return renderToStaticMarkup(
    React.createElement(TeamDecisionDialog, {
      title: "Повернути на доопрацювання?",
      confirmLabel: "Повернути майстру",
      danger: false,
      busy: false,
      error: null,
      field: {
        label: "Майстер побачить цей текст",
        hint: "Обов’язково. Напишіть, що саме виправити.",
        maxLength: RATIONALE_MAX,
        required: true,
        initialValue: "",
      },
      variants,
      onConfirm: () => undefined,
      onCancel: () => undefined,
      children: React.createElement("p", null, "Позиція"),
    }),
  );
}

describe("TeamDecisionDialog variant choice", () => {
  it("offers an optional choice with a general note selected by default", () => {
    const markup = renderDialog([{ label: "Мала" }, { label: "Набір" }]);
    expect(markup).toContain("До якого варіанта?");
    expect(markup).toMatch(
      /<option value="" selected="">Загальна примітка до позиції<\/option>/,
    );
    expect(markup).toContain('<option value="0">1. Мала</option>');
    expect(markup).toContain('<option value="1">2. Набір</option>');
    expect(markup).toContain(`maxLength="${RATIONALE_MAX}"`);
  });

  it("shows no choice without variants", () => {
    expect(renderDialog()).not.toContain("До якого варіанта?");
    expect(renderDialog([])).not.toContain("До якого варіанта?");
  });
});

describe("RationaleText", () => {
  it("splits a variant header from the explanation", () => {
    const markup = renderToStaticMarkup(
      React.createElement(RationaleText, {
        rationale: "Варіант №2 — Набір\nУточніть склад.",
      }),
    );
    expect(markup).toBe(
      '<p class="team-card__text"><strong>Варіант №2 — Набір</strong><br/>Уточніть склад.</p>',
    );
  });

  it("renders a general note as plain text", () => {
    const markup = renderToStaticMarkup(
      React.createElement(RationaleText, { rationale: "Додайте фото." }),
    );
    expect(markup).toBe('<p class="team-card__text">Додайте фото.</p>');
  });
});
