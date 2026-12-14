"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import Link from "next/link";

import {
  IMAGE_GENERATION_DEFAULT_VENDOR_DAILY_LIMIT,
  IMAGE_GENERATION_LOW_REMAINING_THRESHOLD,
  formatGenerationCountUk,
  formatImageQuotaExhaustedMessage,
  ArtisanApiError,
  attachGeneratedListingPhoto,
  deleteListingPhoto,
  generateListingPhoto,
  getListingPhotoUrl,
  uploadListingPhoto,
  type ArtisanApiErrorCode,
  type ArtisanGeneratedImagePreview,
  type VendorListing,
} from "@/lib/artisan-api";
import {
  fitPhotoToLimit,
  formatMegabytes,
  getPhotoTypeError,
  tooLargeMessage,
} from "@/lib/photo-file";
import type {
  ArtisanListingMedia,
  ArtisanMediaUpload,
} from "@/schema/artisan-cabinet";
import {
  ARTISAN_AI_IMAGE_GEN_CONSENT,
  ARTISAN_AI_IMAGE_GEN_PRIVACY,
  ARTISAN_PHOTO_MODERATION_PRIVACY,
} from "./artisan-ai-disclosure";

type UploadItem = {
  key: string;
  file: File;
  status: "waiting" | "uploading" | "error";
  error: string | null;
  canRetry: boolean;
};

const UNEXPECTED_ERROR_MESSAGE =
  "Не вдалося завантажити фото. Спробуйте ще раз.";

/** Failures of one particular file; retrying it unchanged cannot help. */
const FILE_ERROR_CODES: ReadonlySet<ArtisanApiErrorCode> = new Set([
  "validation",
  "payload_too_large",
  "unsupported_media_type",
]);

type ListingPhotoProps = {
  listingId: string;
  photo: ArtisanListingMedia;
  alt: string;
};

