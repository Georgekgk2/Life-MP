import { contactChannels, type PublicContacts } from "@life/types";
import {
  contactLabels,
  contactLinks,
  contactHint,
  filledChannels,
  type ContactDraft,
} from "@/lib/public-contacts";

export function ContactEditor({
  draft,
  onChange,
  error,
}: {
  draft: ContactDraft;
  onChange: (next: ContactDraft) => void;
  error: { field: string; message: string } | null;
}) {
  const filled = filledChannels(draft);
  return (
    <fieldset className="workshop-contacts">
      <legend>Контакти для вітрини</legend>
      <p>
        Заповніть хоча б одне поле. Усі вказані тут контакти бачитимуть
        відвідувачі. Пошта для входу залишається приватною, якщо ви самі не
        вкажете її тут.
      </p>
      <div className="workshop-contacts__fields">
        {contactChannels.map((channel) => {
          const id = `contact-${channel}`;
          const invalid = error?.field === channel;
          return (
            <div key={channel} className="form-group">
              <label htmlFor={id}>{contactLabels[channel]}</label>
              <input
                id={id}
                className="artisan-cabinet__control"
                type={
                  channel === "email"
                    ? "email"
                    : channel === "telegram" || channel === "messenger"
                      ? "text"
                      : "tel"
                }
                autoComplete="off"
                maxLength={254}
                value={draft[channel] ?? ""}
                aria-invalid={invalid}
                aria-describedby={invalid ? "contact-error" : `${id}-hint`}
                onChange={(event) => {
                  const next = { ...draft, [channel]: event.target.value };
                  if (next.primary && !next[next.primary]?.trim())
                    delete next.primary;
                  const first = filledChannels(next)[0];
                  if (!next.primary && first) next.primary = first;
                  onChange(next);
                }}
              />
              <small id={`${id}-hint`}>{contactHint(channel)}</small>
            </div>
          );
        })}
        <div className="form-group">
          <label htmlFor="contact-primary">Основний спосіб зв’язку</label>
          <select
            id="contact-primary"
            className="artisan-cabinet__control"
            disabled={!filled.length}
            value={draft.primary ?? ""}
            onChange={(event) => {
              const primary = filled.find(
                (channel) => channel === event.target.value,
              );
              if (primary) onChange({ ...draft, primary });
            }}
          >
            {!filled.length ? (
              <option value="">Спочатку додайте контакт</option>
            ) : null}
            {filled.map((channel) => (
              <option key={channel} value={channel}>
                {contactLabels[channel]}
              </option>
            ))}
          </select>
          <small>Ця кнопка буде першою на вітрині.</small>
        </div>
      </div>
      {error ? (
        <p
          id="contact-error"
          role="alert"
          className="artisan-cabinet__field-error"
        >
          {error.message}
        </p>
      ) : null}
    </fieldset>
  );
}

export function WorkshopContacts({
  contacts,
}: {
  contacts: PublicContacts | undefined;
}) {
  if (!contacts) return null;
  return (
    <section className="workshop-contacts" aria-label="Контакти майстра">
      <h2>Зв’язатися з майстром</h2>
      <div className="workshop-contacts__links">
        {contactLinks(contacts).map(({ channel, href, label }) => (
          <a
            key={channel}
            className={`button button--${channel === contacts.primary ? "primary" : "secondary"}`}
            href={href}
            rel="noreferrer"
            referrerPolicy="no-referrer"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path
                d={
                  channel === "email"
                    ? "M2 5h20v14H2z M2 5l10 8L22 5"
                    : channel === "phone1" || channel === "phone2"
                      ? "M4 3h5l1 5-3 2q2 5 7 7l2-3 5 1v5Q5 23 3 4z"
                      : channel === "telegram"
                        ? "M2 11 22 3l-4 18-7-6 6-7-9 6z"
                        : "M21 11a9 9 0 0 1-13 8l-5 2 1-6a9 9 0 1 1 17-4z M8 11h8 M8 14h5"
                }
              />
            </svg>
            {label}
            {channel === contacts.primary ? (
              <span className="workshop-contacts__primary">Основний</span>
            ) : null}
          </a>
        ))}
      </div>
    </section>
  );
}
