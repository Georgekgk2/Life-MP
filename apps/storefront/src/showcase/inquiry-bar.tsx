"use client";

import { useEffect, useState } from "react";
import styles from "./listing-detail.module.css";

/**
 * The only «Написати майстру» link of an offer. On phones it is pinned to the
 * bottom of the screen until the inquiry form is reached.
 */
export function InquiryBar({
  price,
  targetId,
}: {
  price: string;
  targetId: string;
}) {
  const [reached, setReached] = useState(false);

  useEffect(() => {
    const target = document.getElementById(targetId);
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => setReached(entries.at(-1)?.isIntersecting ?? false),
      // Everything above the screen counts as reached, so a jump straight to
      // the end of the page hides the bar too.
      { rootMargin: "1000000px 0px -80px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [targetId]);

  return (
    <div
      className={styles["inquiryBar"]}
      data-inquiry-bar={reached ? "hidden" : "visible"}
    >
      <span className={styles["inquiryBarPrice"]} aria-hidden="true">
        {price}
      </span>
      <a className={styles["inquiryJump"]} href={`#${targetId}`}>
        Написати майстру
      </a>
    </div>
  );
}
