"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import styles from "./beta-feedback.module.css";

// Keep the draft only in this browser tab's JavaScript memory across client
// navigation. Never put feedback text in persistent browser or server storage.
let clientDraft = "";

export function BetaFeedback() {
  const pathname = usePathname();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const currentPathname = useRef(pathname);
  const [status, setStatus] = useState({ pathname, message: "" });

  useEffect(() => {
    currentPathname.current = pathname;
    setStatus({ pathname, message: "" });
  }, [pathname]);

  async function copyFeedback() {
    const copyPathname = currentPathname.current;
    const text = textRef.current?.value.trim();
    if (!text) {
      setStatus({ pathname: copyPathname, message: "Спершу напишіть відгук." });
      textRef.current?.focus();
      return;
    }

    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(text);
      if (currentPathname.current !== copyPathname) return;
      setStatus({
        pathname: copyPathname,
        message: "Текст скопійовано. Вставте його у відповідь на запрошення.",
      });
    } catch {
      if (currentPathname.current !== copyPathname) return;
      textRef.current?.focus();
      textRef.current?.select();
      setStatus({
        pathname: copyPathname,
        message:
          "Не вдалося скопіювати автоматично. Виділіть текст і скопіюйте його вручну.",
      });
    }
  }

  return (
    <details className={styles["feedback"]}>
      <summary className={styles["summary"]}>
        Залишити відгук про бета-версію
      </summary>
      <p>
        Напишіть, що було зручно або незрозуміло. Відгук не надсилається й не
        записується на сайт. Чернетка лишається в пам’яті цієї вкладки та зникне
        після її перезавантаження або закриття. Не додавайте контакти, паролі чи
        чутливі дані.
      </p>
      <label className={styles["label"]} htmlFor="beta-feedback-text">
        Ваш відгук
      </label>
      <textarea
        ref={textRef}
        id="beta-feedback-text"
        className={styles["textarea"]}
        rows={4}
        maxLength={2000}
        placeholder="Наприклад, що ви шукали і що було складно знайти"
        aria-describedby="beta-feedback-hint beta-feedback-status"
        defaultValue={typeof window === "undefined" ? "" : clientDraft}
        onChange={(event) => {
          if (typeof window !== "undefined")
            clientDraft = event.currentTarget.value;
          setStatus({ pathname, message: "" });
        }}
      />
      <p id="beta-feedback-hint" className={styles["hint"]}>
        Після копіювання самостійно вставте текст у чат, де отримали запрошення.
      </p>
      <button className={styles["button"]} type="button" onClick={copyFeedback}>
        Скопіювати відгук
      </button>
      <p
        id="beta-feedback-status"
        className={styles["status"]}
        role="status"
        aria-live="polite"
      >
        {status.pathname === pathname ? status.message : ""}
      </p>
    </details>
  );
}
