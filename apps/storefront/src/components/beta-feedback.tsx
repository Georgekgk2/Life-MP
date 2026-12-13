"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import styles from "./beta-feedback.module.css";

export function BetaFeedback() {
  const pathname = usePathname();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("");

  useEffect(() => setStatus(""), [pathname]);

  async function copyFeedback() {
    const text = textRef.current?.value.trim();
    if (!text) {
      setStatus("Спершу напишіть відгук.");
      textRef.current?.focus();
      return;
    }

    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setStatus("Текст скопійовано. Вставте його у відповідь на запрошення.");
    } catch {
      textRef.current?.focus();
      textRef.current?.select();
      setStatus(
        "Не вдалося скопіювати автоматично. Виділіть текст і скопіюйте його вручну.",
      );
    }
  }

  return (
    <details className={styles["feedback"]}>
      <summary className={styles["summary"]}>
        Залишити відгук про бета-версію
      </summary>
      <p>
        Напишіть, що було зручно або незрозуміло. Відгук не надсилається й не
        зберігається на сайті. Не додавайте контакти, паролі чи чутливі дані.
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
        onChange={() => setStatus("")}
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
        {status}
      </p>
    </details>
  );
}
