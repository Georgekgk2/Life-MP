import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "../app/showcase/api/assistant/route";
import { ChatBotWidget } from "../src/components/chat-bot-widget";
import { isPublicAiAssistantEnabled } from "../src/showcase/server";

// ChatBotWidget keeps `isOpen` in its first useState call. Forcing that
// first call to `true` lets renderToStaticMarkup capture the full dialog
// markup (badge, pills, form) without a DOM renderer. The counter is reset
// before every widget render below.
const reactState = vi.hoisted(() => ({ calls: 0 }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const useState = (initial?: unknown) => {
    reactState.calls += 1;
    if (reactState.calls === 1) {
      return [true, () => undefined];
    }
    return actual.useState(initial as never);
  };
  return { ...actual, useState } as unknown as typeof actual;
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

const BASE = "http://localhost:3100";
const ENDPOINT = `${BASE}/showcase/api/assistant`;

function jsonResponse(
  body: unknown,
  status = 200,
  headers?: HeadersInit,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function stubFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) =>
      handler(String(input), init),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function postRequest(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("isPublicAiAssistantEnabled", () => {
  it("is true only for the exact string 'true'", () => {
    expect(
      isPublicAiAssistantEnabled({ PUBLIC_AI_ASSISTANT_ENABLED: "true" }),
    ).toBe(true);
  });

  it("is false for anything else", () => {
    for (const value of ["false", "TRUE", "1", "", " true"]) {
      expect(
        isPublicAiAssistantEnabled({ PUBLIC_AI_ASSISTANT_ENABLED: value }),
      ).toBe(false);
    }
    expect(isPublicAiAssistantEnabled({})).toBe(false);
    expect(
      isPublicAiAssistantEnabled({ PUBLIC_AI_ASSISTANT_ENABLED: undefined }),
    ).toBe(false);
  });
});

describe("POST /api/marketplace-assistant (public AI BFF)", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIC_AI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("MEDUSA_BACKEND_URL", "http://commerce.test");
  });

  it("returns sanitized 503 when the assistant is disabled, without calling commerce", async () => {
    vi.stubEnv("PUBLIC_AI_ASSISTANT_ENABLED", "false");
    const fetchMock = stubFetch(() =>
      jsonResponse({ reply: "secret", suggestions: [] }),
    );

    const response = await POST(postRequest({ message: "Як замовити?" }));

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      code: "ai_unavailable",
      message: "ШІ-помічник зараз недоступний.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects cross-site requests with 403 before calling commerce", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ reply: "secret", suggestions: [] }),
    );

    const response = await POST(
      postRequest(
        { message: "Як замовити?" },
        { "sec-fetch-site": "cross-site" },
      ),
    );

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON and invalid payloads with 400", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ reply: "secret", suggestions: [] }),
    );

    const invalidBodies: unknown[] = [
      "{not json",
      { message: "   " },
      { message: "x".repeat(501) },
      { message: "Як замовити?", unexpected: true },
      {
        message: "Як замовити?",
        history: [
          { role: "user", text: "1" },
          { role: "assistant", text: "2" },
          { role: "user", text: "3" },
          { role: "assistant", text: "4" },
          { role: "user", text: "5" },
        ],
      },
      {
        message: "Як замовити?",
        history: [{ role: "system", text: "hi" }],
      },
      { message: "Як замовити?", website: "w".repeat(501) },
      { message: "x".repeat(9000) },
    ];

    for (const body of invalidBodies) {
      const response = await POST(postRequest(body));
      expect(response.status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards a validated request and returns validated reply + suggestions with no-store", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({
        reply: "Ось що знайшлося в каталозі:",
        suggestions: [
          {
            id: "lst_1",
            title: "Глиняний глечик",
            category_slug: "ceramics",
            listing_type: "product",
            price_uah: 450,
          },
          {
            id: "lst_2",
            title: "Урок гончарства",
            category_slug: "lessons",
            listing_type: "bogus",
            price_uah: "free",
          },
        ],
        upstream_secret: "must-not-leak",
      }),
    );

    const response = await POST(
      postRequest(
        {
          message: "  Як замовити глечик?  ",
          history: [
            { role: "user", text: "Привіт" },
            { role: "assistant", text: "Вітаю!" },
          ],
          website: "",
        },
        {
          "cf-connecting-ip": "203.0.113.7",
          "x-forwarded-for": "198.51.100.3",
        },
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = await response.json();
    expect(body).toEqual({
      reply: "Ось що знайшлося в каталозі:",
      suggestions: [
        {
          id: "lst_1",
          title: "Глиняний глечик",
          category_slug: "ceramics",
          listing_type: "product",
          price_uah: 450,
        },
        {
          id: "lst_2",
          title: "Урок гончарства",
          category_slug: "lessons",
          listing_type: "service",
          price_uah: null,
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain("must-not-leak");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://commerce.test/public/marketplace-assistant");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "Content-Type": "application/json",
      "cf-connecting-ip": "203.0.113.7",
      "x-forwarded-for": "198.51.100.3",
    });
    expect(JSON.parse(String(init.body))).toEqual({
      message: "Як замовити глечик?",
      history: [
        { role: "user", text: "Привіт" },
        { role: "assistant", text: "Вітаю!" },
      ],
      website: "",
    });
  });

  it("returns sanitized 429 preserving a numeric Retry-After and stripping upstream text", async () => {
    stubFetch(() =>
      jsonResponse(
        { code: "upstream_secret", message: "slow down, secret detail" },
        429,
        { "Retry-After": "42" },
      ),
    );

    const response = await POST(postRequest({ message: "Як замовити?" }));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("42");
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      code: "rate_limited",
      message: "Забагато запитів. Спробуйте через кілька хвилин.",
    });
    expect(text).not.toContain("secret");

    stubFetch(() => jsonResponse({ message: "secret" }, 429));
    const noRetry = await POST(postRequest({ message: "Як замовити?" }));
    expect(noRetry.status).toBe(429);
    expect(noRetry.headers.get("Retry-After")).toBeNull();
  });

  it("returns 504 when the upstream times out (fetch rejects)", async () => {
    stubFetch(() => {
      throw new Error("The operation was aborted due to timeout");
    });

    const response = await POST(postRequest({ message: "Як замовити?" }));

    expect(response.status).toBe(504);
    await expect(response.json()).resolves.toMatchObject({
      code: "gateway_timeout",
    });
  });

  it("returns 502 for invalid upstream payloads without leaking upstream details", async () => {
    stubFetch(() => jsonResponse({ reply: "", suggestions: [] }));
    const emptyReply = await POST(postRequest({ message: "Як замовити?" }));
    expect(emptyReply.status).toBe(502);

    stubFetch(
      () =>
        new Response("upstream-secret-not-json", {
          status: 200,
          headers: { "Content-Type": "text/plain" },
        }),
    );
    const notJson = await POST(postRequest({ message: "Як замовити?" }));
    expect(notJson.status).toBe(502);
    const text = await notJson.text();
    expect(text).not.toContain("upstream-secret");

    stubFetch(() => jsonResponse({ reply: "x".repeat(1201), suggestions: [] }));
    const tooLong = await POST(postRequest({ message: "Як замовити?" }));
    expect(tooLong.status).toBe(502);
  });

  it("sanitizes upstream 503 and other failures to 503/502 without leaking the body", async () => {
    stubFetch(() =>
      jsonResponse({ code: "upstream_secret", message: "secret 503" }, 503),
    );
    const unavailable = await POST(postRequest({ message: "Як замовити?" }));
    expect(unavailable.status).toBe(503);
    const unavailableBody = await unavailable.json();
    expect(unavailableBody).toEqual({
      code: "ai_unavailable",
      message: "ШІ-помічник зараз недоступний.",
    });

    stubFetch(() =>
      jsonResponse({ code: "upstream_secret", message: "secret 500" }, 500),
    );
    const failed = await POST(postRequest({ message: "Як замовити?" }));
    expect(failed.status).toBe(502);
    expect(JSON.stringify(await failed.json())).not.toContain("secret");
  });
});

