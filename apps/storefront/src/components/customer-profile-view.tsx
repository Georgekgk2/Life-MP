"use client";

import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { useProfile } from "@/context/profile-context";
import { useSaved } from "@/context/saved-context";
import { formatHryvnia } from "@/formatters";
import {
  createCustomerAddress,
  CustomerApiError,
  deleteCustomerAddress,
  fetchCustomerAddresses,
  fetchCustomerInquiries,
  fetchCustomerInquiry,
  fetchCustomerMe,
  isCookieInquiryThread,
  logoutCustomer,
  postCustomerInquiryMessage,
  updateCustomerAddress,
  updateCustomerMe,
  type BuyerInquiryMessageDto,
  type CustomerDto,
  type CustomerInquirySummaryDto,
} from "@/lib/customer-api";
import {
  fetchBuyerInquiryThread,
  type BuyerInquiryThread,
  type InquiryStatus,
} from "@/lib/inquiry-api";
import { CustomerOrdersPanel } from "./customer-orders-panel";

type CustomerAddress = Awaited<
  ReturnType<typeof fetchCustomerAddresses>
>[number];

type AddressFormState = {
  first_name: string;
  last_name: string;
  company: string;
  address_1: string;
  address_2: string;
  city: string;
  province: string;
  postal_code: string;
  country_code: string;
  phone: string;
};

const EMPTY_ADDRESS_FORM: AddressFormState = {
  first_name: "",
  last_name: "",
  company: "",
  address_1: "",
  address_2: "",
  city: "",
  province: "",
  postal_code: "",
  country_code: "ua",
  phone: "",
};

const addressFormSchema = z.object({
  first_name: z
    .string()
    .trim()
    .max(100, "Ім’я занадто довге (максимум 100 символів)"),
  last_name: z
    .string()
    .trim()
    .max(100, "Прізвище занадто довге (максимум 100 символів)"),
  company: z
    .string()
    .trim()
    .max(200, "Назва компанії занадто довга (максимум 200 символів)"),
  address_1: z
    .string()
    .trim()
    .max(200, "Адреса занадто довга (максимум 200 символів)"),
  address_2: z
    .string()
    .trim()
    .max(200, "Адреса занадто довга (максимум 200 символів)"),
  city: z
    .string()
    .trim()
    .max(100, "Місто занадто довге (максимум 100 символів)"),
  province: z
    .string()
    .trim()
    .max(100, "Область занадто довга (максимум 100 символів)"),
  postal_code: z
    .string()
    .trim()
    .max(20, "Поштовий індекс занадто довгий (максимум 20 символів)"),
  country_code: z
    .string()
    .trim()
    .toLowerCase()
    .max(2, "Код країни має містити 2 символи"),
  phone: z
    .string()
    .trim()
    .max(32, "Номер телефону занадто довгий (максимум 32 символи)"),
});

type AddressFormErrors = Partial<Record<keyof AddressFormState, string>>;

type TabId =
  "details" | "orders" | "saved" | "inquiries" | "workshops" | "notifications";

function displayNameOf(customer: CustomerDto): string {
  const full = [customer.first_name, customer.last_name]
    .filter(Boolean)
    .join(" ")
    .trim();
  return full || customer.email;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function isUnauthorizedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { status?: unknown; code?: unknown };
  return (
    record.status === 401 ||
    record.status === 403 ||
    record.code === "unauthorized"
  );
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function formatInquiryDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Дата недоступна"
    : new Intl.DateTimeFormat("uk-UA", { dateStyle: "medium" }).format(date);
}

const inquiryStatusLabels: Readonly<Record<InquiryStatus, string>> = {
  new: "Нове",
  in_progress: "У роботі",
  completed: "Завершено",
  archived: "Архівовано",
};

type InquiriesState =
  | { kind: "loading" }
  | {
      kind: "ready";
      inquiries: CustomerInquirySummaryDto[];
      next_cursor: string | null;
    }
  | { kind: "error"; message: string };

type InquiryDetailState =
  | { kind: "loading"; id: string }
  | {
      kind: "ready";
      id: string;
      thread: BuyerInquiryThread;
      messages: BuyerInquiryMessageDto[];
    }
  | { kind: "error"; id: string; message: string };

