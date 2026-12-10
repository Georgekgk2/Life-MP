"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  ArtisanApiError,
  createArtisanListing,
  getArtisanListings,
  getArtisanProfile,
  logoutArtisan,
  submitArtisanListing,
  updateArtisanListing,
  updateArtisanProfile,
  type ArtisanProfileResponse,
  type VendorListing,
} from "@/lib/artisan-api";
import {
  artisanListingSchema,
  artisanListingStateLabels,
  artisanListingTypeLabels,
  artisanProfileUpdateSchema,
  artisanServiceFormatLabels,
  artisanVendorStatusLabels,
  isArtisanCategorySlug,
  type ArtisanCategorySlug,
  type ArtisanListingState,
  type ArtisanListingType,
  type ArtisanServiceFormat,
} from "@/schema/artisan-cabinet";
import { vendorCategoryOptions } from "@/schema/vendor-product";

type CabinetFilter =
  "all" | "draft" | "review" | "changes_requested" | "approved";

type ListingFormState = {
  type: ArtisanListingType;
  title: string;
  categorySlug: ArtisanCategorySlug | "";
  description: string;
  priceUah: string;
  serviceFormat: ArtisanServiceFormat | "";
  duration: string;
};

type ListingFormErrors = Partial<Record<keyof ListingFormState, string>>;

type ProfileFormState = {
  displayName: string;
  location: string;
  summary: string;
};

type ProfileFormErrors = Partial<Record<keyof ProfileFormState, string>>;

type ListingEditorState =
  { kind: "create" } | { kind: "edit"; listingId: string } | null;

const EMPTY_LISTING_FORM: ListingFormState = {
  type: "product",
  title: "",
  categorySlug: "",
  description: "",
  priceUah: "",
  serviceFormat: "",
  duration: "",
};

const FILTERS: { value: CabinetFilter; label: string }[] = [
  { value: "all", label: "Усі" },
  { value: "draft", label: "Чернетки" },
  { value: "review", label: "На перевірці" },
  { value: "changes_requested", label: "Потрібні зміни" },
  { value: "approved", label: "Схвалені" },
];

function matchesFilter(
  state: ArtisanListingState,
  filter: CabinetFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "draft") return state === "draft";
  if (filter === "review") {
    return state === "submitted" || state === "under_review";
  }
  if (filter === "changes_requested") return state === "changes_requested";
  return state === "approved" || state === "published";
}

function getStateBadgeModifier(state: ArtisanListingState): string {
  switch (state) {
    case "draft":
      return "draft";
    case "submitted":
    case "under_review":
      return "review";
    case "changes_requested":
      return "changes";
    case "approved":
    case "published":
      return "approved";
    case "rejected":
    case "archived":
      return "muted";
  }
}

function canEditOrSubmit(state: ArtisanListingState): boolean {
  return state === "draft" || state === "changes_requested";
}

function formatPriceUah(priceUah: number | null): string {
  if (priceUah === null) return "Ціну не вказано";
  const grouped = String(priceUah).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  return `${grouped}\u00a0₴`;
}

function getCategoryLabel(categorySlug: string | null): string {
  if (!categorySlug) return "Категорію не вказано";
  return (
    vendorCategoryOptions.find((option) => option.value === categorySlug)
      ?.label ?? "Категорію не вказано"
  );
}

