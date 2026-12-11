"use client";

import { useRef, useState, type FormEvent } from "react";

type Status = "idle" | "sending" | "sent" | "invalid" | "limited" | "failed";

const errorMessages: Partial<Record<Status, string>> = {
  invalid:
    "Перевірте поля: ім’я від 2 символів, правильна пошта, повідомлення від 10 символів.",
  limited: "Забагато запитів. Спробуйте ще раз за 15 хвилин.",
  failed: "Не вдалося надіслати запит. Спробуйте ще раз за хвилину.",
};

async function postInquiry(listingId: string, form: FormData): Promise<Status> {
  try {
    const response = await fetch(
      `/showcase/api/listings/${listingId}/inquiry`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.get("name"),
          email: form.get("email"),
          message: form.get("message"),
          website: form.get("website"),
          accepted_privacy: form.get("accepted_privacy") === "on",
        }),
      },
    );
    if (response.ok) return "sent";
    if (response.status === 400) return "invalid";
    return response.status === 429 ? "limited" : "failed";
  } catch {
    return "failed";
  }
}

export function InquiryForm({ listingId }: { listingId: string }) {
  const [status, setStatus] = useState<Status>("idle");
  // State updates too late to stop a fast double click.
  const sending = useRef(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    sending.current = true;
    const form = new FormData(event.currentTarget);
    setStatus("sending");
    setStatus(await postInquiry(listingId, form));
    sending.current = false;
  }

  if (status === "sent") {
    return (
      <div className="notice" role="status">
        <p className="notice__title">Запит надіслано</p>
        <p>Майстер відповість на вашу пошту.</p>
      </div>
    );
  }

  const error = errorMessages[status];
  return (
    <form
      className="artisan-auth__card showcase-stack"
      aria-labelledby="inquiry-title"
      onSubmit={handleSubmit}
    >
      <h2 id="inquiry-title">Написати майстру</h2>
      <div className="form-group">
        <label htmlFor="inquiry-name">Ваше ім’я</label>
        <input
          id="inquiry-name"
          name="name"
          className="artisan-cabinet__control"
          autoComplete="name"
          minLength={2}
          maxLength={100}
          required
        />
      </div>
      <div className="form-group">
        <label htmlFor="inquiry-email">Електронна пошта для відповіді</label>
        <input
          id="inquiry-email"
          name="email"
          type="email"
          className="artisan-cabinet__control"
          autoComplete="email"
          maxLength={254}
          required
        />
      </div>
      <div className="form-group">
        <label htmlFor="inquiry-message">Повідомлення</label>
        <textarea
          id="inquiry-message"
          name="message"
          className="artisan-cabinet__control"
          rows={5}
          minLength={10}
          maxLength={2000}
          required
        />
      </div>
      <div className="showcase-honeypot" aria-hidden="true">
        <label htmlFor="inquiry-website">Не заповнюйте це поле</label>
        <input
          id="inquiry-website"
          name="website"
          tabIndex={-1}
          autoComplete="off"
        />
      </div>
      <label className="showcase-consent">
        <input type="checkbox" name="accepted_privacy" required />
        <span>
          Погоджуюся, що ЛАЙФ передасть моє ім’я, пошту та повідомлення майстру,
          щоб той відповів. Копію отримає команда ЛАЙФ.
        </span>
      </label>
      {error ? (
        <p className="artisan-cabinet__field-error" role="alert">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        className="button button--primary"
        disabled={status === "sending"}
      >
        {status === "sending" ? "Надсилаємо..." : "Надіслати запит"}
      </button>
    </form>
  );
}