function CustomerInquiriesPanel() {
  const [state, setState] = useState<InquiriesState>({ kind: "loading" });
  const [listAttempt, setListAttempt] = useState(0);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  // Id of the single buyer-cookie thread (token flow on /inquiry), fetched
  // once when this panel mounts and then cached for the panel's lifetime.
  // `undefined` = not resolved yet, `null` = no cookie thread available.
  const [cookieThreadId, setCookieThreadId] = useState<
    string | null | undefined
  >(undefined);
  const [detail, setDetail] = useState<InquiryDetailState | null>(null);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [composerText, setComposerText] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Resolve the buyer-cookie thread once (cached in state for the panel
  // lifetime) so the completed-thread review CTA can be offered only when
  // the selected account thread IS the cookie thread. A missing/expired
  // cookie thread is not an error here — it just means no match.
  useEffect(() => {
    let active = true;
    void fetchBuyerInquiryThread()
      .then((thread) => {
        if (active) setCookieThreadId(thread.id);
      })
      .catch(() => {
        if (active) setCookieThreadId(null);
      });
    return () => {
      active = false;
    };
  }, []);

  // Primary source is the account-scoped inquiry list. Deliberately no
  // fallback to the single token-cookie thread on list errors: that thread
  // belongs to whichever dialogue the visitor once opened from an e-mail
  // link, so silently showing it when the account list fails would mix up
  // ownership. Errors get a retry instead. The token flow on /inquiry
  // (including reviews for completed threads) is linked from the detail
  // footer only when the selected thread is that cookie thread.
  useEffect(() => {
    let active = true;
    void fetchCustomerInquiries()
      .then(({ inquiries, next_cursor }) => {
        if (active) setState({ kind: "ready", inquiries, next_cursor });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setState({
          kind: "error",
          message: errorText(
            error,
            "Не вдалося завантажити звернення. Спробуйте ще раз за хвилину.",
          ),
        });
      });
    return () => {
      active = false;
    };
  }, [listAttempt]);

  const selectedId = detail?.id ?? null;

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setDetail((current) =>
      current?.id === selectedId && current.kind === "ready"
        ? current
        : { kind: "loading", id: selectedId },
    );
    void fetchCustomerInquiry(selectedId)
      .then(({ thread, messages }) => {
        if (active) {
          setDetail({ kind: "ready", id: selectedId, thread, messages });
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setDetail({
          kind: "error",
          id: selectedId,
          message: errorText(
            error,
            "Не вдалося завантажити діалог. Спробуйте ще раз за хвилину.",
          ),
        });
      });
    return () => {
      active = false;
    };
  }, [selectedId, detailAttempt]);

  // Load-more appends one page at `cursor`. A failure keeps the already
  // loaded threads rendered and only surfaces an inline error whose retry
  // re-attempts the SAME next page (same cursor) — never a page-1 refetch.
  const handleLoadMore = useCallback(
    (cursor: string) => {
      if (isLoadingMore) return;
      setIsLoadingMore(true);
      setLoadMoreError(null);
      void fetchCustomerInquiries({ cursor })
        .then((page) => {
          setState((current) =>
            current.kind === "ready"
              ? {
                  kind: "ready",
                  inquiries: [...current.inquiries, ...page.inquiries],
                  next_cursor: page.next_cursor,
                }
              : current,
          );
          setLoadMoreError(null);
        })
        .catch((error: unknown) => {
          setLoadMoreError(
            errorText(
              error,
              "Не вдалося завантажити ще звернення. Спробуйте ще раз за хвилину.",
            ),
          );
        })
        .finally(() => setIsLoadingMore(false));
    },
    [isLoadingMore],
  );

  const heading = (
    <>
      <h3 style={{ fontSize: "1.2rem", margin: 0 }}>
        Ваші звернення до майстрів
      </h3>
      <p style={{ color: "var(--color-ink-muted)", fontSize: "0.9rem" }}>
        Тут зібрано всі діалоги, які ви почали з картки виробу чи послуги.
        Натисніть на звернення, щоб відкрити діалог і написати майстру.
      </p>
    </>
  );

  const shell = (children: ReactNode) => (
    <section
      aria-labelledby="customer-inquiries-title"
      style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}
    >
      <div id="customer-inquiries-title">{heading}</div>
      {children}
    </section>
  );

  if (state.kind === "loading") {
    return shell(
      <div className="card" style={{ padding: "2rem", textAlign: "center" }}>
        <p>Завантаження звернень…</p>
      </div>,
    );
  }

  if (state.kind === "error") {
    return shell(
      <div className="notice" role="status">
        <p>{state.message}</p>
        <button
          type="button"
          className="button button--secondary button--sm"
          onClick={() => {
            setState({ kind: "loading" });
            setListAttempt((current) => current + 1);
          }}
        >
          Спробувати ще раз
        </button>
      </div>,
    );
  }

  const { inquiries, next_cursor: nextCursor } = state;

  if (detail) {
    const isArchived =
      detail.kind === "ready" && detail.thread.status === "archived";
    return shell(
      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        <button
          type="button"
          className="button button--secondary button--sm"
          style={{ alignSelf: "flex-start" }}
          onClick={() => {
            setDetail(null);
            setComposerText("");
            setSendError(null);
          }}
        >
          ← Усі звернення
        </button>
        {detail.kind === "loading" ? (
          <div
            className="card"
            style={{ padding: "2rem", textAlign: "center" }}
          >
            <p>Завантаження діалогу…</p>
          </div>
        ) : detail.kind === "error" ? (
          <div className="notice" role="status">
            <p>{detail.message}</p>
            <button
              type="button"
              className="button button--secondary button--sm"
              onClick={() => setDetailAttempt((current) => current + 1)}
            >
              Спробувати ще раз
            </button>
          </div>
        ) : (
          <article className="card" style={{ padding: "1.25rem" }}>
            <h4 style={{ margin: "0 0 0.25rem" }}>
              {detail.thread.listing_title || "Звернення майстру"}
            </h4>
            <p style={{ color: "var(--color-ink-muted)", margin: "0 0 1rem" }}>
              {detail.thread.vendor_name
                ? `${detail.thread.vendor_name} · `
                : ""}
              {inquiryStatusLabels[detail.thread.status]}
              {detail.thread.quote_label ||
              detail.thread.quote_price_uah != null
                ? ` · ${[
                    detail.thread.quote_label,
                    detail.thread.quote_price_uah != null
                      ? formatHryvnia(detail.thread.quote_price_uah)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}`
                : ""}
            </p>
            {detail.messages.length === 0 ? (
              <p style={{ color: "var(--color-ink-muted)" }}>
                Повідомлень у діалозі поки немає.
              </p>
            ) : (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.75rem",
                }}
              >
                {detail.messages.map((message) => (
                  <div key={message.id}>
                    <p style={{ margin: 0 }}>
                      <strong>
                        {message.sender === "buyer" ? "Ви" : "Майстер"}:
                      </strong>{" "}
                      {message.body}
                    </p>
                    <p
                      style={{
                        color: "var(--color-ink-muted)",
                        margin: "0.15rem 0 0",
                        fontSize: "0.85rem",
                      }}
                    >
                      {formatInquiryDate(message.created_at)}
                    </p>
                  </div>
                ))}
              </div>
            )}
            {isArchived ? (
              <p
                role="status"
                style={{ color: "var(--color-ink-muted)", margin: "1rem 0 0" }}
              >
                Діалог архівовано — нові повідомлення недоступні.
              </p>
            ) : (
              <form
                aria-label="Написати майстру"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.75rem",
                  marginTop: "1.25rem",
                }}
                onSubmit={(event: FormEvent<HTMLFormElement>) => {
                  event.preventDefault();
                  const text = composerText.trim();
                  if (!text || isSending) return;
                  setIsSending(true);
                  setSendError(null);
                  void postCustomerInquiryMessage(detail.id, text)
                    .then(({ message, thread_status }) => {
                      setDetail((current) =>
                        current?.kind === "ready" && current.id === detail.id
                          ? {
                              ...current,
                              messages: [...current.messages, message],
                              thread: {
                                ...current.thread,
                                status:
                                  thread_status === "archived" ||
                                  thread_status === "completed" ||
                                  thread_status === "in_progress" ||
                                  thread_status === "new"
                                    ? thread_status
                                    : current.thread.status,
                                last_message_at: message.created_at,
                              },
                            }
                          : current,
                      );
                      setComposerText("");
                      // Keep the list preview/unread fresh behind the detail.
                      void fetchCustomerInquiries()
                        .then((fresh) => {
                          setLoadMoreError(null);
                          setState({
                            kind: "ready",
                            inquiries: fresh.inquiries,
                            next_cursor: fresh.next_cursor,
                          });
                        })
                        .catch(() => undefined);
                    })
                    .catch((error: unknown) => {
                      setSendError(
                        error instanceof CustomerApiError &&
                          error.code === "inquiry_closed"
                          ? "Діалог архівовано — нові повідомлення недоступні."
                          : errorText(
                              error,
                              "Не вдалося надіслати повідомлення. Спробуйте ще раз за хвилину.",
                            ),
                      );
                      if (
                        error instanceof CustomerApiError &&
                        error.code === "inquiry_closed"
                      ) {
                        setDetailAttempt((current) => current + 1);
                      }
                    })
                    .finally(() => setIsSending(false));
                }}
              >
                <div className="form-group">
                  <label
                    htmlFor="customer-inquiry-message"
                    style={{
                      display: "block",
                      fontWeight: "600",
                      marginBottom: "0.35rem",
                      fontSize: "0.9rem",
                    }}
                  >
                    Нове повідомлення
                  </label>
                  <textarea
                    id="customer-inquiry-message"
                    className="artisan-cabinet__control"
                    rows={3}
                    maxLength={2000}
                    value={composerText}
                    onChange={(event) => setComposerText(event.target.value)}
                  />
                </div>
                {sendError ? (
                  <div className="notice notice--warning" role="alert">
                    <p>{sendError}</p>
                  </div>
                ) : null}
                <div>
                  <button
                    type="submit"
                    className="button button--primary button--sm"
                    disabled={isSending || !composerText.trim()}
                    aria-busy={isSending || undefined}
                  >
                    {isSending ? "Надсилаємо…" : "Надіслати"}
                  </button>
                </div>
              </form>
            )}
            {detail.thread.status === "completed" ? (
              <div style={{ marginTop: "1rem" }}>
                {isCookieInquiryThread(cookieThreadId, detail.id) ? (
                  <Link
                    href="/inquiry"
                    className="button button--secondary button--sm"
                  >
                    Залишити відгук
                  </Link>
                ) : (
                  <p
                    role="status"
                    style={{
                      color: "var(--color-ink-muted)",
                      margin: 0,
                      fontSize: "0.9rem",
                    }}
                  >
                    Відгук можна залишити в діалозі, відкритому за посиланням із
                    листа.
                  </p>
                )}
              </div>
            ) : null}
          </article>
        )}
      </div>,
    );
  }

  if (inquiries.length === 0) {
    return shell(
      <div className="card" style={{ padding: "2.5rem", textAlign: "center" }}>
        <p
          style={{
            fontSize: "1.1rem",
            color: "var(--color-ink-muted)",
            marginBottom: "1rem",
          }}
        >
          Звернень поки немає. Відкрийте картку виробу чи послуги в каталозі,
          натисніть «Написати майстру» та надішліть перше повідомлення — діалог
          з’явиться тут.
        </p>
        <Link href="/catalog" className="button button--primary">
          Перейти до каталогу
        </Link>
      </div>,
    );
  }

  return shell(
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {inquiries.map((inquiry) => (
        <article
          key={inquiry.id}
          className="card"
          style={{ padding: "1.25rem" }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: "1rem",
              flexWrap: "wrap",
              alignItems: "baseline",
            }}
          >
            <div>
              <h4 style={{ margin: 0 }}>
                <button
                  type="button"
                  onClick={() => {
                    setComposerText("");
                    setSendError(null);
                    setDetail({ kind: "loading", id: inquiry.id });
                  }}
                  style={{
                    background: "none",
                    border: 0,
                    padding: 0,
                    cursor: "pointer",
                    font: "inherit",
                    color: "inherit",
                    textAlign: "left",
                  }}
                >
                  {inquiry.listing_title || "Звернення майстру"}
                </button>
              </h4>
              <p
                style={{
                  color: "var(--color-ink-muted)",
                  margin: "0.25rem 0 0",
                }}
              >
                {inquiry.vendor_name ? `${inquiry.vendor_name} · ` : ""}
                {inquiryStatusLabels[inquiry.status]}
                {inquiry.quote_label || inquiry.quote_price_uah != null
                  ? ` · ${[
                      inquiry.quote_label,
                      inquiry.quote_price_uah != null
                        ? formatHryvnia(inquiry.quote_price_uah)
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}`
                  : ""}
              </p>
            </div>
            <p style={{ color: "var(--color-ink-muted)", margin: 0 }}>
              {formatInquiryDate(inquiry.last_message_at || inquiry.created_at)}
              {inquiry.unread_count > 0 ? (
                <span
                  className="badge"
                  aria-label={`Непрочитаних повідомлень: ${inquiry.unread_count}`}
                  style={{ marginLeft: "0.5rem" }}
                >
                  {inquiry.unread_count}
                </span>
              ) : null}
            </p>
          </div>
          {inquiry.latest_message_preview ? (
            <p style={{ margin: "0.75rem 0 0" }}>
              {inquiry.latest_message_preview}
            </p>
          ) : null}
          <div style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="button button--primary button--sm"
              aria-label={`Відкрити діалог: ${inquiry.listing_title || "Звернення майстру"}`}
              onClick={() => {
                setComposerText("");
                setSendError(null);
                setDetail({ kind: "loading", id: inquiry.id });
              }}
            >
              Відкрити діалог
            </button>
          </div>
        </article>
      ))}
      {loadMoreError ? (
        <div className="notice" role="alert">
          <p>{loadMoreError}</p>
          {nextCursor ? (
            <button
              type="button"
              className="button button--secondary button--sm"
              disabled={isLoadingMore}
              aria-busy={isLoadingMore || undefined}
              onClick={() => handleLoadMore(nextCursor)}
            >
              {isLoadingMore ? "Завантажуємо…" : "Спробувати ще раз"}
            </button>
          ) : null}
        </div>
      ) : nextCursor ? (
        <div>
          <button
            type="button"
            className="button button--secondary button--sm"
            disabled={isLoadingMore}
            aria-busy={isLoadingMore || undefined}
            onClick={() => handleLoadMore(nextCursor)}
          >
            {isLoadingMore ? "Завантажуємо…" : "Завантажити ще"}
          </button>
        </div>
      ) : null}
    </div>,
  );
}

