"use client";

import { useRef, useState, type ChangeEvent } from "react";

import {
  ArtisanApiError,
  deleteProfilePhoto,
  getArtisanApiBase,
  uploadProfilePhoto,
  type ArtisanProfileResponse,
} from "@/lib/artisan-api";
import {
  fitPhotoToLimit,
  getPhotoTypeError,
  tooLargeMessage,
} from "@/lib/photo-file";
import {
  getArtisanInitials,
  getCabinetProfilePhotoUrl,
} from "@/lib/profile-photo";
import type { ArtisanMediaUpload } from "@/schema/artisan-cabinet";

type ArtisanProfilePhotoProps = {
  displayName: string;
  photo: { id: string; width: number | null; height: number | null } | null;
  limits: ArtisanMediaUpload;
  onProfileChange: (profile: ArtisanProfileResponse) => void;
  onSessionExpired: () => void;
};

export function ArtisanProfilePhoto({
  displayName,
  photo,
  limits,
  onProfileChange,
  onSessionExpired,
}: ArtisanProfilePhotoProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"upload" | "delete" | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const initials = getArtisanInitials(displayName);
  const disabled = busy !== null || !limits.enabled;

  function fail(caught: unknown, fallback: string) {
    if (caught instanceof ArtisanApiError && caught.status === 401) {
      onSessionExpired();
      return;
    }
    setError(caught instanceof ArtisanApiError ? caught.message : fallback);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;

    setError(null);
    setAnnouncement("");
    setConfirmingDelete(false);

    const typeError = getPhotoTypeError(file, limits);
    if (typeError) {
      setError(typeError);
      return;
    }

    setBusy("upload");
    try {
      const fitted = await fitPhotoToLimit(file, limits.max_bytes);
      if (!fitted) {
        setError(tooLargeMessage(limits.max_bytes));
        return;
      }
      onProfileChange(await uploadProfilePhoto(fitted));
      setAnnouncement("Фото профілю збережено.");
    } catch (caught) {
      fail(caught, "Не вдалося завантажити фото. Спробуйте ще раз.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete() {
    setBusy("delete");
    setError(null);
    setAnnouncement("");
    try {
      onProfileChange(await deleteProfilePhoto());
      setConfirmingDelete(false);
      setAnnouncement("Фото профілю видалено.");
    } catch (caught) {
      fail(caught, "Не вдалося видалити фото. Спробуйте ще раз.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      className="artisan-profile-photo"
      role="group"
      aria-labelledby="artisan-profile-photo-title"
    >
      <div className="artisan-profile-photo__preview">
        {photo ? (
          <img
            className="artisan-profile-photo__image"
            src={getCabinetProfilePhotoUrl(getArtisanApiBase(), photo.id)}
            alt={`Фото профілю: ${displayName}`}
            width={photo.width ?? undefined}
            height={photo.height ?? undefined}
          />
        ) : (
          <span
            className="artisan-profile-photo__placeholder"
            role="img"
            aria-label="Фото профілю ще не додано"
          >
            {initials || "?"}
          </span>
        )}
      </div>
      <div className="artisan-profile-photo__body">
        <h3 id="artisan-profile-photo-title" className="artisan-cabinet__label">
          Фото майстра
        </h3>
        <p className="artisan-cabinet__hint" id="artisan-profile-photo-hint">
          Фото майстра допомагає покупцям довіряти вашим пропозиціям.
        </p>
        <div className="artisan-cabinet__form-actions">
          <input
            ref={inputRef}
            type="file"
            className="visually-hidden"
            accept={limits.mime_types.join(",")}
            tabIndex={-1}
            aria-label="Обрати фото профілю"
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="button button--secondary button--sm"
            disabled={disabled}
            aria-describedby="artisan-profile-photo-hint"
            onClick={() => inputRef.current?.click()}
          >
            {busy === "upload"
              ? "Завантаження…"
              : photo
                ? "Замінити"
                : "Завантажити фото"}
          </button>
          {photo && !confirmingDelete ? (
            <button
              type="button"
              className="button button--ghost button--sm"
              disabled={disabled}
              onClick={() => setConfirmingDelete(true)}
            >
              Видалити
            </button>
          ) : null}
          {photo && confirmingDelete ? (
            <>
              <button
                type="button"
                className="button button--danger button--sm"
                disabled={busy !== null}
                onClick={handleDelete}
              >
                {busy === "delete" ? "Видалення…" : "Так, видалити"}
              </button>
              <button
                type="button"
                className="button button--ghost button--sm"
                disabled={busy !== null}
                onClick={() => setConfirmingDelete(false)}
              >
                Скасувати
              </button>
            </>
          ) : null}
        </div>
        {!limits.enabled ? (
          <p className="artisan-cabinet__hint">
            Завантаження фото тимчасово недоступне.
          </p>
        ) : null}
        {error ? (
          <p className="artisan-cabinet__field-error" role="alert">
            {error}
          </p>
        ) : null}
        <p className="visually-hidden" role="status" aria-live="polite">
          {announcement}
        </p>
      </div>
    </div>
  );
}