export function ListingPhoto({ listingId, photo, alt }: ListingPhotoProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <span className="artisan-photos__fallback" role="img" aria-label={alt}>
        Фото не завантажилося
      </span>
    );
  }

  return (
    <img
      className="artisan-photos__image"
      src={getListingPhotoUrl(listingId, photo.id)}
      alt={alt}
      width={photo.width ?? undefined}
      height={photo.height ?? undefined}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

type QuotaState = {
  remaining: number;
  limit: number;
  resetAt?: string;
  retryAfterSeconds?: number;
  capturedAtMs: number;
};

type ArtisanListingPhotosProps = {
  id: string;
  listing: VendorListing;
  limits: ArtisanMediaUpload;
  /** Photos can be added and removed; otherwise the gallery is view-only. */
  editable: boolean;
  /** While closed the component stays mounted so that uploads keep running. */
  open: boolean;
  /** The draft has just been created: greet the artisan and move focus here. */
  justCreated: boolean;
  onPhotoAdded: (listingId: string, photo: ArtisanListingMedia) => void;
  onPhotoRemoved: (listingId: string, photoId: string) => void;
  onBusyChange: (listingId: string, busy: boolean) => void;
  onSessionExpired: () => void;
};

export function ArtisanListingPhotos({
  id,
  listing,
  limits,
  editable,
  open,
  justCreated,
  onPhotoAdded,
  onPhotoRemoved,
  onBusyChange,
  onSessionExpired,
}: ArtisanListingPhotosProps) {
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [aiConsent, setAiConsent] = useState(false);
  const [aiNote, setAiNote] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiAttaching, setAiAttaching] = useState(false);
  const [aiPreview, setAiPreview] =
    useState<ArtisanGeneratedImagePreview | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [lastQuotaState, setLastQuotaState] = useState<QuotaState | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const pendingRef = useRef<UploadItem[]>([]);
  const isRunningRef = useRef(false);
  const isAiBusyRef = useRef(false);
  const uploadCounterRef = useRef(0);

  const photos = listing.media;
  const activeUploads = uploads.filter((item) => item.status !== "error");
  const freeSlots = Math.max(
    0,
    limits.max_files - photos.length - activeUploads.length,
  );
  const isFull = photos.length >= limits.max_files;
  const canGenerateAiPhoto =
    editable && Boolean(limits.image_generation_enabled) && !isFull;
  const photoModerationPrivacyIntro =
    ARTISAN_PHOTO_MODERATION_PRIVACY.split("Детальніше — у ")[0];

  useEffect(() => {
    if (lastQuotaState?.remaining !== 0) return;

    const interval = setInterval(() => {
      const current = Date.now();
      let hasReset = false;
      if (lastQuotaState.resetAt) {
        const resetMs = Date.parse(lastQuotaState.resetAt);
        if (Number.isFinite(resetMs) && resetMs <= current) {
          hasReset = true;
        }
      } else if (typeof lastQuotaState.retryAfterSeconds === "number") {
        const elapsedSec = (current - lastQuotaState.capturedAtMs) / 1000;
        if (elapsedSec >= lastQuotaState.retryAfterSeconds) {
          hasReset = true;
        }
      }

      setNowMs(current);
      if (hasReset) {
        setLastQuotaState(null);
      }
    }, 60_000);

    return () => clearInterval(interval);
  }, [lastQuotaState]);

  const remaining =
    lastQuotaState !== null
      ? lastQuotaState.remaining
      : aiPreview?.remaining_vendor_daily;

  const dailyLimit =
    lastQuotaState?.limit ??
    aiPreview?.vendor_daily_limit ??
    IMAGE_GENERATION_DEFAULT_VENDOR_DAILY_LIMIT;

  const quotaResetAt = lastQuotaState?.resetAt ?? aiPreview?.quota_reset_at;

  const adjustedRetrySeconds =
    typeof lastQuotaState?.retryAfterSeconds === "number" &&
    typeof lastQuotaState?.capturedAtMs === "number"
      ? Math.max(
          0,
          lastQuotaState.retryAfterSeconds -
            Math.floor((nowMs - lastQuotaState.capturedAtMs) / 1000),
        )
      : lastQuotaState?.retryAfterSeconds;

  const resetHasPassed =
    Boolean(quotaResetAt && Date.parse(quotaResetAt) <= nowMs) ||
    (typeof adjustedRetrySeconds === "number" && adjustedRetrySeconds <= 0);

  const isQuotaExhausted = Boolean(
    (remaining === 0 || aiPreview?.remaining_vendor_daily === 0) &&
    !resetHasPassed,
  );

  const isLowRemaining =
    !isQuotaExhausted &&
    typeof remaining === "number" &&
    remaining > 0 &&
    remaining <= IMAGE_GENERATION_LOW_REMAINING_THRESHOLD;

  const exhaustedMessage = formatImageQuotaExhaustedMessage(
    {
      ...(quotaResetAt ? { resetAt: quotaResetAt } : {}),
      ...(typeof adjustedRetrySeconds === "number"
        ? { retryAfterSeconds: adjustedRetrySeconds }
        : {}),
      limit: dailyLimit,
    },
    nowMs,
  );

  function updateBusy(uploadBusy: boolean, aiBusy: boolean) {
    isRunningRef.current = uploadBusy;
    isAiBusyRef.current = aiBusy;
    onBusyChange(listing.id, uploadBusy || aiBusy);
  }

  useEffect(() => {
    if (open && justCreated) headingRef.current?.focus();
  }, [open, justCreated]);

  useEffect(() => {
    if (confirmingId) confirmButtonRef.current?.focus();
  }, [confirmingId]);

  function patchUpload(key: string, patch: Partial<UploadItem>) {
    setUploads((current) =>
      current.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
  }

  function dismissUpload(key: string) {
    setUploads((current) => current.filter((item) => item.key !== key));
    headingRef.current?.focus();
  }

  async function uploadOne(item: UploadItem): Promise<"continue" | "stop"> {
    patchUpload(item.key, { status: "uploading", error: null });

    try {
      const photo = await fitPhotoToLimit(item.file, limits.max_bytes);
      if (!photo) {
        const error = tooLargeMessage(limits.max_bytes);
        patchUpload(item.key, { status: "error", error, canRetry: false });
        setAnnouncement(`${item.file.name}: ${error}`);
        return "continue";
      }

      const added = await uploadListingPhoto(listing.id, photo);
      onPhotoAdded(listing.id, added);
      setUploads((current) => current.filter(({ key }) => key !== item.key));
      setAnnouncement(`Фото «${item.file.name}» додано.`);
      return "continue";
    } catch (caught) {
      const apiError = caught instanceof ArtisanApiError ? caught : null;
      if (apiError?.status === 401) {
        pendingRef.current = [];
        onSessionExpired();
        return "stop";
      }

      const error = apiError?.message ?? UNEXPECTED_ERROR_MESSAGE;
      const isFileError = !!apiError && FILE_ERROR_CODES.has(apiError.code);
      // Anything else (no network, limits, storage) would fail for the
      // remaining files too, so leave them for an explicit retry.
      const failed = isFileError
        ? [item]
        : [item, ...pendingRef.current.splice(0)];
      const failedKeys = new Set(failed.map(({ key }) => key));
      setUploads((current) =>
        current.map((entry) =>
          failedKeys.has(entry.key)
            ? { ...entry, status: "error", error, canRetry: !isFileError }
            : entry,
        ),
      );
      setAnnouncement(`${item.file.name}: ${error}`);
      return isFileError ? "continue" : "stop";
    }
  }

  /** Sends photos one by one: gentler on mobile networks and rate limits. */
  async function runQueue() {
    if (isRunningRef.current) return;
    updateBusy(true, isAiBusyRef.current);

    let next = pendingRef.current.shift();
    while (next) {
      if ((await uploadOne(next)) === "stop") break;
      next = pendingRef.current.shift();
    }

    updateBusy(false, isAiBusyRef.current);
  }

  async function handleGeneratePhoto() {
    if (
      !canGenerateAiPhoto ||
      !aiConsent ||
      aiGenerating ||
      aiAttaching ||
      isQuotaExhausted
    )
      return;

    try {
      setAiError(null);
      setAiGenerating(true);
      updateBusy(isRunningRef.current, true);

      const trimmedNote = aiNote.trim();
      const result = await generateListingPhoto(listing.id, {
        consent: true,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });

      const limit =
        result.vendor_daily_limit ??
        IMAGE_GENERATION_DEFAULT_VENDOR_DAILY_LIMIT;
      const capturedAtMs = Date.now();
      setNowMs(capturedAtMs);
      setLastQuotaState({
        remaining: result.remaining_vendor_daily,
        limit,
        capturedAtMs,
        ...(result.quota_reset_at ? { resetAt: result.quota_reset_at } : {}),
      });
      setAiPreview(result);
      setAnnouncement(
        "Згенеровано варіант фото. Перегляньте та додайте його до позиції.",
      );
    } catch (caught) {
      if (caught instanceof ArtisanApiError && caught.status === 401) {
        onSessionExpired();
        return;
      }
      if (caught instanceof ArtisanApiError && caught.status === 429) {
        const capturedAtMs = Date.now();
        setNowMs(capturedAtMs);
        setLastQuotaState((prev) => ({
          remaining: 0,
          limit:
            caught.vendorDailyLimit ??
            prev?.limit ??
            IMAGE_GENERATION_DEFAULT_VENDOR_DAILY_LIMIT,
          capturedAtMs,
          ...(caught.resetAt ? { resetAt: caught.resetAt } : {}),
          ...(typeof caught.retryAfterSeconds === "number"
            ? { retryAfterSeconds: caught.retryAfterSeconds }
            : {}),
        }));
        setAiError(null);
        return;
      }
      setAiError(
        caught instanceof ArtisanApiError
          ? caught.message
          : "Не вдалося згенерувати фото. Спробуйте ще раз.",
      );
    } finally {
      setAiGenerating(false);
      updateBusy(isRunningRef.current, aiAttaching);
    }
  }

  async function handleAttachPhoto() {
    if (!aiPreview || aiAttaching || aiGenerating) return;

    try {
      setAiError(null);
      setAiAttaching(true);
      updateBusy(isRunningRef.current, true);

      const media = await attachGeneratedListingPhoto(listing.id, {
        preview_data_url: aiPreview.preview_data_url,
        preview_token: aiPreview.preview_token,
      });

      onPhotoAdded(listing.id, media);
      setAiPreview(null);
      setAnnouncement("Фото додано до позиції.");
    } catch (caught) {
      if (caught instanceof ArtisanApiError && caught.status === 401) {
        onSessionExpired();
        return;
      }
      setAiError(
        caught instanceof ArtisanApiError
          ? caught.message
          : "Не вдалося додати згенероване фото. Спробуйте ще раз.",
      );
    } finally {
      setAiAttaching(false);
      updateBusy(isRunningRef.current, aiGenerating);
    }
  }

  function handleCancelPreview() {
    setAiPreview(null);
    setAiError(null);
  }

  function enqueue(files: File[]) {
    if (files.length === 0) return;

    const accepted = files.slice(0, freeSlots);
    const skipped = files.length - accepted.length;
    setNotice(
      skipped > 0
        ? `До позиції можна додати не більше ${limits.max_files} фото. Не завантажено файлів: ${skipped}.`
        : null,
    );

    const items = accepted.map((file): UploadItem => {
      const error = getPhotoTypeError(file, limits);
      uploadCounterRef.current += 1;
      return {
        key: `upload-${uploadCounterRef.current}`,
        file,
        status: error ? "error" : "waiting",
        error,
        canRetry: false,
      };
    });

    setUploads((current) => [...current, ...items]);
    pendingRef.current.push(
      ...items.filter((item) => item.status === "waiting"),
    );
    if (pendingRef.current.length > 0) void runQueue();
  }

  function retryUpload(item: UploadItem) {
    if (freeSlots === 0) {
      setNotice(
        `Уже додано ${limits.max_files} фото — це максимум. Видаліть одне з них, щоб додати інше.`,
      );
      return;
    }
    const waiting: UploadItem = { ...item, status: "waiting", error: null };
    patchUpload(item.key, waiting);
    pendingRef.current.push(waiting);
    headingRef.current?.focus();
    void runQueue();
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    // Allows picking the same file again after a failure.
    event.target.value = "";
    enqueue(files);
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setIsDragging(false);
    enqueue(Array.from(event.dataTransfer.files));
  }

  function cancelDelete() {
    setConfirmingId(null);
    deleteTriggerRef.current?.focus();
  }

  async function confirmDelete(photoId: string) {
    setNotice(null);
    setDeletingId(photoId);
    try {
      await deleteListingPhoto(listing.id, photoId);
      onPhotoRemoved(listing.id, photoId);
      setAnnouncement("Фото видалено.");
    } catch (caught) {
      if (caught instanceof ArtisanApiError && caught.status === 401) {
        onSessionExpired();
        return;
      }
      setNotice(
        caught instanceof ArtisanApiError
          ? caught.message
          : "Не вдалося видалити фото. Спробуйте ще раз.",
      );
    } finally {
      setDeletingId(null);
      setConfirmingId(null);
      headingRef.current?.focus();
    }
  }

  if (!open) return null;

  const confirmingIndex = photos.findIndex(
    (photo) => photo.id === confirmingId,
  );

  return (
    <section
      id={id}
      className="artisan-photos"
      aria-label={`Фото: ${listing.title}`}
      {...(editable
        ? {
            onDragOver: handleDragOver,
            onDragLeave: handleDragLeave,
            onDrop: handleDrop,
          }
        : {})}
    >
      <div className="artisan-photos__heading">
        <h4 ref={headingRef} tabIndex={-1}>
          {justCreated && photos.length === 0
            ? "Чернетку збережено — додайте фото"
            : "Фото позиції"}
        </h4>
        <p className="artisan-photos__count">
          {photos.length} з {limits.max_files}
        </p>
      </div>

      {editable ? (
        <>
          <p className="artisan-photos__hint">
            JPEG, PNG або WebP, до {formatMegabytes(limits.max_bytes)} кожне.
            Перше фото стане обкладинкою.
          </p>
          <p className="artisan-photos__hint">
            {photoModerationPrivacyIntro}Детальніше — у{" "}
            <Link href="/privacy">Політиці конфіденційності</Link>.
          </p>
        </>
      ) : null}

      {photos.length > 0 ? (
        <ul className="artisan-photos__grid" aria-label="Додані фото">
          {photos.map((photo, index) => {
            const hasAdvisory =
              photo.moderation_status === "flagged" ||
              photo.moderation_status === "hard" ||
              Boolean(photo.moderation_advisory);

            return (
              <li
                key={photo.id}
                className="artisan-photos__tile"
                data-confirming={photo.id === confirmingId || undefined}
                data-advisory={hasAdvisory || undefined}
              >
                <div className="artisan-photos__tile-media">
                  <ListingPhoto
                    listingId={listing.id}
                    photo={photo}
                    alt={`Фото ${index + 1}: ${listing.title}`}
                  />
                  {index === 0 ? (
                    <span className="artisan-photos__cover">Обкладинка</span>
                  ) : null}
                  {editable ? (
                    <button
                      type="button"
                      className="artisan-photos__delete"
                      aria-label={`Видалити фото ${index + 1}`}
                      disabled={deletingId !== null}
                      onClick={(event) => {
                        deleteTriggerRef.current = event.currentTarget;
                        setConfirmingId(photo.id);
                      }}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        width="20"
                        height="20"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      >
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </button>
                  ) : null}
                </div>
                {hasAdvisory ? (
                  <div className="artisan-photos__advisory">
                    <span className="artisan-photos__advisory-pill">
                      Порада модерації
                    </span>
                    {photo.moderation_advisory ? (
                      <p className="artisan-photos__advisory-text">
                        {photo.moderation_advisory}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {editable && confirmingIndex >= 0 ? (
        <div
          className="artisan-photos__confirm"
          role="group"
          aria-label="Підтвердження видалення"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !deletingId) cancelDelete();
          }}
        >
          <p>Видалити фото {confirmingIndex + 1}? Відновити його не вийде.</p>
          <div className="artisan-photos__confirm-actions">
            <button
              type="button"
              ref={confirmButtonRef}
              className="button button--danger"
              disabled={deletingId !== null}
              onClick={() => {
                if (confirmingId) void confirmDelete(confirmingId);
              }}
            >
              {deletingId ? "Видаляємо..." : "Так, видалити"}
            </button>
            <button
              type="button"
              className="button button--secondary"
              disabled={deletingId !== null}
              onClick={cancelDelete}
            >
              Скасувати
            </button>
          </div>
        </div>
      ) : null}

      {uploads.length > 0 ? (
        <ul className="artisan-photos__uploads" aria-label="Завантаження фото">
          {uploads.map((item) => (
            <li
              key={item.key}
              className={`artisan-photos__upload artisan-photos__upload--${item.status}`}
            >
              <div className="artisan-photos__upload-text">
                <p className="artisan-photos__file-name">{item.file.name}</p>
                <p className="artisan-photos__upload-status">
                  {item.status === "error"
                    ? item.error
                    : item.status === "uploading"
                      ? "Завантажуємо..."
                      : "У черзі"}
                </p>
              </div>
              {item.status === "error" ? (
                <div className="artisan-photos__upload-actions">
                  {item.canRetry ? (
                    <button
                      type="button"
                      className="button button--secondary"
                      aria-label={`Спробувати ще раз: ${item.file.name}`}
                      onClick={() => retryUpload(item)}
                    >
                      Спробувати ще раз
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="button button--ghost"
                    aria-label={`Прибрати: ${item.file.name}`}
                    onClick={() => dismissUpload(item.key)}
                  >
                    Прибрати
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {notice ? (
        <div className="notice notice--warning" role="alert">
          <p>{notice}</p>
        </div>
      ) : null}

      {editable && isFull ? (
        <p className="artisan-photos__hint">
          Додано максимум — {limits.max_files} фото. Щоб додати інше, видаліть
          одне з наявних.
        </p>
      ) : null}

      {editable && !isFull ? (
        <div
          className="artisan-photos__dropzone"
          data-dragging={isDragging || undefined}
        >
          <p className="artisan-photos__drop-hint">
            Перетягніть фото сюди або оберіть на пристрої
          </p>
          <button
            type="button"
            className="button button--primary"
            onClick={() => inputRef.current?.click()}
          >
            Обрати фото
          </button>
          <input
            ref={inputRef}
            type="file"
            className="visually-hidden"
            accept={limits.mime_types.join(",")}
            multiple
            tabIndex={-1}
            aria-label={`Обрати фото: ${listing.title}`}
            onChange={handleInputChange}
          />
        </div>
      ) : null}

      {canGenerateAiPhoto ? (
        <div className="artisan-photos-generate">
          {aiPreview ? (
            <div className="artisan-photos-generate__preview">
              <div className="artisan-photos-generate__header">
                <h5 className="artisan-photos-generate__title">
                  Попередній перегляд згенерованого фото
                </h5>
                <p className="artisan-photos-generate__subtitle">
                  Перевірте якість та вигляд ілюстрації перед тим, як додати її
                  до позиції.
                </p>
              </div>

              <div className="artisan-photos-generate__preview-frame">
                <img
                  src={aiPreview.preview_data_url}
                  alt={`Попередній перегляд: ${listing.title}`}
                  className="artisan-photos-generate__preview-image"
                />
              </div>

              <p className="artisan-photos-generate__remaining">
                Залишилось спроб на сьогодні: {remaining} із {dailyLimit}
              </p>

              {isQuotaExhausted ? (
                <div
                  className="artisan-photos-generate__quota-exhausted"
                  role="alert"
                >
                  <p>{exhaustedMessage}</p>
                </div>
              ) : isLowRemaining && remaining !== undefined ? (
                <div
                  className="artisan-photos-generate__quota-warning"
                  role="status"
                >
                  <p>
                    Наближається денний ліміт: залишилось{" "}
                    {formatGenerationCountUk(remaining)} із {dailyLimit} на
                    сьогодні.
                  </p>
                </div>
              ) : null}

              {aiError && !isQuotaExhausted ? (
                <div
                  className="notice notice--warning artisan-photos-generate__error"
                  role="alert"
                >
                  <p>{aiError}</p>
                </div>
              ) : null}

              <div className="artisan-photos-generate__preview-actions">
                <button
                  type="button"
                  className="button button--primary"
                  disabled={aiAttaching || aiGenerating}
                  onClick={() => void handleAttachPhoto()}
                >
                  {aiAttaching ? "Додаємо..." : "Додати фото"}
                </button>
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={aiAttaching || aiGenerating || isQuotaExhausted}
                  onClick={() => void handleGeneratePhoto()}
                >
                  {aiGenerating ? "Генеруємо..." : "Згенерувати ще раз"}
                </button>
                <button
                  type="button"
                  className="button button--ghost"
                  disabled={aiAttaching || aiGenerating}
                  onClick={handleCancelPreview}
                >
                  Скасувати
                </button>
              </div>
            </div>
          ) : (
            <div className="artisan-photos-generate__form">
              <div className="artisan-photos-generate__header">
                <h5 className="artisan-photos-generate__title">
                  Створити фото за допомогою ШІ
                </h5>
                <p className="artisan-photos-generate__subtitle">
                  Згенеруйте ілюстрацію на основі назви, опису та категорії
                  позиції.
                </p>
              </div>

              {isQuotaExhausted ? (
                <div
                  className="artisan-photos-generate__quota-exhausted"
                  role="alert"
                >
                  <p>{exhaustedMessage}</p>
                </div>
              ) : isLowRemaining && remaining !== undefined ? (
                <div
                  className="artisan-photos-generate__quota-warning"
                  role="status"
                >
                  <p>
                    Наближається денний ліміт: залишилось{" "}
                    {formatGenerationCountUk(remaining)} із {dailyLimit} на
                    сьогодні.
                  </p>
                </div>
              ) : null}

              <p className="artisan-photos-generate__privacy">
                {ARTISAN_AI_IMAGE_GEN_PRIVACY}
              </p>

              <label className="artisan-photos-generate__consent">
                <input
                  type="checkbox"
                  checked={aiConsent}
                  onChange={(event) => setAiConsent(event.target.checked)}
                  disabled={aiGenerating}
                />
                <span>{ARTISAN_AI_IMAGE_GEN_CONSENT}</span>
              </label>

              <div className="artisan-photos-generate__field">
                <label
                  htmlFor={`artisan-photo-ai-note-${listing.id}`}
                  className="artisan-photos-generate__label"
                >
                  Побажання до фото (необов’язково)
                </label>
                <input
                  id={`artisan-photo-ai-note-${listing.id}`}
                  type="text"
                  className="artisan-cabinet__control artisan-photos-generate__input"
                  placeholder="Наприклад: природне світло, дерев’яний стіл, спокійна атмосфера"
                  maxLength={500}
                  value={aiNote}
                  onChange={(event) => setAiNote(event.target.value)}
                  disabled={aiGenerating}
                />
              </div>

              {aiError && !isQuotaExhausted ? (
                <div
                  className="notice notice--warning artisan-photos-generate__error"
                  role="alert"
                >
                  <p>{aiError}</p>
                </div>
              ) : null}

              <button
                type="button"
                className="button button--secondary artisan-photos-generate__submit"
                disabled={!aiConsent || aiGenerating || isQuotaExhausted}
                onClick={() => void handleGeneratePhoto()}
              >
                {aiGenerating ? (
                  <>
                    <span
                      className="artisan-photos-generate__spinner"
                      aria-hidden="true"
                    />
                    <span>Генеруємо...</span>
                  </>
                ) : (
                  "Згенерувати фото"
                )}
              </button>
            </div>
          )}
        </div>
      ) : null}

      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
    </section>
  );
}