function addressLine(address: CustomerAddress): string {
  const parts = [
    [address.first_name, address.last_name].filter(Boolean).join(" "),
    address.company,
    address.address_1,
    address.address_2,
    address.postal_code,
    address.city,
    address.province,
  ].filter((part): part is string => Boolean(part && String(part).trim()));
  return parts.join(", ");
}

function addressToForm(address: CustomerAddress): AddressFormState {
  return {
    first_name: address.first_name ?? "",
    last_name: address.last_name ?? "",
    company: address.company ?? "",
    address_1: address.address_1 ?? "",
    address_2: address.address_2 ?? "",
    city: address.city ?? "",
    province: address.province ?? "",
    postal_code: address.postal_code ?? "",
    country_code: address.country_code ?? "ua",
    phone: address.phone ?? "",
  };
}

type GateState =
  | { kind: "loading" }
  | { kind: "ready"; customer: CustomerDto }
  | { kind: "error"; message: string };

export function CustomerProfileView() {
  const router = useRouter();
  const {
    notifications,
    favoriteWorkshops,
    toggleFavoriteWorkshop,
    updateNotifications,
    isHydrated,
  } = useProfile();
  const { savedItems, removeItem, count: savedCount } = useSaved();

  const [gate, setGate] = useState<GateState>({ kind: "loading" });
  const [gateAttempt, setGateAttempt] = useState(0);
  const [customer, setCustomer] = useState<CustomerDto | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("details");

  const [editFirstName, setEditFirstName] = useState("");
  const [editLastName, setEditLastName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editCompanyName, setEditCompanyName] = useState("");
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(
    null,
  );
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const [addresses, setAddresses] = useState<readonly CustomerAddress[]>([]);
  const [addressesState, setAddressesState] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [addressError, setAddressError] = useState<string | null>(null);
  const [addressForm, setAddressForm] =
    useState<AddressFormState>(EMPTY_ADDRESS_FORM);
  const [addressErrors, setAddressErrors] = useState<AddressFormErrors>({});
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [confirmDeleteAddressId, setConfirmDeleteAddressId] = useState<
    string | null
  >(null);
  const [isSavingAddress, setIsSavingAddress] = useState(false);
  const [addressSuccessMessage, setAddressSuccessMessage] = useState<
    string | null
  >(null);

  const loadAddresses = useCallback(async () => {
    setAddressesState("loading");
    try {
      const list = await fetchCustomerAddresses();
      setAddresses(list);
      setAddressesState("ready");
      setAddressError(null);
    } catch (error) {
      setAddressesState("error");
      setAddressError(
        errorText(
          error,
          "Не вдалося завантажити адреси. Спробуйте ще раз за хвилину.",
        ),
      );
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchCustomerMe()
      .then((me: CustomerDto | null) => {
        if (!active) return;
        if (!me) {
          router.replace("/account/login");
          return;
        }
        setCustomer(me);
        setEditFirstName(me.first_name ?? "");
        setEditLastName(me.last_name ?? "");
        setEditPhone(me.phone ?? "");
        setEditCompanyName(me.company_name ?? "");
        setGate({ kind: "ready", customer: me });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isUnauthorizedError(error)) {
          router.replace("/account/login");
          return;
        }
        setGate({
          kind: "error",
          message: errorText(
            error,
            "Не вдалося завантажити кабінет покупця. Спробуйте оновити сторінку.",
          ),
        });
      });
    return () => {
      active = false;
    };
    // Re-run when the buyer retries from the error state.
  }, [gateAttempt]);

  useEffect(() => {
    if (gate.kind === "ready") void loadAddresses();
  }, [gate.kind, loadAddresses]);

  if (gate.kind === "loading" || !isHydrated) {
    return (
      <div className="card" style={{ padding: "2rem", textAlign: "center" }}>
        <p style={{ color: "var(--color-ink-muted)" }}>
          Завантаження особистого кабінету...
        </p>
      </div>
    );
  }

  if (gate.kind === "error" || !customer) {
    return (
      <div className="notice notice--warning" role="alert">
        <p>
          {gate.kind === "error"
            ? gate.message
            : "Не вдалося завантажити кабінет покупця."}
        </p>
        <p>
          <button
            type="button"
            className="button button--secondary button--sm"
            onClick={() => {
              setGate({ kind: "loading" });
              setGateAttempt((current) => current + 1);
            }}
          >
            Спробувати ще раз
          </button>{" "}
          <Link href="/account/login" className="text-link">
            Увійти в кабінет покупця
          </Link>
        </p>
      </div>
    );
  }

  const name = displayNameOf(customer);

  async function handleSaveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileError(null);
    setSaveSuccessMessage(null);
    setIsSavingProfile(true);
    try {
      const updated = await updateCustomerMe({
        first_name: emptyToNull(editFirstName),
        last_name: emptyToNull(editLastName),
        phone: emptyToNull(editPhone),
        company_name: emptyToNull(editCompanyName),
      });
      setCustomer(updated);
      setEditFirstName(updated.first_name ?? "");
      setEditLastName(updated.last_name ?? "");
      setEditPhone(updated.phone ?? "");
      setEditCompanyName(updated.company_name ?? "");
      setSaveSuccessMessage("Дані профілю успішно оновлено!");
      window.setTimeout(() => setSaveSuccessMessage(null), 3000);
    } catch (error) {
      setProfileError(
        errorText(
          error,
          "Не вдалося зберегти дані. Спробуйте ще раз за хвилину.",
        ),
      );
    } finally {
      setIsSavingProfile(false);
    }
  }

  async function handleLogout() {
    setIsLoggingOut(true);
    try {
      await logoutCustomer();
    } catch {
      // The session may already be gone; leaving the cabinet is still correct.
    } finally {
      router.push("/");
      router.refresh();
    }
  }

  function updateAddressField(field: keyof AddressFormState, value: string) {
    setAddressForm((current) => ({ ...current, [field]: value }));
    setAddressErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    setAddressSuccessMessage(null);
  }

  function startCreateAddress() {
    setEditingAddressId(null);
    setAddressForm(EMPTY_ADDRESS_FORM);
    setAddressErrors({});
    setAddressError(null);
    setAddressSuccessMessage(null);
  }

  function startEditAddress(address: CustomerAddress) {
    setEditingAddressId(address.id);
    setAddressForm(addressToForm(address));
    setAddressErrors({});
    setAddressError(null);
    setAddressSuccessMessage(null);
  }

  async function handleSaveAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAddressError(null);
    setAddressSuccessMessage(null);

    const parsed = addressFormSchema.safeParse(addressForm);
    if (!parsed.success) {
      const nextErrors: AddressFormErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof AddressFormState | undefined;
        if (field && !nextErrors[field]) nextErrors[field] = issue.message;
      }
      setAddressErrors(nextErrors);
      return;
    }

    const input = {
      first_name: emptyToNull(parsed.data.first_name),
      last_name: emptyToNull(parsed.data.last_name),
      company: emptyToNull(parsed.data.company),
      address_1: emptyToNull(parsed.data.address_1),
      address_2: emptyToNull(parsed.data.address_2),
      city: emptyToNull(parsed.data.city),
      province: emptyToNull(parsed.data.province),
      postal_code: emptyToNull(parsed.data.postal_code),
      country_code: emptyToNull(parsed.data.country_code),
      phone: emptyToNull(parsed.data.phone),
    };

    setIsSavingAddress(true);
    try {
      if (editingAddressId) {
        await updateCustomerAddress(editingAddressId, input);
      } else {
        await createCustomerAddress(input);
      }
      setEditingAddressId(null);
      setAddressForm(EMPTY_ADDRESS_FORM);
      setAddressSuccessMessage("Адресу збережено!");
      await loadAddresses();
    } catch (error) {
      setAddressError(
        errorText(
          error,
          "Не вдалося зберегти адресу. Спробуйте ще раз за хвилину.",
        ),
      );
    } finally {
      setIsSavingAddress(false);
    }
  }

  async function handleDeleteAddress(id: string) {
    setAddressError(null);
    try {
      await deleteCustomerAddress(id);
      setConfirmDeleteAddressId(null);
      if (editingAddressId === id) {
        setEditingAddressId(null);
        setAddressForm(EMPTY_ADDRESS_FORM);
      }
      setAddressSuccessMessage("Адресу видалено.");
      await loadAddresses();
    } catch (error) {
      setAddressError(
        errorText(
          error,
          "Не вдалося видалити адресу. Спробуйте ще раз за хвилину.",
        ),
      );
    }
  }

  const tabs: readonly { id: TabId; label: string }[] = [
    { id: "details", label: "⚙️ Профіль" },
    { id: "orders", label: "📦 Мої замовлення" },
    { id: "saved", label: `💖 Збережені вироби (${savedCount})` },
    { id: "inquiries", label: "✉️ Звернення" },
    {
      id: "workshops",
      label: `🌿 Улюблені майстерні (${favoriteWorkshops.length})`,
    },
    { id: "notifications", label: "🔔 Сповіщення" },
  ];

  const addressField = (
    field: keyof AddressFormState,
    label: string,
    options?: Readonly<{ required?: boolean; hint?: string; full?: boolean }>,
  ) => (
    <div
      className="form-group"
      style={options?.full ? { gridColumn: "1 / -1" } : undefined}
    >
      <label
        htmlFor={`customer-address-${field}`}
        style={{
          display: "block",
          fontWeight: "600",
          marginBottom: "0.35rem",
          fontSize: "0.9rem",
        }}
      >
        {label}{" "}
        {options?.required ? (
          <span className="artisan-cabinet__required">*</span>
        ) : null}
      </label>
      <input
        id={`customer-address-${field}`}
        type="text"
        value={addressForm[field]}
        onChange={(e) => updateAddressField(field, e.target.value)}
        className="artisan-cabinet__control"
        aria-invalid={addressErrors[field] ? "true" : undefined}
        aria-describedby={
          addressErrors[field]
            ? `customer-address-${field}-error`
            : options?.hint
              ? `customer-address-${field}-hint`
              : undefined
        }
      />
      {options?.hint ? (
        <p
          id={`customer-address-${field}-hint`}
          className="artisan-cabinet__hint"
        >
          {options.hint}
        </p>
      ) : null}
      {addressErrors[field] ? (
        <p
          id={`customer-address-${field}-error`}
          className="artisan-cabinet__field-error"
        >
          {addressErrors[field]}
        </p>
      ) : null}
    </div>
  );

  return (
    <div
      className="customer-profile-view"
      style={{ display: "flex", flexDirection: "column", gap: "2rem" }}
    >
      <div
        className="card"
        style={{
          padding: "1.75rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "1.25rem",
          background:
            "linear-gradient(135deg, var(--color-surface) 0%, var(--color-surface-muted) 100%)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "1.25rem" }}>
          <div
            style={{
              width: "4rem",
              height: "4rem",
              borderRadius: "9999px",
              backgroundColor: "var(--color-primary-quiet)",
              color: "var(--color-primary-strong)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "1.75rem",
              fontWeight: "700",
            }}
          >
            {name.charAt(0).toUpperCase()}
          </div>
          <div>
            <h2
              style={{
                fontSize: "1.35rem",
                margin: "0 0 0.25rem 0",
                color: "var(--color-ink)",
              }}
            >
              {name}
            </h2>
            <p
              style={{
                color: "var(--color-ink-muted)",
                fontSize: "0.9rem",
                margin: 0,
              }}
            >
              {customer.email}
            </p>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: "0.75rem",
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <span
            className="badge"
            style={{
              backgroundColor: "#e6f4ea",
              color: "#137333",
              padding: "0.4rem 0.8rem",
              fontSize: "0.85rem",
            }}
          >
            ✓ Кабінет покупця
          </span>
          <button
            type="button"
            className="button button--secondary button--sm"
            onClick={() => void handleLogout()}
            disabled={isLoggingOut}
            aria-busy={isLoggingOut || undefined}
          >
            {isLoggingOut ? "Виходимо..." : "Вийти"}
          </button>
        </div>
      </div>

      <div
        style={{
          display: "flex",
          gap: "0.75rem",
          borderBottom: "2px solid var(--color-border)",
          paddingBottom: "0.5rem",
          flexWrap: "wrap",
        }}
        role="tablist"
        aria-label="Розділи кабінету покупця"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`button ${activeTab === tab.id ? "button--primary" : "button--secondary"}`}
            style={{ padding: "0.6rem 1.25rem", fontSize: "0.95rem" }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "details" && (
        <div
          style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}
        >
          <form
            onSubmit={(e) => void handleSaveProfile(e)}
            className="card artisan-auth__form"
            style={{
              padding: "2rem",
              display: "flex",
              flexDirection: "column",
              gap: "1.25rem",
            }}
          >
            <div>
              <h3 style={{ fontSize: "1.2rem", marginBottom: "0.25rem" }}>
                Особисті дані
              </h3>
              <p
                style={{
                  color: "var(--color-ink-muted)",
                  fontSize: "0.9rem",
                  margin: 0,
                }}
              >
                Керуйте контактними даними для зручної взаємодії з платформою.
              </p>
            </div>

            {saveSuccessMessage ? (
              <aside className="notice notice--success" style={{ margin: 0 }}>
                <p>{saveSuccessMessage}</p>
              </aside>
            ) : null}
            {profileError ? (
              <div
                role="alert"
                className="notice notice--warning"
                style={{ margin: 0 }}
              >
                <p>{profileError}</p>
              </div>
            ) : null}

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))",
                gap: "1rem",
              }}
            >
              <div className="form-group">
                <label
                  htmlFor="customer-profile-first-name"
                  style={{
                    display: "block",
                    fontWeight: "600",
                    marginBottom: "0.35rem",
                    fontSize: "0.9rem",
                  }}
                >
                  Ім’я
                </label>
                <input
                  id="customer-profile-first-name"
                  type="text"
                  autoComplete="given-name"
                  maxLength={100}
                  value={editFirstName}
                  onChange={(e) => setEditFirstName(e.target.value)}
                  className="artisan-cabinet__control"
                />
              </div>
              <div className="form-group">
                <label
                  htmlFor="customer-profile-last-name"
                  style={{
                    display: "block",
                    fontWeight: "600",
                    marginBottom: "0.35rem",
                    fontSize: "0.9rem",
                  }}
                >
                  Прізвище
                </label>
                <input
                  id="customer-profile-last-name"
                  type="text"
                  autoComplete="family-name"
                  maxLength={100}
                  value={editLastName}
                  onChange={(e) => setEditLastName(e.target.value)}
                  className="artisan-cabinet__control"
                />
              </div>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))",
                gap: "1rem",
              }}
            >
              <div className="form-group">
                <label
                  htmlFor="customer-profile-email"
                  style={{
                    display: "block",
                    fontWeight: "600",
                    marginBottom: "0.35rem",
                    fontSize: "0.9rem",
                  }}
                >
                  Email
                </label>
                <input
                  id="customer-profile-email"
                  type="email"
                  value={customer.email}
                  readOnly
                  disabled
                  className="artisan-cabinet__control"
                  aria-describedby="customer-profile-email-hint"
                />
                <p
                  id="customer-profile-email-hint"
                  className="artisan-cabinet__hint"
                >
                  Електронну пошту не можна змінити в кабінеті.
                </p>
              </div>
              <div className="form-group">
                <label
                  htmlFor="customer-profile-phone"
                  style={{
                    display: "block",
                    fontWeight: "600",
                    marginBottom: "0.35rem",
                    fontSize: "0.9rem",
                  }}
                >
                  Телефон
                </label>
                <input
                  id="customer-profile-phone"
                  type="tel"
                  autoComplete="tel"
                  maxLength={32}
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="artisan-cabinet__control"
                />
              </div>
            </div>

            <div className="form-group">
              <label
                htmlFor="customer-profile-company"
                style={{
                  display: "block",
                  fontWeight: "600",
                  marginBottom: "0.35rem",
                  fontSize: "0.9rem",
                }}
              >
                Назва компанії (необов’язково)
              </label>
              <input
                id="customer-profile-company"
                type="text"
                autoComplete="organization"
                maxLength={200}
                value={editCompanyName}
                onChange={(e) => setEditCompanyName(e.target.value)}
                className="artisan-cabinet__control"
              />
            </div>

            <div style={{ marginTop: "0.5rem" }}>
              <button
                type="submit"
                className="button button--primary"
                disabled={isSavingProfile}
                aria-busy={isSavingProfile || undefined}
              >
                {isSavingProfile ? "Зберігаємо..." : "Зберегти зміни"}
              </button>
            </div>
          </form>

          <section
            className="card"
            style={{
              padding: "2rem",
              display: "flex",
              flexDirection: "column",
              gap: "1.25rem",
            }}
            aria-labelledby="customer-addresses-title"
          >
            <div>
              <h3
                id="customer-addresses-title"
                style={{ fontSize: "1.2rem", marginBottom: "0.25rem" }}
              >
                Адреси доставки
              </h3>
              <p
                style={{
                  color: "var(--color-ink-muted)",
                  fontSize: "0.9rem",
                  margin: 0,
                }}
              >
                Збережені адреси прискорюють оформлення замовлень у наступних
                покупках.
              </p>
            </div>

            {addressSuccessMessage ? (
              <aside className="notice notice--success" style={{ margin: 0 }}>
                <p>{addressSuccessMessage}</p>
              </aside>
            ) : null}
            {addressError ? (
              <div
                role="alert"
                className="notice notice--warning"
                style={{ margin: 0 }}
              >
                <p>{addressError}</p>
              </div>
            ) : null}

            {addressesState === "loading" ? (
              <p style={{ color: "var(--color-ink-muted)" }}>
                Завантаження адрес…
              </p>
            ) : addressesState === "ready" && addresses.length === 0 ? (
              <p style={{ color: "var(--color-ink-muted)" }}>
                Адрес доставки поки немає.
              </p>
            ) : addressesState === "ready" ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "1rem",
                }}
              >
                {addresses.map((address) => (
                  <div
                    key={address.id}
                    className="card"
                    style={{
                      padding: "1.25rem 1.5rem",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "1rem",
                    }}
                  >
                    <p style={{ margin: 0 }}>
                      {addressLine(address) || "Адреса"}
                    </p>
                    <div
                      style={{
                        display: "flex",
                        gap: "0.75rem",
                        flexWrap: "wrap",
                      }}
                    >
                      <button
                        type="button"
                        className="button button--secondary button--sm"
                        onClick={() => startEditAddress(address)}
                      >
                        Редагувати
                      </button>
                      {confirmDeleteAddressId === address.id ? (
                        <>
                          <span style={{ fontSize: "0.9rem" }}>
                            Видалити цю адресу?
                          </span>
                          <button
                            type="button"
                            className="button button--primary button--sm"
                            onClick={() => void handleDeleteAddress(address.id)}
                          >
                            Так, видалити
                          </button>
                          <button
                            type="button"
                            className="button button--secondary button--sm"
                            onClick={() => setConfirmDeleteAddressId(null)}
                          >
                            Скасувати
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="button button--secondary button--sm"
                          onClick={() => setConfirmDeleteAddressId(address.id)}
                          style={{ color: "var(--color-critical, #b3261e)" }}
                        >
                          Видалити
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            <form
              onSubmit={(e) => void handleSaveAddress(e)}
              aria-label="Форма адреси доставки"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "1.25rem",
              }}
            >
              <h4 style={{ fontSize: "1.05rem", margin: 0 }}>
                {editingAddressId ? "Редагування адреси" : "Нова адреса"}
              </h4>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))",
                  gap: "1rem",
                }}
              >
                {addressField("first_name", "Ім’я")}
                {addressField("last_name", "Прізвище")}
                {addressField("company", "Компанія", { full: true })}
                {addressField("address_1", "Вулиця та будинок", { full: true })}
                {addressField(
                  "address_2",
                  "Квартира, під’їзд (необов’язково)",
                  { full: true },
                )}
                {addressField("city", "Місто")}
                {addressField("province", "Область")}
                {addressField("postal_code", "Поштовий індекс")}
                {addressField("country_code", "Код країни", {
                  hint: "Дві літери, наприклад ua.",
                })}
                {addressField("phone", "Телефон для доставки")}
              </div>
              <div
                style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}
              >
                <button
                  type="submit"
                  className="button button--primary"
                  disabled={isSavingAddress}
                  aria-busy={isSavingAddress || undefined}
                >
                  {isSavingAddress
                    ? "Зберігаємо..."
                    : editingAddressId
                      ? "Зберегти адресу"
                      : "Додати адресу"}
                </button>
                {editingAddressId ? (
                  <button
                    type="button"
                    className="button button--secondary"
                    onClick={startCreateAddress}
                  >
                    Скасувати редагування
                  </button>
                ) : null}
              </div>
            </form>
          </section>
        </div>
      )}

      {activeTab === "orders" && <CustomerOrdersPanel />}

      {activeTab === "saved" && (
        <div
          style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <h3 style={{ fontSize: "1.2rem", margin: 0 }}>Ваш список бажань</h3>
            {savedCount > 0 ? (
              <Link
                href="/saved"
                style={{
                  color: "var(--color-primary-strong)",
                  fontSize: "0.9rem",
                }}
              >
                Відкрити окрему сторінку →
              </Link>
            ) : null}
          </div>

          {savedItems.length === 0 ? (
            <div
              className="card"
              style={{ padding: "2.5rem", textAlign: "center" }}
            >
              <p
                style={{
                  fontSize: "1.1rem",
                  color: "var(--color-ink-muted)",
                  marginBottom: "1rem",
                }}
              >
                У вас поки немає збережених виробів.
              </p>
              <Link href="/catalog" className="button button--primary">
                Перейти до каталогу
              </Link>
            </div>
          ) : (
            <div className="content-grid content-grid--cards">
              {savedItems.map((item) => (
                <article key={item.id} className="card product-card">
                  <div
                    aria-hidden="true"
                    className="card__visual product-card__visual"
                  >
                    <span className="card__visual-label">{item.name}</span>
                  </div>
                  <div className="card__content">
                    <p className="card__eyebrow">
                      {item.providerName || "Майстерня Life-MP"}
                    </p>
                    <h4 className="card__title">
                      <Link
                        className="card__title-link"
                        href={`/catalog/${item.categorySlug}/${item.slug}`}
                      >
                        {item.name}
                      </Link>
                    </h4>
                    <div className="card__meta">
                      <data value={item.priceUah}>
                        {formatHryvnia(item.priceUah)}
                      </data>
                    </div>
                    <div
                      style={{
                        marginTop: "1rem",
                        display: "flex",
                        gap: "0.5rem",
                      }}
                    >
                      <Link
                        href={`/catalog/${item.categorySlug}/${item.slug}`}
                        className="button button--secondary button--sm"
                        style={{ flex: 1, textAlign: "center" }}
                      >
                        Детальніше
                      </Link>
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        className="button button--secondary button--sm"
                        style={{ color: "var(--color-critical, #b3261e)" }}
                        aria-label={`Видалити ${item.name}`}
                      >
                        Видалити
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === "inquiries" && <CustomerInquiriesPanel />}

      {activeTab === "workshops" && (
        <div
          style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}
        >
          <h3 style={{ fontSize: "1.2rem", margin: 0 }}>
            Майстерні, за якими ви стежите
          </h3>

          {favoriteWorkshops.length === 0 ? (
            <div
              className="card"
              style={{ padding: "2.5rem", textAlign: "center" }}
            >
              <p
                style={{
                  fontSize: "1.1rem",
                  color: "var(--color-ink-muted)",
                  marginBottom: "1rem",
                }}
              >
                Ви поки не підписалися на жодну майстерню.
              </p>
              <Link href="/people" className="button button--primary">
                Знайти майстерні
              </Link>
            </div>
          ) : (
            <div
              style={{ display: "flex", flexDirection: "column", gap: "1rem" }}
            >
              {favoriteWorkshops.map((workshop) => (
                <div
                  key={workshop}
                  className="card"
                  style={{
                    padding: "1.25rem 1.5rem",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "1rem",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "1rem",
                    }}
                  >
                    <span
                      style={{ fontSize: "1.75rem" }}
                      role="img"
                      aria-label="Майстерня"
                    >
                      🏺
                    </span>
                    <div>
                      <h4
                        style={{
                          fontSize: "1.1rem",
                          margin: "0 0 0.2rem 0",
                          color: "var(--color-ink)",
                        }}
                      >
                        {workshop}
                      </h4>
                      <p
                        style={{
                          color: "var(--color-ink-muted)",
                          fontSize: "0.85rem",
                          margin: 0,
                        }}
                      >
                        Підписка активна • Отримувати новини про вироби
                      </p>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "0.75rem" }}>
                    <Link
                      href="/catalog"
                      className="button button--secondary button--sm"
                    >
                      Вироби майстра
                    </Link>
                    <button
                      type="button"
                      onClick={() => toggleFavoriteWorkshop(workshop)}
                      className="button button--secondary button--sm"
                      style={{ color: "var(--color-critical, #b3261e)" }}
                    >
                      Відписатися
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === "notifications" && (
        <div
          className="card"
          style={{
            padding: "2rem",
            display: "flex",
            flexDirection: "column",
            gap: "1.5rem",
          }}
        >
          <div>
            <h3 style={{ fontSize: "1.2rem", marginBottom: "0.25rem" }}>
              Налаштування сповіщень
            </h3>
            <p
              style={{
                color: "var(--color-ink-muted)",
                fontSize: "0.9rem",
                margin: 0,
              }}
            >
              Оберіть, про які оновлення спільноти ви хочете дізнаватися
              першими.
            </p>
          </div>
          <div
            style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}
          >
            <label
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                cursor: "pointer",
              }}
            >
              <div>
                <strong style={{ fontSize: "0.95rem", display: "block" }}>
                  Нові крафтові вироби
                </strong>
                <span
                  style={{
                    fontSize: "0.85rem",
                    color: "var(--color-ink-muted)",
                  }}
                >
                  Сповіщати про появу нових надходжень у категоріях, що вас
                  цікавлять
                </span>
              </div>
              <input
                type="checkbox"
                checked={notifications.notifyNewProducts}
                onChange={(e) =>
                  updateNotifications({ notifyNewProducts: e.target.checked })
                }
                style={{ width: "1.25rem", height: "1.25rem" }}
              />
            </label>
            <label
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                cursor: "pointer",
              }}
            >
              <div>
                <strong style={{ fontSize: "0.95rem", display: "block" }}>
                  Ярмарки, воркшопи та події
                </strong>
                <span
                  style={{
                    fontSize: "0.85rem",
                    color: "var(--color-ink-muted)",
                  }}
                >
                  Нагадування про відкриті майстерні та зустрічі у вашому місті
                </span>
              </div>
              <input
                type="checkbox"
                checked={notifications.notifyEvents}
                onChange={(e) =>
                  updateNotifications({ notifyEvents: e.target.checked })
                }
                style={{ width: "1.25rem", height: "1.25rem" }}
              />
            </label>
            <label
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                cursor: "pointer",
              }}
            >
              <div>
                <strong style={{ fontSize: "0.95rem", display: "block" }}>
                  Історії майстерень
                </strong>
                <span
                  style={{
                    fontSize: "0.85rem",
                    color: "var(--color-ink-muted)",
                  }}
                >
                  Цікаві розповіді про традиції, секрети ремесла та закулісся
                  майстрів
                </span>
              </div>
              <input
                type="checkbox"
                checked={notifications.notifyStories}
                onChange={(e) =>
                  updateNotifications({ notifyStories: e.target.checked })
                }
                style={{ width: "1.25rem", height: "1.25rem" }}
              />
            </label>
            <label
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                cursor: "pointer",
              }}
            >
              <div>
                <strong style={{ fontSize: "0.95rem", display: "block" }}>
                  Благодійні збори та ініціативи
                </strong>
                <span
                  style={{
                    fontSize: "0.85rem",
                    color: "var(--color-ink-muted)",
                  }}
                >
                  Інформація про підтримку ремісничих шкіл та гуманітарні
                  проєкти
                </span>
              </div>
              <input
                type="checkbox"
                checked={notifications.notifyCharity}
                onChange={(e) =>
                  updateNotifications({ notifyCharity: e.target.checked })
                }
                style={{ width: "1.25rem", height: "1.25rem" }}
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
