"use client";

import { useEffect, useRef, useState } from "react";

import { teamPhotoUrl } from "@/lib/team-api";
import type { TeamMedia } from "@/schema/team-portal";

type TeamPhotoGalleryProps = {
  listingId: string;
  listingTitle: string;
  media: TeamMedia[];
};

export function TeamPhotoGallery({
  listingId,
  listingTitle,
  media,
}: TeamPhotoGalleryProps) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const isOpen = openIndex !== null;

  // Opening and closing one permanently mounted dialog lets the browser return
  // the focus to the thumbnail.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) dialog.showModal();
    if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  if (media.length === 0) {
    return <p className="team-photos__empty">Майстер не додав фото.</p>;
  }

  function step(delta: number) {
    setOpenIndex((index) =>
      index === null ? null : (index + delta + media.length) % media.length,
    );
  }

  const current = openIndex === null ? undefined : media[openIndex];
  const photoLabel = (index: number) =>
    `Фото ${index + 1} з ${media.length}: ${listingTitle}`;

  return (
    <>
      <ul className="team-photos" aria-label="Фото позиції">
        {media.map((photo, index) => (
          <li key={photo.id}>
            <button
              type="button"
              className="team-photos__thumb"
              aria-label={`Збільшити. ${photoLabel(index)}`}
              onClick={() => setOpenIndex(index)}
            >
              <TeamPhoto
                src={teamPhotoUrl(listingId, photo.id)}
                alt=""
                photo={photo}
              />
            </button>
          </li>
        ))}
      </ul>

      <dialog
        ref={dialogRef}
        className="team-dialog team-dialog--photo"
        aria-label={`Фото: ${listingTitle}`}
        onClose={() => setOpenIndex(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setOpenIndex(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") step(-1);
          if (event.key === "ArrowRight") step(1);
        }}
      >
        {current && openIndex !== null ? (
          <div className="team-photo-view">
            <TeamPhoto
              key={current.id}
              src={teamPhotoUrl(listingId, current.id)}
              alt={photoLabel(openIndex)}
              photo={current}
            />
            <div className="team-photo-view__bar">
              {media.length > 1 ? (
                <button
                  type="button"
                  className="button button--secondary"
                  aria-label="Попереднє фото"
                  onClick={() => step(-1)}
                >
                  ←
                </button>
              ) : null}
              <p aria-live="polite">
                {openIndex + 1} з {media.length}
              </p>
              {media.length > 1 ? (
                <button
                  type="button"
                  className="button button--secondary"
                  aria-label="Наступне фото"
                  onClick={() => step(1)}
                >
                  →
                </button>
              ) : null}
              <button
                type="button"
                className="button button--primary"
                onClick={() => setOpenIndex(null)}
              >
                Закрити
              </button>
            </div>
          </div>
        ) : null}
      </dialog>
    </>
  );
}

// A plain <img>: the Next.js image optimizer would refetch the photo on the
// server without the moderator's cookie.
function TeamPhoto({
  src,
  alt,
  photo,
}: {
  src: string;
  alt: string;
  photo: TeamMedia;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return <span className="team-photos__failed">Фото не завантажилося</span>;
  }
  return (
    <img
      src={src}
      alt={alt}
      width={photo.width ?? undefined}
      height={photo.height ?? undefined}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}