describe("ChatBotWidget SSR markup", () => {
  beforeEach(() => {
    // Vitest transforms JSX with the classic runtime, so the widget's JSX
    // resolves `React` from the global scope (same trick as in
    // privacy-page.test.tsx).
    vi.stubGlobal("React", React);
  });

  function renderWidget(props: { aiEnabled?: boolean } | null) {
    reactState.calls = 0;
    return renderToStaticMarkup(React.createElement(ChatBotWidget, props));
  }

  it("keeps the static demo FAQ («Демо-довідка») verbatim when aiEnabled={false}", () => {
    const markup = renderWidget({ aiEnabled: false });

    expect(markup).toContain("Демо-довідка");
    expect(markup).toContain("Помічник вітрини");
    expect(markup).toContain("Демо-довідка");
    expect(markup).not.toContain("Без збору ПД");
    expect(markup).toContain("Часті питання:");
    expect(markup).toContain("Як працює демо?");
    expect(markup).not.toContain("ШІ-помічник · Бета");
    expect(markup).not.toContain("chatbot-ai-form");
  });

  it("defaults to the demo FAQ when no props are passed", () => {
    const markup = renderWidget(null);

    expect(markup).toContain("Демо-довідка");
    expect(markup).not.toContain("ШІ-помічник · Бета");
  });

  it("renders the AI beta dialog without crashing when aiEnabled={true}", () => {
    const markup = renderWidget({ aiEnabled: true });

    expect(markup).toContain("ШІ-помічник · Бета");
    expect(markup).toContain(
      "Бета: ШІ-помічник працює на відкритих моделях і може помилятися — перевіряйте ціну та умови на сторінці позиції. Контакти тут не надаються. Провайдер моделі може зберігати запитання й навчати на них ШІ, тому не пишіть сюди особисті дані.",
    );
    for (const question of [
      "Як замовити в бета-версії?",
      "Як зв’язатися з майстром?",
      "Як перевірити статус звернення?",
      "Які послуги є в каталозі?",
    ]) {
      expect(markup).toContain(question);
    }
    expect(markup).toContain('name="website"');
    expect(markup).toMatch(/maxlength="500"/i);
    expect(markup).toContain("Напишіть запитання");
    expect(markup).toContain("Надіслати");
    // One suggestion set only: the AI starter questions above. The static
    // static FAQ pills belong to demo mode (see UX audit F5/F6).
    expect(markup).not.toContain("Часті питання:");
    expect(markup).not.toContain("Як працює демо?");
    expect(markup).not.toContain("Демо-довідка");
  });
});