export function ArtisanCabinetDashboard() {
  const router = useRouter();
  const [viewState, setViewState] = useState<
    "loading" | "unauthenticated" | "error" | "ready"
  >("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [profileData, setProfileData] = useState<ArtisanProfileResponse | null>(
    null,
  );
  const [listings, setListings] = useState<VendorListing[]>([]);
  const [filter, setFilter] = useState<CabinetFilter>("all");

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Profile editor state
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState<ProfileFormState>({
    displayName: "",
    location: "",
    summary: "",
  });
  const [profileErrors, setProfileErrors] = useState<ProfileFormErrors>({});
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Listing editor state
  const [editor, setEditor] = useState<ListingEditorState>(null);
  const [listingForm, setListingForm] =
    useState<ListingFormState>(EMPTY_LISTING_FORM);
  const [listingErrors, setListingErrors] = useState<ListingFormErrors>({});
  const [isSavingListing, setIsSavingListing] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const editorTriggerRef = useRef<HTMLButtonElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;

    async function loadCabinet() {
      try {
        const [profile, vendorListings] = await Promise.all([
          getArtisanProfile(),
          getArtisanListings(),
        ]);
        if (!active) return;
        setProfileData(profile);
        setListings(vendorListings);
        setProfileForm({
          displayName: profile.profile.display_name,
          location: profile.profile.location ?? "",
          summary: profile.profile.summary ?? "",
        });
        setViewState("ready");
      } catch (error) {
        if (!active) return;
        if (
          error instanceof ArtisanApiError &&
          (error.status === 401 || error.status === 403)
        ) {
          setViewState("unauthenticated");
        } else if (error instanceof ArtisanApiError) {
          setLoadError(error.message);
          setViewState("error");
        } else {
          setLoadError(
            "Не вдалося завантажити дані кабінету. Спробуйте оновити сторінку.",
          );
          setViewState("error");
        }
      }
    }

    void loadCabinet();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (editor) {
      titleInputRef.current?.focus();
      return;
    }
    const trigger = editorTriggerRef.current;
    editorTriggerRef.current = null;
    trigger?.focus();
  }, [editor]);

  const visibleListings = listings.filter((listing) =>
    matchesFilter(listing.state, filter),
  );

  function openProfileEditor() {
    if (!profileData) return;
    setProfileForm({
      displayName: profileData.profile.display_name,
      location: profileData.profile.location ?? "",
      summary: profileData.profile.summary ?? "",
    });
    setProfileErrors({});
    setActionError(null);
    setStatusMessage(null);
    setIsEditingProfile(true);
  }

  function updateProfileField<Field extends keyof ProfileFormState>(
    field: Field,
    value: ProfileFormState[Field],
  ) {
    setProfileForm((current) => ({ ...current, [field]: value }));
    setProfileErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function handleProfileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError(null);
    setStatusMessage(null);

    const parsed = artisanProfileUpdateSchema.safeParse(profileForm);
    if (!parsed.success) {
      const nextErrors: ProfileFormErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof ProfileFormState | undefined;
        if (field && !nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }
      setProfileErrors(nextErrors);
      return;
    }

    setProfileErrors({});
    setIsSavingProfile(true);

    try {
      const updated = await updateArtisanProfile(parsed.data);
      setProfileData(updated);
      setIsEditingProfile(false);
      setStatusMessage("Профіль майстерні успішно оновлено.");
    } catch (error) {
      if (
        error instanceof ArtisanApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        setViewState("unauthenticated");
      } else if (error instanceof ArtisanApiError) {
        setActionError(error.message);
      } else {
        setActionError("Не вдалося зберегти зміни профілю.");
      }
    } finally {
      setIsSavingProfile(false);
    }
  }

  function updateListingField<Field extends keyof ListingFormState>(
    field: Field,
    value: ListingFormState[Field],
  ) {
    setListingForm((current) => ({ ...current, [field]: value }));
    setListingErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function openCreateEditor(event: MouseEvent<HTMLButtonElement>) {
    editorTriggerRef.current = event.currentTarget;
    setEditor({ kind: "create" });
    setListingForm(EMPTY_LISTING_FORM);
    setListingErrors({});
    setActionError(null);
    setStatusMessage(null);
  }

  function openEditEditor(
    listing: VendorListing,
    event: MouseEvent<HTMLButtonElement>,
  ) {
    if (!canEditOrSubmit(listing.state)) return;
    editorTriggerRef.current = event.currentTarget;
    setEditor({ kind: "edit", listingId: listing.id });
    setListingForm({
      type: listing.listing_type,
      title: listing.title,
      categorySlug:
        listing.category_slug && isArtisanCategorySlug(listing.category_slug)
          ? listing.category_slug
          : "",
      description: listing.description,
      priceUah: listing.price_uah !== null ? String(listing.price_uah) : "",
      serviceFormat: listing.service_format ?? "",
      duration: listing.duration ?? "",
    });
    setListingErrors({});
    setActionError(null);
    setStatusMessage(null);
  }

  function closeEditor() {
    setEditor(null);
    setListingForm(EMPTY_LISTING_FORM);
    setListingErrors({});
    setActionError(null);
  }

  async function handleListingSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError(null);
    setStatusMessage(null);

    const parsed = artisanListingSchema.safeParse({
      type: listingForm.type,
      title: listingForm.title,
      categorySlug: listingForm.categorySlug,
      description: listingForm.description,
      priceUah: Number(listingForm.priceUah),
      serviceFormat: listingForm.serviceFormat || undefined,
      duration: listingForm.duration || undefined,
    });

    if (!parsed.success) {
      const nextErrors: ListingFormErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof ListingFormState | undefined;
        if (field && !nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }
      setListingErrors(nextErrors);
      return;
    }

    setListingErrors({});
    setIsSavingListing(true);

    try {
      if (editor?.kind === "edit") {
        const updated = await updateArtisanListing(
          editor.listingId,
          parsed.data,
        );
        setListings((current) =>
          current.map((item) => (item.id === updated.id ? updated : item)),
        );
        setStatusMessage("Зміни у чернетці збережено.");
      } else {
        const created = await createArtisanListing(parsed.data);
        setListings((current) => [created, ...current]);
        setStatusMessage(
          "Чернетку створено. Коли позиція буде готова, надішліть її на модерацію.",
        );
      }
      setFilter("all");
      setEditor(null);
      setListingForm(EMPTY_LISTING_FORM);
    } catch (error) {
      if (
        error instanceof ArtisanApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        setViewState("unauthenticated");
      } else if (error instanceof ArtisanApiError) {
        setActionError(error.message);
      } else {
        setActionError("Не вдалося зберегти позицію. Спробуйте ще раз.");
      }
    } finally {
      setIsSavingListing(false);
    }
  }

  async function handleSubmitForModeration(listing: VendorListing) {
    setActionError(null);
    setStatusMessage(null);
    setSubmittingId(listing.id);

    try {
      const updated = await submitArtisanListing(listing.id);
      setListings((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      setStatusMessage(
        `Позицію «${updated.title}» надіслано на модерацію. Публікація в каталозі відбувається лише після перевірки відповідності стандартам Life-MP.`,
      );
    } catch (error) {
      if (
        error instanceof ArtisanApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        setViewState("unauthenticated");
      } else if (error instanceof ArtisanApiError) {
        setActionError(error.message);
      } else {
        setActionError("Не вдалося надіслати позицію на модерацію.");
      }
    } finally {
      setSubmittingId(null);
    }
  }

  async function handleLogout() {
    setIsLoggingOut(true);
    setActionError(null);
    try {
      await logoutArtisan();
      router.push("/artisan/login");
    } catch (error) {
      if (error instanceof ArtisanApiError) {
        setActionError(error.message);
      } else {
        setActionError("Не вдалося завершити сесію. Спробуйте ще раз.");
      }
      setIsLoggingOut(false);
    }
  }

  if (viewState === "loading") {
    return (
      <section className="page-section page-section--spacious">
        <div className="page-shell artisan-cabinet">
          <div className="artisan-cabinet__state-card" role="status">
            <p className="artisan-cabinet__eyebrow">Кабінет майстра</p>
            <h1>Завантажуємо ваш кабінет...</h1>
            <p>Перевіряємо активну сесію та завантажуємо дані майстерні.</p>
          </div>
        </div>
      </section>
    );
  }

  if (viewState === "unauthenticated") {
    return (
      <section className="page-section page-section--spacious">
        <div className="page-shell artisan-cabinet">
          <div className="artisan-cabinet__state-card">
            <p className="artisan-cabinet__eyebrow">Кабінет майстра</p>
            <h1>Увійдіть у кабінет майстра</h1>
            <p>
              Щоб керувати профілем майстерні, додавати вироби або послуги та
              надсилати їх на перевірку, увійдіть у свій обліковий запис або
              зареєструйте нову майстерню.
            </p>
            <div className="artisan-cabinet__state-actions">
              <Link
                href="/artisan/login"
                className="button button--primary button--lg"
              >
                Увійти в кабінет
              </Link>
              <Link
                href="/artisan/register"
                className="button button--secondary button--lg"
              >
                Зареєструвати кабінет майстра
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (viewState === "error" || !profileData) {
    return (
      <section className="page-section page-section--spacious">
        <div className="page-shell artisan-cabinet">
          <div className="artisan-cabinet__state-card" role="alert">
            <p className="artisan-cabinet__eyebrow">Кабінет майстра</p>
            <h1>Не вдалося відкрити кабінет</h1>
            <p>
              {loadError ??
                "Виникла тимчасова помилка під час завантаження даних."}
            </p>
            <div className="artisan-cabinet__state-actions">
              <button
                type="button"
                className="button button--primary"
                onClick={() => window.location.reload()}
              >
                Спробувати ще раз
              </button>
              <Link href="/artisan/login" className="button button--secondary">
                Повернутися до входу
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const vendorStatusLabel =
    artisanVendorStatusLabels[profileData.vendor.status] ??
    profileData.vendor.status;

  return (
    <section className="page-section page-section--spacious">
      <div className="page-shell artisan-cabinet">
        <header className="artisan-cabinet__header">
          <div className="artisan-cabinet__intro">
            <p className="artisan-cabinet__eyebrow">Кабінет майстра</p>
            <h1>{profileData.vendor.name}</h1>
            <p className="artisan-cabinet__lead">
              Керуйте профілем майстерні, створюйте чернетки виробів і послуг та
              надсилайте їх на дбайливу модерацію.
            </p>
          </div>
          <div className="artisan-cabinet__header-actions">
            <button
              type="button"
              className="button button--secondary button--sm"
              onClick={handleLogout}
              disabled={isLoggingOut}
            >
              {isLoggingOut ? "Виходимо..." : "Вийти"}
            </button>
          </div>
        </header>

        {statusMessage ? (
          <p
            className="artisan-cabinet__status-banner"
            role="status"
            aria-live="polite"
          >
            {statusMessage}
          </p>
        ) : null}

        {actionError ? (
          <div className="notice notice--warning" role="alert">
            <p>{actionError}</p>
          </div>
        ) : null}

        {/* Workshop Profile Card */}
        <section
          className="artisan-cabinet__profile-card"
          aria-labelledby="artisan-profile-heading"
        >
          <div className="artisan-cabinet__profile-top">
            <div className="artisan-cabinet__profile-meta">
              <div className="artisan-cabinet__profile-title-row">
                <h2 id="artisan-profile-heading">
                  {profileData.profile.display_name}
                </h2>
                <span className="artisan-cabinet__status-pill artisan-cabinet__status-pill--approved">
                  {vendorStatusLabel}
                </span>
              </div>
              <p className="artisan-cabinet__handle">
                @{profileData.vendor.handle}
                {profileData.profile.location
                  ? ` · ${profileData.profile.location}`
                  : ""}
              </p>
              <p className="artisan-cabinet__summary">
                {profileData.profile.summary ||
                  "Додайте короткий опис вашої майстерні, щоб покупці краще познайомилися з вашим ремеслом."}
              </p>
            </div>
            {!isEditingProfile ? (
              <button
                type="button"
                className="button button--secondary button--sm"
                onClick={openProfileEditor}
              >
                Редагувати профіль
              </button>
            ) : null}
          </div>

          {isEditingProfile ? (
            <form
              className="artisan-cabinet__profile-form"
              aria-label="Редагування профілю майстерні"
              noValidate
              onSubmit={handleProfileSubmit}
            >
              <div className="artisan-cabinet__fields">
                <div className="form-group">
                  <label
                    htmlFor="artisan-profile-display-name"
                    className="artisan-cabinet__label"
                  >
                    Ім’я майстра або публічна назва{" "}
                    <span className="artisan-cabinet__required">*</span>
                  </label>
                  <input
                    id="artisan-profile-display-name"
                    type="text"
                    required
                    maxLength={100}
                    className="artisan-cabinet__control"
                    value={profileForm.displayName}
                    onChange={(e) =>
                      updateProfileField("displayName", e.target.value)
                    }
                    aria-invalid={
                      profileErrors.displayName ? "true" : undefined
                    }
                    aria-describedby={
                      profileErrors.displayName
                        ? "artisan-profile-display-name-error"
                        : undefined
                    }
                  />
                  {profileErrors.displayName ? (
                    <p
                      id="artisan-profile-display-name-error"
                      className="artisan-cabinet__field-error"
                    >
                      {profileErrors.displayName}
                    </p>
                  ) : null}
                </div>

                <div className="form-group">
                  <label
                    htmlFor="artisan-profile-location"
                    className="artisan-cabinet__label"
                  >
                    Місто або регіон
                  </label>
                  <input
                    id="artisan-profile-location"
                    type="text"
                    maxLength={120}
                    className="artisan-cabinet__control"
                    placeholder="Львів"
                    value={profileForm.location}
                    onChange={(e) =>
                      updateProfileField("location", e.target.value)
                    }
                    aria-invalid={profileErrors.location ? "true" : undefined}
                    aria-describedby={
                      profileErrors.location
                        ? "artisan-profile-location-error"
                        : undefined
                    }
                  />
                  {profileErrors.location ? (
                    <p
                      id="artisan-profile-location-error"
                      className="artisan-cabinet__field-error"
                    >
                      {profileErrors.location}
                    </p>
                  ) : null}
                </div>

                <div className="form-group artisan-cabinet__field-full">
                  <label
                    htmlFor="artisan-profile-summary"
                    className="artisan-cabinet__label"
                  >
                    Опис майстерні
                  </label>
                  <textarea
                    id="artisan-profile-summary"
                    rows={3}
                    maxLength={1000}
                    className="artisan-cabinet__control artisan-cabinet__textarea"
                    value={profileForm.summary}
                    onChange={(e) =>
                      updateProfileField("summary", e.target.value)
                    }
                    aria-invalid={profileErrors.summary ? "true" : undefined}
                    aria-describedby={
                      profileErrors.summary
                        ? "artisan-profile-summary-error"
                        : undefined
                    }
                  />
                  {profileErrors.summary ? (
                    <p
                      id="artisan-profile-summary-error"
                      className="artisan-cabinet__field-error"
                    >
                      {profileErrors.summary}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="artisan-cabinet__form-actions">
                <button
                  type="submit"
                  className="button button--primary button--sm"
                  disabled={isSavingProfile}
                  aria-busy={isSavingProfile || undefined}
                >
                  {isSavingProfile ? "Зберігаємо..." : "Зберегти профіль"}
                </button>
                <button
                  type="button"
                  className="button button--secondary button--sm"
                  onClick={() => setIsEditingProfile(false)}
                  disabled={isSavingProfile}
                >
                  Скасувати
                </button>
              </div>
            </form>
          ) : null}
        </section>

        {/* Listings Workspace */}
        <section
          className="artisan-cabinet__workspace"
          aria-labelledby="artisan-listings-heading"
        >
          <div className="artisan-cabinet__workspace-heading">
            <div>
              <p className="artisan-cabinet__eyebrow">Каталог майстерні</p>
              <h2 id="artisan-listings-heading">Вироби та послуги</h2>
            </div>
            <button
              type="button"
              className="button button--primary"
              onClick={openCreateEditor}
            >
              Додати позицію
            </button>
          </div>

          <div
            className="artisan-cabinet__filters"
            role="group"
            aria-label="Фільтр позицій за статусом"
          >
            {FILTERS.map((option) => {
              const count = listings.filter((listing) =>
                matchesFilter(listing.state, option.value),
              ).length;

              return (
                <button
                  key={option.value}
                  type="button"
                  className="artisan-cabinet__filter"
                  aria-pressed={filter === option.value}
                  onClick={() => setFilter(option.value)}
                >
                  <span>{option.label}</span>
                  <span className="artisan-cabinet__filter-count">{count}</span>
                </button>
              );
            })}
          </div>

          {listings.length === 0 ? (
            <div className="artisan-cabinet__empty">
              <h3>Додайте перший виріб або послугу</h3>
              <p>
                Створіть чернетку з описом матеріалів і вартості, а коли будете
                готові — надішліть її на перевірку команді Life-MP.
              </p>
              <button
                type="button"
                className="button button--primary button--sm"
                onClick={openCreateEditor}
              >
                Створити першу чернетку
              </button>
            </div>
          ) : visibleListings.length === 0 ? (
            <p className="artisan-cabinet__empty-filter">
              У цьому статусі поки немає позицій.
            </p>
          ) : (
            <ul
              className="artisan-cabinet__list"
              aria-label="Позиції майстерні"
            >
              {visibleListings.map((listing) => {
                const editable = canEditOrSubmit(listing.state);
                const isSubmittingThis = submittingId === listing.id;
                const badgeMod = getStateBadgeModifier(listing.state);

                return (
                  <li className="artisan-cabinet__list-item" key={listing.id}>
                    <article className="artisan-cabinet__listing">
                      <div className="artisan-cabinet__listing-content">
                        <div className="artisan-cabinet__listing-heading">
                          <h3>{listing.title}</h3>
                          <span
                            className={`artisan-cabinet__type-badge artisan-cabinet__type-badge--${listing.listing_type}`}
                          >
                            {artisanListingTypeLabels[listing.listing_type]}
                          </span>
                          <span
                            className={`artisan-cabinet__status-pill artisan-cabinet__status-pill--${badgeMod}`}
                          >
                            {artisanListingStateLabels[listing.state]}
                          </span>
                        </div>

                        <p className="artisan-cabinet__category">
                          <span>{getCategoryLabel(listing.category_slug)}</span>
                          {listing.listing_type === "service" &&
                          listing.service_format ? (
                            <span>
                              {" "}
                              •{" "}
                              {
                                artisanServiceFormatLabels[
                                  listing.service_format
                                ]
                              }
                            </span>
                          ) : null}
                          {listing.listing_type === "service" &&
                          listing.duration ? (
                            <span> • {listing.duration}</span>
                          ) : null}
                        </p>

                        <p className="artisan-cabinet__description">
                          {listing.description}
                        </p>
                        <p className="artisan-cabinet__price">
                          {formatPriceUah(listing.price_uah)}
                        </p>
                      </div>

                      <div className="artisan-cabinet__listing-actions">
                        {editable ? (
                          <>
                            <button
                              type="button"
                              className="button button--secondary button--sm"
                              onClick={(event) =>
                                openEditEditor(listing, event)
                              }
                              aria-label={`Редагувати: ${listing.title}`}
                            >
                              Редагувати
                            </button>
                            <button
                              type="button"
                              className="button button--primary button--sm"
                              onClick={() => handleSubmitForModeration(listing)}
                              disabled={isSubmittingThis}
                              aria-busy={isSubmittingThis || undefined}
                              aria-label={`Надіслати на модерацію: ${listing.title}`}
                            >
                              {isSubmittingThis
                                ? "Надсилаємо..."
                                : "Надіслати на модерацію"}
                            </button>
                          </>
                        ) : (
                          <span className="artisan-cabinet__readonly">
                            {listing.state === "submitted" ||
                            listing.state === "under_review"
                              ? "Очікує рішення модератора"
                              : "Редагування недоступне для цього статусу"}
                          </span>
                        )}
                      </div>
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Create / Edit Listing Form */}
        {editor ? (
          <section
            className="artisan-cabinet__editor"
            aria-labelledby="artisan-listing-editor-title"
          >
            <div className="artisan-cabinet__editor-heading">
              <div>
                <p className="artisan-cabinet__eyebrow">
                  {editor.kind === "edit"
                    ? "Редагування чернетки"
                    : "Нова позиція"}
                </p>
                <h2 id="artisan-listing-editor-title">
                  {editor.kind === "edit"
                    ? "Редагувати позицію"
                    : "Створити чернетку виробу чи послуги"}
                </h2>
              </div>
              <p>
                Нова позиція зберігається як чернетка і не з’являється у
                відкритому каталозі до схвалення модерацією.
              </p>
            </div>

            <form
              className="artisan-cabinet__form"
              aria-label="Форма створення або редагування позиції"
              noValidate
              onSubmit={handleListingSubmit}
            >
              <div className="artisan-cabinet__fields">
                <div className="form-group artisan-cabinet__field-full">
                  <span className="artisan-cabinet__label">Тип позиції</span>
                  <div
                    className="artisan-cabinet__type-options"
                    role="radiogroup"
                    aria-label="Тип позиції"
                  >
                    <label className="artisan-cabinet__type-option">
                      <input
                        type="radio"
                        name="artisan-listing-type"
                        value="product"
                        checked={listingForm.type === "product"}
                        onChange={() => updateListingField("type", "product")}
                      />
                      <span>Виріб</span>
                    </label>
                    <label className="artisan-cabinet__type-option">
                      <input
                        type="radio"
                        name="artisan-listing-type"
                        value="service"
                        checked={listingForm.type === "service"}
                        onChange={() => updateListingField("type", "service")}
                      />
                      <span>Послуга / майстер-клас</span>
                    </label>
                  </div>
                </div>

                <div className="form-group">
                  <label
                    htmlFor="artisan-listing-title"
                    className="artisan-cabinet__label"
                  >
                    {listingForm.type === "service"
                      ? "Назва послуги або майстер-класу"
                      : "Назва виробу"}{" "}
                    <span className="artisan-cabinet__required">*</span>
                  </label>
                  <input
                    id="artisan-listing-title"
                    ref={titleInputRef}
                    type="text"
                    required
                    maxLength={160}
                    className="artisan-cabinet__control"
                    value={listingForm.title}
                    onChange={(e) =>
                      updateListingField("title", e.target.value)
                    }
                    aria-invalid={listingErrors.title ? "true" : undefined}
                    aria-describedby={
                      listingErrors.title
                        ? "artisan-listing-title-error"
                        : undefined
                    }
                  />
                  {listingErrors.title ? (
                    <p
                      id="artisan-listing-title-error"
                      className="artisan-cabinet__field-error"
                    >
                      {listingErrors.title}
                    </p>
                  ) : null}
                </div>

                <div className="form-group">
                  <label
                    htmlFor="artisan-listing-category"
                    className="artisan-cabinet__label"
                  >
                    Категорія{" "}
                    <span className="artisan-cabinet__required">*</span>
                  </label>
                  <select
                    id="artisan-listing-category"
                    required
                    className="artisan-cabinet__control"
                    value={listingForm.categorySlug}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === "" || isArtisanCategorySlug(val)) {
                        updateListingField("categorySlug", val);
                      }
                    }}
                    aria-invalid={
                      listingErrors.categorySlug ? "true" : undefined
                    }
                    aria-describedby={
                      listingErrors.categorySlug
                        ? "artisan-listing-category-error"
                        : undefined
                    }
                  >
                    <option value="">Оберіть категорію</option>
                    {vendorCategoryOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  {listingErrors.categorySlug ? (
                    <p
                      id="artisan-listing-category-error"
                      className="artisan-cabinet__field-error"
                    >
                      {listingErrors.categorySlug}
                    </p>
                  ) : null}
                </div>

                {listingForm.type === "service" ? (
                  <>
                    <div className="form-group">
                      <label
                        htmlFor="artisan-listing-format"
                        className="artisan-cabinet__label"
                      >
                        Формат проведення{" "}
                        <span className="artisan-cabinet__required">*</span>
                      </label>
                      <select
                        id="artisan-listing-format"
                        required
                        className="artisan-cabinet__control"
                        value={listingForm.serviceFormat}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (
                            val === "" ||
                            val === "offline_studio" ||
                            val === "online" ||
                            val === "on_site"
                          ) {
                            updateListingField("serviceFormat", val);
                          }
                        }}
                        aria-invalid={
                          listingErrors.serviceFormat ? "true" : undefined
                        }
                        aria-describedby={
                          listingErrors.serviceFormat
                            ? "artisan-listing-format-error"
                            : undefined
                        }
                      >
                        <option value="">Оберіть формат</option>
                        <option value="offline_studio">
                          Офлайн у майстерні
                        </option>
                        <option value="online">Онлайн</option>
                        <option value="on_site">Виїзна послуга</option>
                      </select>
                      {listingErrors.serviceFormat ? (
                        <p
                          id="artisan-listing-format-error"
                          className="artisan-cabinet__field-error"
                        >
                          {listingErrors.serviceFormat}
                        </p>
                      ) : null}
                    </div>

                    <div className="form-group">
                      <label
                        htmlFor="artisan-listing-duration"
                        className="artisan-cabinet__label"
                      >
                        Тривалість{" "}
                        <span className="artisan-cabinet__required">*</span>
                      </label>
                      <input
                        id="artisan-listing-duration"
                        type="text"
                        required
                        maxLength={50}
                        className="artisan-cabinet__control"
                        placeholder="наприклад, 2 години"
                        value={listingForm.duration}
                        onChange={(e) =>
                          updateListingField("duration", e.target.value)
                        }
                        aria-invalid={
                          listingErrors.duration ? "true" : undefined
                        }
                        aria-describedby={
                          listingErrors.duration
                            ? "artisan-listing-duration-error"
                            : undefined
                        }
                      />
                      {listingErrors.duration ? (
                        <p
                          id="artisan-listing-duration-error"
                          className="artisan-cabinet__field-error"
                        >
                          {listingErrors.duration}
                        </p>
                      ) : null}
                    </div>
                  </>
                ) : null}

                <div className="form-group artisan-cabinet__field-full">
                  <label
                    htmlFor="artisan-listing-description"
                    className="artisan-cabinet__label"
                  >
                    {listingForm.type === "service"
                      ? "Опис послуги або програми"
                      : "Опис виробу"}{" "}
                    <span className="artisan-cabinet__required">*</span>
                  </label>
                  <textarea
                    id="artisan-listing-description"
                    required
                    maxLength={5000}
                    rows={4}
                    className="artisan-cabinet__control artisan-cabinet__textarea"
                    value={listingForm.description}
                    onChange={(e) =>
                      updateListingField("description", e.target.value)
                    }
                    aria-invalid={
                      listingErrors.description ? "true" : undefined
                    }
                    aria-describedby={
                      listingErrors.description
                        ? "artisan-listing-description-error"
                        : undefined
                    }
                  />
                  {listingErrors.description ? (
                    <p
                      id="artisan-listing-description-error"
                      className="artisan-cabinet__field-error"
                    >
                      {listingErrors.description}
                    </p>
                  ) : null}
                </div>

                <div className="form-group">
                  <label
                    htmlFor="artisan-listing-price"
                    className="artisan-cabinet__label"
                  >
                    {listingForm.type === "service"
                      ? "Вартість послуги, гривні"
                      : "Ціна, гривні"}{" "}
                    <span className="artisan-cabinet__required">*</span>
                  </label>
                  <input
                    id="artisan-listing-price"
                    type="number"
                    required
                    min={1}
                    max={100000}
                    step={1}
                    inputMode="numeric"
                    className="artisan-cabinet__control"
                    value={listingForm.priceUah}
                    onChange={(e) =>
                      updateListingField("priceUah", e.target.value)
                    }
                    aria-invalid={listingErrors.priceUah ? "true" : undefined}
                    aria-describedby={
                      listingErrors.priceUah
                        ? "artisan-listing-price-error"
                        : undefined
                    }
                  />
                  {listingErrors.priceUah ? (
                    <p
                      id="artisan-listing-price-error"
                      className="artisan-cabinet__field-error"
                    >
                      {listingErrors.priceUah}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="artisan-cabinet__form-actions">
                <button
                  type="submit"
                  className="button button--primary"
                  disabled={isSavingListing}
                  aria-busy={isSavingListing || undefined}
                >
                  {isSavingListing
                    ? "Зберігаємо..."
                    : editor.kind === "edit"
                      ? "Зберегти зміни"
                      : "Зберегти чернетку"}
                </button>
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={closeEditor}
                  disabled={isSavingListing}
                >
                  Скасувати
                </button>
              </div>
            </form>
          </section>
        ) : null}
      </div>
    </section>
  );
}
