"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type MouseEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { ArtisanListingCard, canEdit } from "@/components/artisan-listing-card";
import cabinetStyles from "@/components/artisan-cabinet-v3.module.css";
import { ArtisanListingFilters } from "@/components/artisan-listing-filters";
import {
  ContactEditor,
  WorkshopContacts,
} from "@/components/workshop-contacts";
import { parseContactForm, type ContactDraft } from "@/lib/public-contacts";
import { ListingPhoto } from "@/components/artisan-listing-photos";
import { ArtisanInquiriesPanel } from "@/components/artisan-inquiries-panel";
import {
  ArtisanAiAssistant,
  jumpToArtisanAssistant,
} from "@/components/artisan-ai-assistant";
import { ArtisanAiWidget } from "@/components/artisan-ai-widget";
import {
  ARTISAN_AI_DRAFT_CONSENT,
  ARTISAN_AI_DRAFT_PRIVACY,
} from "@/components/artisan-ai-disclosure";
import { formatHryvnia } from "@/formatters";
import {
  formatGroupParticipantCount,
  formatListingEditorPrice,
} from "@/lib/listing-editor-preview";
import {
  loadArtisanAiHidden,
  saveArtisanAiHidden,
} from "@/lib/artisan-ai-visibility";
import {
  ArtisanApiError,
  createArtisanListing,
  deleteArtisanListing,
  deleteListingPhoto,
  generateArtisanAiDraft,
  getArtisanListings,
  getArtisanProfile,
  logoutArtisan,
  replaceListing,
  restorePublishedArtisanListing,
  submitArtisanListing,
  withdrawArtisanListing,
  updateArtisanListing,
  updateArtisanProfile,
  uploadListingPhoto as uploadArtisanListingMedia,
  type ArtisanProfileResponse,
  type VendorListing,
} from "@/lib/artisan-api";
import {
  clearListingDraft,
  loadArtisanPrefs,
  loadListingDraft,
  saveArtisanPrefs,
  saveListingDraft,
  type ArtisanListingDraft,
  type ArtisanPrefs,
} from "@/lib/artisan-draft-storage";
import {
  focusFirstInvalidField,
  VALIDATION_SUMMARY_MESSAGE,
} from "@/lib/form-validation-scroll";
import { ArtisanProfilePhoto } from "@/components/artisan-profile-photo";
import { fitPhotoToLimit, tooLargeMessage } from "@/lib/photo-file";
import {
  artisanListingSchema,
  artisanMediaUploadSchema,
  artisanProfileUpdateSchema,
  artisanServiceFormatLabels,
  artisanServiceFormatSchema,
  artisanServiceParticipationLabels,
  artisanServiceParticipationSchema,
  artisanServicePriceUnitLabels,
  artisanServicePriceUnitSchema,
  artisanVendorStatusLabels,
  isArtisanCategorySlug,
  MAX_ARTISAN_PRICE_VARIANTS,
  type ArtisanListingMedia,
  type ArtisanMediaUpload,
} from "@/schema/artisan-cabinet";
import { vendorCategoryOptions } from "@/schema/vendor-product";
import {
  DEFAULT_LISTING_FILTERS,
  filterArtisanListings,
  type ListingFilters,
} from "@/lib/artisan-listing-filters";

type CabinetFilter =
  "all" | "draft" | "review" | "changes_requested" | "approved";

type ListingFormState = ArtisanListingDraft;

type VariantField =
  `priceVariants.${number}.${"label" | "priceUah" | "description"}`;
type ListingFormField = keyof ListingFormState | VariantField;
type ListingFormErrors = Partial<Record<ListingFormField, string>>;

type ProfileFormState = {
  displayName: string;
  location: string;
  summary: string;
};

type ProfileFormErrors = Partial<Record<keyof ProfileFormState, string>>;

type ListingEditorState =
  | {
      kind: "create";
      savedDraft?: { listingId: string; form: ListingFormState };
    }
  | { kind: "edit"; listingId: string }
  | null;

type DraftPhoto = { file: File; url: string };
type AiMode = Parameters<typeof generateArtisanAiDraft>[0]["mode"];

const DURATION_CHIPS = ["1 год", "1.5 год", "2 год", "3 год"];
const DRAFT_PHOTO_ACCEPT =
  "image/jpeg,image/png,image/webp,image/heic,image/heif";
const DRAFT_PHOTO_EXTENSION = /\.(jpe?g|png|webp|heic|heif)$/i;
const MAX_PREVIEW_BYTES = 40 * 1024 * 1024;

const PROFILE_FIELD_ORDER = [
  { field: "displayName", id: "artisan-profile-display-name" },
  { field: "location", id: "artisan-profile-location" },
  { field: "summary", id: "artisan-profile-summary" },
] as const;

const LISTING_FIELD_ORDER = [
  { field: "type", id: "artisan-listing-type-product" },
  { field: "title", id: "artisan-listing-title" },
  { field: "categorySlug", id: "artisan-listing-category" },
  { field: "serviceFormats", id: "artisan-listing-format-offline_studio" },
  { field: "duration", id: "artisan-listing-duration" },
  {
    field: "serviceParticipation",
    id: "artisan-listing-participation-individual",
  },
  { field: "minParticipants", id: "artisan-listing-minParticipants" },
  { field: "maxParticipants", id: "artisan-listing-maxParticipants" },
  { field: "priceUnit", id: "artisan-listing-price-unit-per_person" },
  { field: "description", id: "artisan-listing-description" },
  ...Array.from({ length: MAX_ARTISAN_PRICE_VARIANTS }, (_, index) =>
    (["label", "priceUah"] as const).map((field) => ({
      field: `priceVariants.${index}.${field}`,
      id: `artisan-listing-variant-${index}-${field}`,
    })),
  ).flat(),
  { field: "priceVariants", id: "artisan-listing-add-variant" },
  { field: "priceUah", id: "artisan-listing-price" },
] as const;

const EMPTY_LISTING_FORM: ListingFormState = {
  type: "product",
  title: "",
  categorySlug: "",
  description: "",
  priceUah: "",
  priceVariants: [],
  serviceFormats: [],
  duration: "",
  serviceParticipation: [],
  minParticipants: "",
  maxParticipants: "",
  priceUnit: "",
};

function getListingPrefs(listing: VendorListing): ArtisanPrefs {
  return {
    type: listing.listing_type,
    categorySlug:
      listing.category_slug && isArtisanCategorySlug(listing.category_slug)
        ? listing.category_slug
        : "",
    serviceFormats:
      listing.listing_type === "service" ? listing.service_formats : [],
    duration:
      listing.listing_type === "service" ? (listing.duration ?? "") : "",
  };
}

function getListingForm(listing: VendorListing): ListingFormState {
  return {
    ...getListingPrefs(listing),
    title: listing.title,
    description: listing.description,
    priceUah: listing.price_uah === null ? "" : String(listing.price_uah),
    priceVariants:
      listing.price_variants?.map(
        ({ label, price_uah, free, description }) => ({
          label,
          priceUah: String(price_uah),
          free: free ?? price_uah === 0,
          description: description ?? "",
        }),
      ) ?? [],
    serviceParticipation: listing.service_participation ?? [],
    minParticipants: String(listing.min_participants ?? ""),
    maxParticipants: String(listing.max_participants ?? ""),
    priceUnit: listing.price_unit ?? "",
  };
}

function toggleChoice<Value>(
  values: Value[],
  value: Value,
  checked: boolean,
): Value[] {
  return checked
    ? [...values, value]
    : values.filter((option) => option !== value);
}

function optionalNumber(value: string): number | undefined {
  return value.trim() === "" ? undefined : Number(value);
}

function getMostRecentListing(
  listings: VendorListing[],
): VendorListing | undefined {
  let newest = listings[0];
  let newestTimestamp = -Infinity;
  for (const listing of listings) {
    if ("created_at" in listing && typeof listing.created_at === "string") {
      const timestamp = Date.parse(listing.created_at);
      if (timestamp > newestTimestamp) {
        newest = listing;
        newestTimestamp = timestamp;
      }
    }
  }
  return newest;
}

const FILTERS: { value: CabinetFilter; label: string }[] = [
  { value: "all", label: "Усі" },
  { value: "draft", label: "Чернетки" },
  { value: "review", label: "На перевірці" },
  { value: "changes_requested", label: "Потрібні зміни" },
  { value: "approved", label: "Схвалені" },
];

function matchesFilter(
  listing: Pick<VendorListing, "state" | "published_version">,
  filter: CabinetFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "draft") return listing.state === "draft";
  if (filter === "review") {
    return listing.state === "submitted" || listing.state === "under_review";
  }
  if (filter === "changes_requested")
    return listing.state === "changes_requested";
  return (
    listing.state === "approved" ||
    listing.state === "published" ||
    !!listing.published_version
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
  const [listingFilters, setListingFilters] = useState<ListingFilters>(
    DEFAULT_LISTING_FILTERS,
  );
  const [mediaUpload, setMediaUpload] = useState<ArtisanMediaUpload>(() =>
    artisanMediaUploadSchema.parse({}),
  );
  const [aiDraftEnabled, setAiDraftEnabled] = useState(false);
  const [aiAssistantEnabled, setAiAssistantEnabled] = useState(false);
  const [aiAssistanceHidden, setAiAssistanceHidden] = useState(false);
  const [openPhotosId, setOpenPhotosId] = useState<string | null>(null);
  const [uploadingIds, setUploadingIds] = useState<string[]>([]);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Profile editor state
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [contacts, setContacts] = useState<ContactDraft>({});
  const [contactError, setContactError] = useState<{
    field: string;
    message: string;
  } | null>(null);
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
  const [listingSubmitError, setListingSubmitError] = useState<string | null>(
    null,
  );
  const [listingFormDirty, setListingFormDirty] = useState(false);
  const [assistantFocus, setAssistantFocus] = useState<string | undefined>();
  const [draftPhotos, setDraftPhotos] = useState<DraftPhoto[]>([]);
  const [draftPhotoNotice, setDraftPhotoNotice] = useState<string | null>(null);
  const [confirmingPhotoId, setConfirmingPhotoId] = useState<string | null>(
    null,
  );
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null);
  const [aiNote, setAiNote] = useState("");
  const [aiDataConsent, setAiDataConsent] = useState(false);
  const [aiWarnings, setAiWarnings] = useState<string[]>([]);
  const [aiError, setAiError] = useState<{
    mode: AiMode;
    message: string;
  } | null>(null);
  const [generatingAiMode, setGeneratingAiMode] = useState<AiMode | null>(null);
  const [isSavingListing, setIsSavingListing] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [activeCabinetTab, setActiveCabinetTab] = useState<
    "listings" | "inquiries"
  >("listings");
  const [unreadInquiriesCount, setUnreadInquiriesCount] = useState(0);
  const [inquiryChatEnabled, setInquiryChatEnabled] = useState(false);
  const handleInquiryChatEnabledChange = useCallback((enabled: boolean) => {
    setInquiryChatEnabled(enabled);
    if (!enabled) {
      setActiveCabinetTab("listings");
    }
  }, []);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      window.location.hash === "#inquiries"
    ) {
      setActiveCabinetTab("inquiries");
    }
  }, []);

  const editorTriggerRef = useRef<HTMLButtonElement | null>(null);
  const pendingModerationVariantFocusRef = useRef<number | null>(null);
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const editorHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const draftPhotoUrlsRef = useRef(new Set<string>());
  const aiRequestRef = useRef<symbol | null>(null);
  const isGeneratingAi = generatingAiMode !== null;
  const canGenerateDraft = draftPhotos.length > 0 || aiNote.trim() !== "";
  const canImproveDescription =
    listingForm.title.trim() !== "" || listingForm.description.trim() !== "";
  const editorKind = editor?.kind;
  const savedDraft = editor?.kind === "create" ? editor.savedDraft : undefined;
  const vendorId = profileData?.vendor.id;
  const isEditingApproved =
    editor?.kind === "edit" &&
    listings.find((item) => item.id === editor.listingId)?.state === "approved";
  const hasGroup = listingForm.serviceParticipation.includes("group");
  const hasVariants = listingForm.priceVariants.length > 0;

  useEffect(() => {
    setAiDataConsent(false);
  }, [editor?.kind, editor?.kind === "edit" ? editor.listingId : undefined]);
  const variantPrices = listingForm.priceVariants.map(({ priceUah, free }) =>
    free ? 0 : Number(priceUah),
  );
  const startingPrice =
    hasVariants &&
    variantPrices.every(
      (price) => Number.isInteger(price) && price >= 0 && price <= 100_000,
    )
      ? Math.min(...variantPrices)
      : null;
  const hasFreeAndPaidVariants =
    variantPrices.includes(0) && variantPrices.some((price) => price > 0);
  const draftPhotoLimit = Math.min(5, mediaUpload.max_files);
  const editedListing =
    editor?.kind === "edit"
      ? listings.find((listing) => listing.id === editor.listingId)
      : undefined;
  const isEditingPublishedVersion =
    isEditingApproved || !!editedListing?.published_version;
  const editedListingPhotos = editedListing?.media ?? [];
  const confirmingPhotoIndex = editedListingPhotos.findIndex(
    (photo) => photo.id === confirmingPhotoId,
  );
  const uploadedDraftPhotoCount = savedDraft
    ? (listings.find((listing) => listing.id === savedDraft.listingId)?.media
        .length ?? 0)
    : editedListingPhotos.length;

  useEffect(() => {
    let active = true;

    async function loadCabinet() {
      try {
        const [profile, cabinet] = await Promise.all([
          getArtisanProfile(),
          getArtisanListings(),
        ]);
        if (!active) return;
        setProfileData(profile);
        setListings(cabinet.listings);
        setMediaUpload(cabinet.mediaUpload);
        setAiDraftEnabled(cabinet.ai_draft?.enabled ?? false);
        setAiAssistantEnabled(cabinet.ai_draft?.assistant_enabled ?? false);
        setAiAssistanceHidden(loadArtisanAiHidden(profile.vendor.id));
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
    if (editorKind) {
      const variantIndex = pendingModerationVariantFocusRef.current;
      if (variantIndex !== null) {
        pendingModerationVariantFocusRef.current = null;
        window.requestAnimationFrame(() => {
          const target = document.getElementById(
            `artisan-listing-variant-${variantIndex}-label`,
          );
          target?.focus();
          target?.scrollIntoView({ block: "center" });
        });
        return;
      }
      if (window.matchMedia("(max-width: 47.99rem)").matches) {
        editorHeadingRef.current?.focus({ preventScroll: true });
        editorHeadingRef.current?.scrollIntoView({ block: "start" });
      } else {
        titleInputRef.current?.focus();
      }
      return;
    }
    const trigger = editorTriggerRef.current;
    editorTriggerRef.current = null;
    if (trigger) {
      (trigger.isConnected ? trigger : createButtonRef.current)?.focus();
    }
  }, [editorKind, editor?.kind === "edit" ? editor.listingId : undefined]);

  useEffect(() => {
    if (
      editorKind === "create" &&
      !savedDraft &&
      vendorId &&
      listingFormDirty
    ) {
      saveListingDraft(vendorId, listingForm);
    }
  }, [editorKind, savedDraft, vendorId, listingForm, listingFormDirty]);

  useEffect(() => {
    const urls = draftPhotoUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const facetFilteredListings = filterArtisanListings(listings, listingFilters);
  const statusFilteredListings = listings.filter((listing) =>
    matchesFilter(listing, filter),
  );
  const visibleListings = filterArtisanListings(
    statusFilteredListings,
    listingFilters,
  );

  function openProfileEditor() {
    if (!profileData) return;
    setContacts(profileData.profile.public_contacts ?? {});
    setContactError(null);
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
    if (field === "summary") setAssistantFocus("description");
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
      focusFirstInvalidField(
        event.currentTarget,
        nextErrors,
        PROFILE_FIELD_ORDER,
      );
      return;
    }

    setProfileErrors({});
    const checked = parseContactForm(contacts);
    if (!checked.success) {
      setContactError(checked);
      document.getElementById(`contact-${checked.field}`)?.focus();
      return;
    }
    setIsSavingProfile(true);

    try {
      const updated = await updateArtisanProfile({
        ...parsed.data,
        publicContacts: checked.data,
      });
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
    if (field !== "priceVariants") setAssistantFocus(String(field));
    setListingForm((current) => ({ ...current, [field]: value }));
    setListingFormDirty(true);
    setListingErrors((current) => {
      if (field === "type") return {};
      const next = { ...current };
      delete next[field];
      if (field === "priceVariants") {
        delete next.priceUah;
        for (const key of Object.keys(next) as ListingFormField[]) {
          if (key.startsWith("priceVariants.")) delete next[key];
        }
      }
      if (field === "serviceParticipation") {
        delete next.minParticipants;
        delete next.maxParticipants;
        delete next.priceUnit;
      }
      if (field === "minParticipants") delete next.maxParticipants;
      return next;
    });
  }

  function focusVariantLabel(index: number) {
    window.requestAnimationFrame(() => {
      document
        .getElementById(`artisan-listing-variant-${index}-label`)
        ?.focus();
    });
  }

  function moveVariant(index: number, offset: -1 | 1) {
    const target = index + offset;
    if (target < 0 || target >= listingForm.priceVariants.length) return;
    const next = [...listingForm.priceVariants];
    const current = next[index];
    const adjacent = next[target];
    if (!current || !adjacent) return;
    next[index] = adjacent;
    next[target] = current;
    updateListingField("priceVariants", next);
    focusVariantLabel(target);
  }

  function removeVariant(index: number) {
    const next = listingForm.priceVariants.filter(
      (_, currentIndex) => currentIndex !== index,
    );
    updateListingField("priceVariants", next);
    if (next.length === 0) {
      window.requestAnimationFrame(() =>
        document.getElementById("artisan-listing-add-variant")?.focus(),
      );
    } else {
      focusVariantLabel(Math.min(index, next.length - 1));
    }
  }

  function openCreateEditor(event: MouseEvent<HTMLButtonElement>) {
    editorTriggerRef.current = event.currentTarget;
    const draft = vendorId ? loadListingDraft(vendorId) : null;
    if (draft) {
      startCreateEditor(draft, false);
    } else {
      const prefs = vendorId ? loadArtisanPrefs(vendorId) : null;
      const newest = prefs ? undefined : getMostRecentListing(listings);
      const defaults = prefs ?? (newest ? getListingPrefs(newest) : null);
      startCreateEditor({ ...EMPTY_LISTING_FORM, ...defaults }, false);
    }
  }

  function duplicateListing(listing: VendorListing) {
    const trigger = document.activeElement;
    editorTriggerRef.current =
      trigger instanceof HTMLButtonElement ? trigger : createButtonRef.current;
    startCreateEditor({ ...getListingForm(listing), title: "" }, true);
  }

  function startCreateEditor(form: ListingFormState, dirty: boolean) {
    setEditor({ kind: "create" });
    setListingForm(form);
    setListingFormDirty(dirty);
    setListingErrors({});
    setListingSubmitError(null);
    setActionError(null);
    setStatusMessage(null);
  }

  function openEditEditor(
    listing: VendorListing,
    event: MouseEvent<HTMLButtonElement>,
  ) {
    if (!canEdit(listing.state)) return;
    editorTriggerRef.current = event.currentTarget;
    setEditor({ kind: "edit", listingId: listing.id });
    setListingForm(getListingForm(listing));
    setListingErrors({});
    setListingSubmitError(null);
    setDraftPhotoNotice(null);
    setConfirmingPhotoId(null);
    setDeletingPhotoId(null);
    setActionError(null);
    setStatusMessage(null);
  }

  function openModerationVariantEditor(listing: VendorListing, index: number) {
    if (!canEdit(listing.state)) return;
    pendingModerationVariantFocusRef.current = index;
    editorTriggerRef.current = null;
    setEditor({ kind: "edit", listingId: listing.id });
    setListingForm(getListingForm(listing));
    setListingErrors({});
    setListingSubmitError(null);
    setDraftPhotoNotice(null);
    setConfirmingPhotoId(null);
    setDeletingPhotoId(null);
    setActionError(null);
    setStatusMessage(null);
  }

  function closeEditor() {
    if (editorKind === "create" && !savedDraft && vendorId) {
      clearListingDraft(vendorId);
    }
    resetEditor();
  }

  function resetEditor() {
    aiRequestRef.current = null;
    setGeneratingAiMode(null);
    setAiNote("");
    setAiWarnings([]);
    setAiError(null);
    setEditor(null);
    setListingForm(EMPTY_LISTING_FORM);
    setListingFormDirty(false);
    setListingErrors({});
    setListingSubmitError(null);
    setDraftPhotoNotice(null);
    setConfirmingPhotoId(null);
    setDeletingPhotoId(null);
    for (const url of draftPhotoUrlsRef.current) URL.revokeObjectURL(url);
    draftPhotoUrlsRef.current.clear();
    setDraftPhotos([]);
  }

  function addDraftPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    const additions: DraftPhoto[] = [];
    let notice: string | null = null;
    for (const file of files) {
      if (
        uploadedDraftPhotoCount + draftPhotos.length + additions.length >=
        draftPhotoLimit
      ) {
        notice ??= `Максимум фото для цієї позиції: ${draftPhotoLimit}.`;
        break;
      }
      if (
        !DRAFT_PHOTO_ACCEPT.split(",").includes(file.type) ||
        !DRAFT_PHOTO_EXTENSION.test(file.name)
      ) {
        notice ??= `«${file.name}»: оберіть фото у форматі JPEG, PNG, WebP, HEIC або HEIF.`;
        continue;
      }
      if (file.size > MAX_PREVIEW_BYTES) {
        notice ??= `«${file.name}»: ${tooLargeMessage(MAX_PREVIEW_BYTES)}`;
        continue;
      }
      const url = URL.createObjectURL(file);
      draftPhotoUrlsRef.current.add(url);
      additions.push({ file, url });
    }
    setDraftPhotoNotice(notice);
    setDraftPhotos((current) => [...current, ...additions]);
  }

  function removeDraftPhoto(url: string) {
    if (draftPhotoUrlsRef.current.delete(url)) URL.revokeObjectURL(url);
    setDraftPhotos((current) => current.filter((photo) => photo.url !== url));
    setDraftPhotoNotice(null);
  }

  async function removeEditedListingPhoto(photoId: string) {
    if (!editor || editor.kind !== "edit") return;
    const listingId = editor.listingId;
    setDraftPhotoNotice(null);
    setDeletingPhotoId(photoId);
    try {
      await deleteListingPhoto(listingId, photoId);
      updatePhotos(listingId, (media) =>
        media.filter((photo) => photo.id !== photoId),
      );
    } catch (error) {
      if (
        error instanceof ArtisanApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        setViewState("unauthenticated");
        return;
      }
      setDraftPhotoNotice(
        error instanceof ArtisanApiError
          ? error.message
          : "Не вдалося видалити фото. Спробуйте ще раз.",
      );
    } finally {
      setDeletingPhotoId(null);
      setConfirmingPhotoId(null);
    }
  }

  async function handleGenerateAi(mode: AiMode) {
    if (
      aiAssistanceHidden ||
      !aiDraftEnabled ||
      !aiDataConsent ||
      !editor ||
      aiRequestRef.current ||
      isSavingListing
    ) {
      return;
    }
    if (
      mode === "draft"
        ? editor.kind !== "create" || !canGenerateDraft
        : !canImproveDescription
    ) {
      return;
    }

    const request = Symbol();
    aiRequestRef.current = request;
    setGeneratingAiMode(mode);
    setAiError(null);

    try {
      const draft = await generateArtisanAiDraft(
        mode === "draft"
          ? {
              mode,
              consent: true,
              note: aiNote,
              files: draftPhotos.slice(0, 3).map((photo) => photo.file),
              currentType: listingForm.type,
            }
          : {
              mode,
              consent: true,
              currentTitle: listingForm.title,
              currentDescription: listingForm.description,
              currentType: listingForm.type,
            },
      );
      // The artisan can cancel the editor while the request is in flight.
      if (aiRequestRef.current !== request) return;

      if (mode === "improve_description") {
        updateListingField("description", draft.description);
      } else {
        setListingForm((current) => ({
          ...current,
          type: draft.listing_type,
          title: draft.title,
          description: draft.description,
          categorySlug:
            draft.category_slug && isArtisanCategorySlug(draft.category_slug)
              ? draft.category_slug
              : current.categorySlug,
          priceUah:
            draft.price_uah !== null
              ? String(draft.price_uah)
              : current.priceUah,
          // The draft API does not suggest a duration; keep the artisan's entry.
          serviceFormats:
            draft.listing_type === "service" &&
            draft.service_format &&
            current.serviceFormats.length === 0
              ? [draft.service_format]
              : current.serviceFormats,
        }));
        setListingFormDirty(true);
        setListingErrors({});
      }
      setAiWarnings(draft.compliance_warnings);
    } catch (error) {
      if (aiRequestRef.current !== request) return;
      setAiError({
        mode,
        message:
          error instanceof ArtisanApiError
            ? error.message
            : "Не вдалося отримати підказку. Спробуйте ще раз.",
      });
      if (
        error instanceof ArtisanApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        setViewState("unauthenticated");
      }
    } finally {
      if (aiRequestRef.current === request) {
        aiRequestRef.current = null;
        setGeneratingAiMode(null);
      }
    }
  }

  async function handleListingSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || isSavingListing || aiRequestRef.current) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const submitIntent =
      submitter instanceof HTMLButtonElement && submitter.value === "draft"
        ? "draft"
        : "submit";
    setListingSubmitError(null);
    setStatusMessage(null);

    const parsed = artisanListingSchema.safeParse({
      type: listingForm.type,
      title: listingForm.title,
      categorySlug: listingForm.categorySlug,
      description: listingForm.description,
      priceUah: hasVariants ? undefined : optionalNumber(listingForm.priceUah),
      priceVariants: listingForm.priceVariants.map(
        ({ label, priceUah, free, description }) => ({
          label,
          priceUah: free ? 0 : Number(priceUah),
          free,
          description: description?.trim() ? description.trim() : undefined,
        }),
      ),
      ...(listingForm.type === "product"
        ? {}
        : {
            serviceFormats: listingForm.serviceFormats,
            duration: listingForm.duration,
            serviceParticipation: listingForm.serviceParticipation,
            minParticipants: hasGroup
              ? optionalNumber(listingForm.minParticipants)
              : undefined,
            maxParticipants: hasGroup
              ? optionalNumber(listingForm.maxParticipants)
              : undefined,
            priceUnit: hasGroup
              ? listingForm.priceUnit || undefined
              : undefined,
          }),
    });

    if (!parsed.success) {
      const nextErrors: ListingFormErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path.join(".") as ListingFormField;
        if (field && !nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }
      setListingErrors(nextErrors);
      focusFirstInvalidField(
        event.currentTarget,
        nextErrors,
        LISTING_FIELD_ORDER,
      );
      return;
    }

    setListingErrors({});
    setIsSavingListing(true);

    try {
      if (editor.kind === "edit") {
        const keepsPublishedVersion = !!listings.find(
          (item) => item.id === editor.listingId,
        )?.published_version;
        const isApprovedBeforeEdit =
          listings.find((item) => item.id === editor.listingId)?.state ===
          "approved";
        const updated = await updateArtisanListing(
          editor.listingId,
          parsed.data,
        );
        setListings((current) => replaceListing(current, updated));

        for (const photo of draftPhotos) {
          try {
            const file = await fitPhotoToLimit(
              photo.file,
              mediaUpload.max_bytes,
            );
            if (!file) throw new Error(tooLargeMessage(mediaUpload.max_bytes));
            const added = await uploadArtisanListingMedia(
              editor.listingId,
              file,
            );
            updatePhotos(editor.listingId, (media) => [...media, added]);
            removeDraftPhoto(photo.url);
          } catch (error) {
            const reason = error instanceof Error ? ` ${error.message}` : "";
            setListingSubmitError(
              `Зміни збережено, але не вдалося додати фото «${photo.file.name}».${reason} Спробуйте ще раз або приберіть це фото.`,
            );
            return;
          }
        }

        if (
          (keepsPublishedVersion || isApprovedBeforeEdit) &&
          submitIntent === "submit"
        ) {
          try {
            const submitted = await submitArtisanListing(editor.listingId);
            setListings((current) => replaceListing(current, submitted));
            setStatusMessage(
              submitted.state === "approved"
                ? "Позицію схвалено автоматично."
                : "Зміни збережено та надіслано на повторну модерацію.",
            );
          } catch (error) {
            const reason =
              error instanceof ArtisanApiError ? ` ${error.message}` : "";
            setListingSubmitError(
              `Зміни збережено як чернетку, але не вдалося надіслати позицію на модерацію.${reason} Спробуйте ще раз зі списку позицій.`,
            );
            return;
          }
        } else {
          setStatusMessage(
            keepsPublishedVersion || isApprovedBeforeEdit
              ? "Чернетку оновлено. Опублікована версія залишиться на вітрині до схвалення змін."
              : "Зміни у чернетці збережено.",
          );
        }
      } else {
        let listingId: string;
        if (savedDraft) {
          listingId = savedDraft.listingId;
          if (savedDraft.form !== listingForm) {
            const updated = await updateArtisanListing(listingId, parsed.data);
            setListings((current) => replaceListing(current, updated));
            setEditor({
              kind: "create",
              savedDraft: { listingId, form: listingForm },
            });
          }
        } else {
          const created = await createArtisanListing(parsed.data);
          listingId = created.id;
          setListings((current) => [created, ...current]);
          setFilter("all");
          if (vendorId) {
            saveArtisanPrefs(vendorId, {
              type: parsed.data.type,
              categorySlug: parsed.data.categorySlug,
              serviceFormats:
                parsed.data.type === "service"
                  ? parsed.data.serviceFormats
                  : [],
              duration:
                parsed.data.type === "service" ? parsed.data.duration : "",
            });
            clearListingDraft(vendorId);
          }
          setEditor({
            kind: "create",
            savedDraft: { listingId, form: listingForm },
          });
        }

        for (const photo of draftPhotos) {
          try {
            const file = await fitPhotoToLimit(
              photo.file,
              mediaUpload.max_bytes,
            );
            if (!file) throw new Error(tooLargeMessage(mediaUpload.max_bytes));
            const added = await uploadArtisanListingMedia(listingId, file);
            updatePhotos(listingId, (media) => [...media, added]);
            removeDraftPhoto(photo.url);
          } catch (error) {
            const reason = error instanceof Error ? ` ${error.message}` : "";
            setListingSubmitError(
              `Чернетку збережено, але не вдалося додати фото «${photo.file.name}».${reason} Спробуйте ще раз або приберіть це фото.`,
            );
            return;
          }
        }

        if (submitIntent === "submit") {
          try {
            const submitted = await submitArtisanListing(listingId);
            setListings((current) => replaceListing(current, submitted));
            setStatusMessage(
              submitted.state === "approved"
                ? "Позицію схвалено автоматично."
                : "Позицію створено та надіслано на модерацію.",
            );
          } catch (error) {
            const reason =
              error instanceof ArtisanApiError ? ` ${error.message}` : "";
            setListingSubmitError(
              `Чернетку збережено, але не вдалося надіслати її на модерацію.${reason} Спробуйте ще раз.`,
            );
            return;
          }
        } else {
          setStatusMessage("Позицію збережено як чернетку.");
        }
      }
      setFilter("all");
      resetEditor();
    } catch (error) {
      if (
        error instanceof ArtisanApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        setViewState("unauthenticated");
      } else if (error instanceof ArtisanApiError) {
        setListingSubmitError(error.message);
      } else {
        setListingSubmitError("Не вдалося зберегти позицію. Спробуйте ще раз.");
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
      setListings((current) => replaceListing(current, updated));
      setOpenPhotosId((current) => (current === updated.id ? null : current));
      setStatusMessage(
        updated.state === "approved"
          ? "Позицію схвалено автоматично."
          : `Позицію «${updated.title}» надіслано на модерацію. Публікація в каталозі відбувається лише після перевірки відповідності стандартам ЛАЙФ.`,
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

  async function handleRestorePublished(listing: VendorListing) {
    setActionError(null);
    setStatusMessage(null);
    setSubmittingId(listing.id);

    try {
      const updated = await restorePublishedArtisanListing(listing);
      setListings((current) => replaceListing(current, updated));
      setOpenPhotosId((current) => (current === listing.id ? null : current));
      setStatusMessage(`Опубліковану версію «${listing.title}» відновлено.`);
    } catch (error) {
      if (
        error instanceof ArtisanApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        setViewState("unauthenticated");
      } else if (error instanceof ArtisanApiError) {
        setActionError(error.message);
      } else {
        setActionError("Не вдалося відновити опубліковану версію.");
      }
    } finally {
      setSubmittingId(null);
    }
  }

  async function handleWithdrawListing(listing: VendorListing) {
    setActionError(null);
    setStatusMessage(null);
    setSubmittingId(listing.id);
    try {
      const updated = await withdrawArtisanListing(listing);
      setListings((current) => replaceListing(current, updated));
      setStatusMessage(`«${listing.title}» повернуто в чернетки.`);
    } catch (error) {
      if (
        error instanceof ArtisanApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        setViewState("unauthenticated");
      } else if (error instanceof ArtisanApiError) {
        setActionError(error.message);
      } else {
        setActionError("Не вдалося відкликати позицію з модерації.");
      }
    } finally {
      setSubmittingId(null);
    }
  }

  async function handleDeleteListing(listing: VendorListing) {
    setActionError(null);
    setStatusMessage(null);
    setDeletingId(listing.id);

    try {
      await deleteArtisanListing(listing);
      setListings((current) =>
        current.filter((item) => item.id !== listing.id),
      );
      if (editor?.kind === "edit" && editor.listingId === listing.id) {
        closeEditor();
      }
      setStatusMessage("Позицію видалено з кабінету.");
    } catch (error) {
      if (
        error instanceof ArtisanApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        setViewState("unauthenticated");
      } else if (error instanceof ArtisanApiError) {
        setActionError(error.message);
      } else {
        setActionError("Не вдалося видалити позицію. Спробуйте ще раз.");
      }
    } finally {
      setDeletingId(null);
    }
  }

  function togglePhotos(listingId: string) {
    setOpenPhotosId((current) => (current === listingId ? null : listingId));
  }

  function updatePhotos(
    listingId: string,
    update: (media: ArtisanListingMedia[]) => ArtisanListingMedia[],
  ) {
    setListings((current) =>
      current.map((listing) => {
        if (listing.id !== listingId) return listing;
        const media = update(listing.media);
        // Adding/removing a photo of an approved listing returns it to draft
        // on the server (same re-moderation semantics as editing its fields).
        return listing.state === "approved"
          ? {
              ...listing,
              media,
              state: "draft" as const,
              submitted_at: null,
              published_at: null,
            }
          : { ...listing, media };
      }),
    );
  }

  function handlePhotosBusyChange(listingId: string, busy: boolean) {
    setUploadingIds((current) => {
      const others = current.filter((id) => id !== listingId);
      return busy ? [...others, listingId] : others;
    });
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

  let latestListingUpdatedAt = "";
  let latestListingTimestamp = -Infinity;
  for (const listing of listings) {
    const updatedAt = listing.updated_at ?? "";
    const timestamp = Date.parse(updatedAt);
    if (updatedAt && timestamp > latestListingTimestamp) {
      latestListingUpdatedAt = updatedAt;
      latestListingTimestamp = timestamp;
    }
  }
  const totalListingPhotos = listings.reduce(
    (total, listing) => total + (listing.media?.length ?? 0),
    0,
  );
  const artisanAiRefreshKey = [
    listings.length,
    latestListingUpdatedAt,
    totalListingPhotos,
    profileData.profile.summary ?? "",
    profileData.profile.location ?? "",
  ].join("|");

  return (
    <section className="page-section page-section--spacious">
      <div className={`page-shell artisan-cabinet ${cabinetStyles["cabinet"]}`}>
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

        {aiDraftEnabled || aiAssistantEnabled ? (
          <details className={cabinetStyles["aiPreference"]}>
            <summary>Налаштування ШІ-помічника</summary>
            <div className={cabinetStyles["aiPreferenceContent"]}>
              <label className="artisan-cabinet__hint">
                <input
                  type="checkbox"
                  checked={!aiAssistanceHidden}
                  onChange={(event) => {
                    const hidden = !event.currentTarget.checked;
                    setAiAssistanceHidden(hidden);
                    const persisted = vendorId
                      ? saveArtisanAiHidden(vendorId, hidden)
                      : false;
                    setStatusMessage(
                      persisted
                        ? "Налаштування ШІ-помічника збережено в цьому браузері."
                        : "Налаштування діє до закриття вкладки, але браузер не дозволив його зберегти.",
                    );
                    if (hidden) {
                      aiRequestRef.current = null;
                      setGeneratingAiMode(null);
                      setAiError(null);
                      setAiWarnings([]);
                      setAiDataConsent(false);
                      setAssistantFocus(undefined);
                    }
                  }}
                />{" "}
                Показувати ШІ-підказки й генерацію в цьому кабінеті
              </label>
              <p className="artisan-cabinet__hint">
                Налаштування зберігається лише у цьому браузері для вашої
                майстерні. Автоматична модерація подань працює окремо.
              </p>
            </div>
          </details>
        ) : null}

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

        <nav
          className={cabinetStyles["mobileNav"]}
          aria-label="Розділи кабінету"
        >
          <a href="#artisan-cabinet-overview">Огляд</a>
          <a href="#artisan-listings-heading">Позиції</a>
          <a href="#artisan-profile-heading">Профіль</a>
        </nav>

        <section
          id="artisan-cabinet-overview"
          className={cabinetStyles["overview"]}
          aria-labelledby="artisan-cabinet-overview-heading"
        >
          <div className={cabinetStyles["overviewHeading"]}>
            <div>
              <p className="artisan-cabinet__eyebrow">Ваш простір</p>
              <h2 id="artisan-cabinet-overview-heading">Огляд майстерні</h2>
            </div>
            <p>Статуси позицій та наступні кроки в одному місці.</p>
          </div>
          <div className={cabinetStyles["metrics"]}>
            <a
              href="#artisan-listings-heading"
              className={cabinetStyles["metric"]}
            >
              <span>На вітрині</span>
              <strong>
                {
                  listings.filter((listing) =>
                    matchesFilter(listing, "approved"),
                  ).length
                }
              </strong>
              <small>Схвалені позиції, включно з чернетками оновлення</small>
            </a>
            <a
              href="#artisan-listings-heading"
              className={cabinetStyles["metric"]}
            >
              <span>На перевірці</span>
              <strong>
                {
                  listings.filter((listing) => matchesFilter(listing, "review"))
                    .length
                }
              </strong>
              <small>Модерація або подання очікує розгляду</small>
            </a>
            <a
              href="#artisan-listings-heading"
              className={cabinetStyles["metric"]}
            >
              <span>Потрібні зміни</span>
              <strong>
                {
                  listings.filter((listing) =>
                    matchesFilter(listing, "changes_requested"),
                  ).length
                }
              </strong>
              <small>Перегляньте коментар модератора</small>
            </a>
            {inquiryChatEnabled ? (
              <a
                href="#artisan-inquiries-section"
                className={cabinetStyles["metric"]}
                onClick={(e) => {
                  e.preventDefault();
                  setActiveCabinetTab("inquiries");
                }}
              >
                <span>Звернення</span>
                <strong>
                  {listings.reduce(
                    (total, listing) => total + (listing.inquiry_count ?? 0),
                    0,
                  )}
                </strong>
                <small>Переглянути та відповісти в діалозі</small>
              </a>
            ) : (
              <div className={cabinetStyles["metric"]}>
                <span>Звернення</span>
                <strong>
                  {listings.reduce(
                    (total, listing) => total + (listing.inquiry_count ?? 0),
                    0,
                  )}
                </strong>
                <small>Усього до позицій · контакти тут не зберігаються</small>
              </div>
            )}
          </div>
        </section>

        {/* Workshop Profile Card */}
        <section
          className="artisan-cabinet__profile-card"
          id="artisan-profile-section"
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

          <ArtisanProfilePhoto
            displayName={profileData.profile.display_name}
            photo={profileData.profile.photo ?? null}
            limits={mediaUpload}
            onProfileChange={setProfileData}
            onSessionExpired={() => setViewState("unauthenticated")}
          />

          {!isEditingProfile ? (
            <WorkshopContacts contacts={profileData.profile.public_contacts} />
          ) : null}
          {isEditingProfile ? (
            <form
              className="artisan-cabinet__profile-form"
              aria-label="Редагування профілю майстерні"
              noValidate
              onSubmit={handleProfileSubmit}
            >
              {!aiAssistanceHidden && aiAssistantEnabled ? (
                <ArtisanAiAssistant
                  key="artisan-profile-assistant"
                  enabled={aiAssistantEnabled}
                  scope="profile"
                  focus={assistantFocus}
                  fields={{
                    ...EMPTY_LISTING_FORM,
                    description: profileForm.summary,
                  }}
                  onAccept={(field, value) => {
                    if (field === "description" && value.length <= 1000) {
                      updateProfileField("summary", value);
                    }
                  }}
                />
              ) : null}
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
                  {aiAssistantEnabled && !aiAssistanceHidden ? (
                    <button
                      type="button"
                      className="button button--secondary button--sm artisan-cabinet__assistant-jump"
                      aria-controls="artisan-ai-assistant-profile"
                      onClick={() => jumpToArtisanAssistant("profile")}
                    >
                      Перейти до помічника опису
                    </button>
                  ) : null}
                </div>
              </div>

              <ContactEditor
                draft={contacts}
                error={contactError}
                onChange={(next) => {
                  setContacts(next);
                  setContactError(null);
                }}
              />
              {Object.keys(profileErrors).length > 0 ? (
                <div className="notice notice--warning" role="alert">
                  <p>{VALIDATION_SUMMARY_MESSAGE}</p>
                </div>
              ) : null}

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

        {/* Cabinet Sections Navigation Tabs */}
        {editor === null && inquiryChatEnabled ? (
          <div
            role="tablist"
            aria-label="Розділи кабінету"
            className="artisan-cabinet__tab-nav"
          >
            <button
              type="button"
              role="tab"
              id="tab-listings"
              aria-controls="panel-listings"
              aria-selected={activeCabinetTab === "listings"}
              className={`button ${
                activeCabinetTab === "listings"
                  ? "button--primary"
                  : "button--secondary"
              } button--sm`}
              onClick={() => setActiveCabinetTab("listings")}
            >
              Вироби та послуги
            </button>
            <button
              type="button"
              role="tab"
              id="tab-inquiries"
              aria-controls="panel-inquiries"
              aria-selected={activeCabinetTab === "inquiries"}
              className={`button ${
                activeCabinetTab === "inquiries"
                  ? "button--primary"
                  : "button--secondary"
              } button--sm`}
              onClick={() => setActiveCabinetTab("inquiries")}
            >
              Звернення
              {unreadInquiriesCount > 0 ? (
                <span className="artisan-cabinet__unread-badge">
                  +{unreadInquiriesCount}
                </span>
              ) : null}
            </button>
          </div>
        ) : null}

        {/* Listings Workspace */}
        <section
          id="panel-listings"
          role="tabpanel"
          aria-labelledby="tab-listings"
          className="artisan-cabinet__workspace"
          hidden={editor !== null || activeCabinetTab !== "listings"}
        >
          <div className="artisan-cabinet__workspace-heading">
            <div>
              <p className="artisan-cabinet__eyebrow">Каталог майстерні</p>
              <h2 id="artisan-listings-heading">Вироби та послуги</h2>
            </div>
            <button
              type="button"
              className="button button--primary"
              ref={createButtonRef}
              onClick={openCreateEditor}
            >
              Додати позицію
            </button>
          </div>

          <ArtisanListingFilters
            listings={listings}
            statusFilteredListings={statusFilteredListings}
            filters={listingFilters}
            onChange={setListingFilters}
            hasStatusFilter={filter !== "all"}
            resultCount={visibleListings.length}
            onClearAll={() => {
              setListingFilters(DEFAULT_LISTING_FILTERS);
              setFilter("all");
            }}
          />

          <div
            className="artisan-cabinet__filters"
            role="group"
            aria-label="Фільтр позицій за статусом"
          >
            {FILTERS.map((option) => {
              const count = facetFilteredListings.filter((listing) =>
                matchesFilter(listing, option.value),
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

          {!mediaUpload.enabled &&
          listings.some((listing) => canEdit(listing.state)) ? (
            <div className="notice">
              <p>
                Додавання фото поки що недоступне. Створюйте та редагуйте
                позиції як зазвичай — фото зможете додати трохи згодом.
              </p>
            </div>
          ) : null}

          {listings.length === 0 ? (
            <div className="artisan-cabinet__empty">
              <h3>Додайте перший виріб або послугу</h3>
              <p>
                Створіть чернетку з описом матеріалів і вартості, а коли будете
                готові — надішліть її на перевірку команді ЛАЙФ.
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
              {listings.some((listing) => matchesFilter(listing, filter))
                ? "За цими фільтрами позицій немає. Змініть пошук або очистьте фільтри."
                : "У цьому статусі поки немає позицій."}
            </p>
          ) : (
            <ul
              className="artisan-cabinet__list"
              aria-label="Позиції майстерні"
            >
              {visibleListings.map((listing) => {
                const photosOpen = openPhotosId === listing.id;

                return (
                  <li className="artisan-cabinet__list-item" key={listing.id}>
                    <ArtisanListingCard
                      listing={listing}
                      mediaUpload={mediaUpload}
                      isSubmitting={submittingId === listing.id}
                      isDeleting={deletingId === listing.id}
                      photosOpen={photosOpen}
                      photosBusy={uploadingIds.includes(listing.id)}
                      justCreated={false}
                      onEdit={openEditEditor}
                      onDuplicate={duplicateListing}
                      onSubmit={handleSubmitForModeration}
                      onWithdraw={handleWithdrawListing}
                      onRestorePublished={handleRestorePublished}
                      onJumpToVariant={openModerationVariantEditor}
                      onDelete={handleDeleteListing}
                      onTogglePhotos={togglePhotos}
                      onPhotoAdded={(listingId, photo) =>
                        updatePhotos(listingId, (media) => [...media, photo])
                      }
                      onPhotoRemoved={(listingId, photoId) =>
                        updatePhotos(listingId, (media) =>
                          media.filter((photo) => photo.id !== photoId),
                        )
                      }
                      onPhotosBusyChange={handlePhotosBusyChange}
                      onSessionExpired={() => setViewState("unauthenticated")}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Inquiries Workspace Panel */}
        <div
          id="panel-inquiries"
          role="tabpanel"
          aria-labelledby="tab-inquiries"
          hidden={
            editor !== null ||
            !inquiryChatEnabled ||
            activeCabinetTab !== "inquiries"
          }
        >
          <ArtisanInquiriesPanel
            onUnreadCountChange={setUnreadInquiriesCount}
            onChatEnabledChange={handleInquiryChatEnabledChange}
            isActive={editor === null && activeCabinetTab === "inquiries"}
          />
        </div>

        {/* Create / Edit Listing Form */}
        {editor ? (
          <section
            className="artisan-cabinet__editor"
            aria-labelledby="artisan-listing-editor-title"
          >
            <div className="artisan-cabinet__editor-heading">
              <div>
                <p className="artisan-cabinet__eyebrow">
                  {editor.kind === "edit" || editor.savedDraft
                    ? isEditingPublishedVersion
                      ? "Редагування схваленої позиції"
                      : "Редагування чернетки"
                    : "Нова позиція"}
                </p>
                <h2
                  id="artisan-listing-editor-title"
                  ref={editorHeadingRef}
                  tabIndex={-1}
                >
                  {editor.kind === "edit" || editor.savedDraft
                    ? "Редагувати позицію"
                    : "Створити виріб або послугу"}
                </h2>
              </div>
              <p>
                Позиція з’явиться у відкритому каталозі лише після схвалення
                модерацією.
                {mediaUpload.enabled
                  ? " Додайте фото тут перед збереженням."
                  : ""}
              </p>
            </div>
            {aiAssistantEnabled && !aiAssistanceHidden ? (
              <button
                type="button"
                className="button button--secondary button--sm artisan-cabinet__assistant-jump"
                aria-controls="artisan-ai-assistant-listing"
                onClick={() => jumpToArtisanAssistant("listing")}
              >
                Перейти до ШІ-помічника
              </button>
            ) : null}

            {isEditingPublishedVersion ? (
              <div className="notice notice--warning" role="status">
                <p>
                  Опублікована версія й її фото залишаються на вітрині, поки ви
                  готуєте зміни. Надішліть редакцію на перевірку, коли будете
                  готові замінити її.
                </p>
              </div>
            ) : null}

            {!aiAssistanceHidden && aiAssistantEnabled ? (
              <ArtisanAiAssistant
                key={
                  editor.kind === "edit"
                    ? editor.listingId
                    : (editor.savedDraft?.listingId ?? "new-listing")
                }
                enabled={aiAssistantEnabled}
                scope="listing"
                focus={assistantFocus}
                fields={listingForm}
                onAccept={(field, value) => {
                  const [root, indexText, key] = field.split(".");
                  if (root === "priceVariants" && indexText && key) {
                    const index = Number(indexText);
                    if (
                      !Number.isInteger(index) ||
                      !listingForm.priceVariants[index]
                    )
                      return;
                    setAssistantFocus(field);
                    updateListingField(
                      "priceVariants",
                      listingForm.priceVariants.map((variant, currentIndex) =>
                        currentIndex === index
                          ? {
                              ...variant,
                              [key]: value,
                              ...(key === "priceUah" ? { free: false } : {}),
                            }
                          : variant,
                      ),
                    );
                    return;
                  }
                  if (field === "title") updateListingField("title", value);
                  else if (field === "description")
                    updateListingField("description", value);
                  else if (
                    field === "categorySlug" &&
                    (value === "" || isArtisanCategorySlug(value))
                  ) {
                    updateListingField(
                      "categorySlug",
                      value as ListingFormState["categorySlug"],
                    );
                  } else if (field === "duration")
                    updateListingField("duration", value);
                  else if (field === "priceUah")
                    updateListingField("priceUah", value);
                }}
              />
            ) : null}

            <form
              className="artisan-cabinet__form"
              aria-label="Форма створення або редагування позиції"
              aria-busy={isSavingListing || undefined}
              noValidate
              onSubmit={handleListingSubmit}
            >
              <fieldset
                className="artisan-cabinet__fields artisan-cabinet__listing-fields"
                disabled={isSavingListing || isGeneratingAi}
              >
                <div className="form-group artisan-cabinet__field-full">
                  <span className="artisan-cabinet__label">Тип позиції</span>
                  <div
                    className="artisan-cabinet__type-options"
                    role="radiogroup"
                    aria-label="Тип позиції"
                  >
                    <label className="artisan-cabinet__type-option">
                      <input
                        id="artisan-listing-type-product"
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
                      <span
                        id="artisan-listing-formats-label"
                        className="artisan-cabinet__label"
                      >
                        Формати проведення{" "}
                        <span className="artisan-cabinet__required">*</span>
                      </span>
                      <div
                        className="artisan-checkbox-group"
                        role="group"
                        aria-labelledby="artisan-listing-formats-label"
                      >
                        {artisanServiceFormatSchema.options.map((format) => (
                          <label
                            key={format}
                            className="artisan-cabinet__type-option"
                          >
                            <input
                              id={`artisan-listing-format-${format}`}
                              type="checkbox"
                              checked={listingForm.serviceFormats.includes(
                                format,
                              )}
                              onChange={(event) =>
                                updateListingField(
                                  "serviceFormats",
                                  toggleChoice(
                                    listingForm.serviceFormats,
                                    format,
                                    event.target.checked,
                                  ),
                                )
                              }
                              aria-invalid={
                                listingErrors.serviceFormats ? true : undefined
                              }
                              aria-describedby={
                                listingErrors.serviceFormats
                                  ? "artisan-listing-format-error"
                                  : undefined
                              }
                            />
                            {artisanServiceFormatLabels[format]}
                          </label>
                        ))}
                      </div>
                      {listingErrors.serviceFormats ? (
                        <p
                          id="artisan-listing-format-error"
                          className="artisan-cabinet__field-error"
                        >
                          {listingErrors.serviceFormats}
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
                        maxLength={80}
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
                      <div
                        className="artisan-quick-chips"
                        role="group"
                        aria-label="Швидкий вибір тривалості"
                      >
                        {DURATION_CHIPS.map((duration) => (
                          <button
                            key={duration}
                            type="button"
                            className="button button--secondary button--sm"
                            aria-pressed={listingForm.duration === duration}
                            onClick={() =>
                              updateListingField("duration", duration)
                            }
                          >
                            {duration}
                          </button>
                        ))}
                      </div>
                      {listingErrors.duration ? (
                        <p
                          id="artisan-listing-duration-error"
                          className="artisan-cabinet__field-error"
                        >
                          {listingErrors.duration}
                        </p>
                      ) : null}
                    </div>

                    <div className="form-group artisan-cabinet__field-full">
                      <span
                        id="artisan-listing-participation-label"
                        className="artisan-cabinet__label"
                      >
                        Формат участі
                      </span>
                      <div
                        className="artisan-checkbox-group"
                        role="group"
                        aria-labelledby="artisan-listing-participation-label"
                      >
                        {artisanServiceParticipationSchema.options.map(
                          (participation) => (
                            <label
                              key={participation}
                              className="artisan-cabinet__type-option"
                            >
                              <input
                                id={`artisan-listing-participation-${participation}`}
                                type="checkbox"
                                checked={listingForm.serviceParticipation.includes(
                                  participation,
                                )}
                                onChange={(event) =>
                                  updateListingField(
                                    "serviceParticipation",
                                    toggleChoice(
                                      listingForm.serviceParticipation,
                                      participation,
                                      event.target.checked,
                                    ),
                                  )
                                }
                                aria-invalid={
                                  listingErrors.serviceParticipation
                                    ? true
                                    : undefined
                                }
                                aria-describedby={
                                  listingErrors.serviceParticipation
                                    ? "artisan-listing-participation-error"
                                    : undefined
                                }
                              />
                              {artisanServiceParticipationLabels[participation]}
                            </label>
                          ),
                        )}
                      </div>
                      {listingErrors.serviceParticipation ? (
                        <p
                          id="artisan-listing-participation-error"
                          className="artisan-cabinet__field-error"
                        >
                          {listingErrors.serviceParticipation}
                        </p>
                      ) : null}
                    </div>

                    {hasGroup ? (
                      <>
                        <div className="form-group">
                          <span
                            id="artisan-listing-participants-label"
                            className="artisan-cabinet__label"
                          >
                            Кількість учасників
                          </span>
                          <div
                            className="artisan-participants-row"
                            role="group"
                            aria-labelledby="artisan-listing-participants-label"
                          >
                            {(
                              [
                                ["minParticipants", "Від"],
                                ["maxParticipants", "До"],
                              ] as const
                            ).map(([field, label]) => (
                              <div key={field}>
                                <label
                                  htmlFor={`artisan-listing-${field}`}
                                  className="artisan-cabinet__label"
                                >
                                  {label}
                                </label>
                                <input
                                  id={`artisan-listing-${field}`}
                                  className="artisan-cabinet__control"
                                  type="number"
                                  inputMode="numeric"
                                  min={1}
                                  max={200}
                                  step={1}
                                  value={listingForm[field]}
                                  onChange={(event) =>
                                    updateListingField(
                                      field,
                                      event.target.value,
                                    )
                                  }
                                  aria-invalid={
                                    listingErrors[field] ? true : undefined
                                  }
                                  aria-describedby={
                                    listingErrors[field]
                                      ? `artisan-listing-${field}-error`
                                      : undefined
                                  }
                                />
                                {listingErrors[field] ? (
                                  <p
                                    id={`artisan-listing-${field}-error`}
                                    className="artisan-cabinet__field-error"
                                  >
                                    {listingErrors[field]}
                                  </p>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="form-group">
                          <span
                            id="artisan-listing-price-unit-label"
                            className="artisan-cabinet__label"
                          >
                            Вартість вказано
                          </span>
                          <div
                            className="artisan-checkbox-group"
                            role="radiogroup"
                            aria-labelledby="artisan-listing-price-unit-label"
                          >
                            {artisanServicePriceUnitSchema.options.map(
                              (unit) => (
                                <label
                                  key={unit}
                                  className="artisan-cabinet__type-option"
                                >
                                  <input
                                    id={`artisan-listing-price-unit-${unit}`}
                                    type="radio"
                                    name="artisan-listing-price-unit"
                                    checked={listingForm.priceUnit === unit}
                                    onChange={() =>
                                      updateListingField("priceUnit", unit)
                                    }
                                    aria-invalid={
                                      listingErrors.priceUnit ? true : undefined
                                    }
                                    aria-describedby={
                                      listingErrors.priceUnit
                                        ? "artisan-listing-price-unit-error"
                                        : undefined
                                    }
                                  />
                                  {artisanServicePriceUnitLabels[unit]}
                                </label>
                              ),
                            )}
                          </div>
                          {listingForm.priceUnit ? (
                            <button
                              type="button"
                              className="button button--secondary button--sm"
                              onClick={() =>
                                updateListingField("priceUnit", "")
                              }
                            >
                              Не вказувати одиницю вартості
                            </button>
                          ) : null}
                          {listingErrors.priceUnit ? (
                            <p
                              id="artisan-listing-price-unit-error"
                              className="artisan-cabinet__field-error"
                            >
                              {listingErrors.priceUnit}
                            </p>
                          ) : null}
                        </div>
                      </>
                    ) : null}
                  </>
                ) : null}

                <div className="form-group artisan-cabinet__field-full">
                  <div
                    className={
                      aiDraftEnabled && !aiAssistanceHidden
                        ? "artisan-cabinet__label-row"
                        : undefined
                    }
                  >
                    <label
                      htmlFor="artisan-listing-description"
                      className="artisan-cabinet__label"
                    >
                      {listingForm.type === "service"
                        ? "Опис послуги або програми"
                        : "Опис виробу"}{" "}
                      <span className="artisan-cabinet__required">*</span>
                    </label>
                    {aiDraftEnabled && !aiAssistanceHidden ? (
                      <div className="artisan-cabinet__label-row">
                        <button
                          type="button"
                          className="button button--secondary button--sm"
                          disabled={
                            isGeneratingAi ||
                            !canImproveDescription ||
                            !aiDataConsent
                          }
                          aria-busy={
                            generatingAiMode === "improve_description" ||
                            undefined
                          }
                          onClick={() =>
                            void handleGenerateAi("improve_description")
                          }
                        >
                          {generatingAiMode === "improve_description"
                            ? "Покращуємо опис..."
                            : "Покращити опис ✨"}
                        </button>
                        <label className="artisan-cabinet__hint">
                          <input
                            type="checkbox"
                            checked={aiDataConsent}
                            onChange={(event) =>
                              setAiDataConsent(event.target.checked)
                            }
                          />{" "}
                          {ARTISAN_AI_DRAFT_CONSENT}
                        </label>
                      </div>
                    ) : null}
                  </div>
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
                  {aiError?.mode === "improve_description" ? (
                    <p className="artisan-cabinet__field-error" role="alert">
                      {aiError.message}
                    </p>
                  ) : null}
                </div>

                <div
                  className="form-group artisan-cabinet__field-full artisan-variants"
                  role="group"
                  aria-labelledby="artisan-listing-variants-label"
                >
                  <div className="artisan-cabinet__label-row">
                    <span
                      id="artisan-listing-variants-label"
                      className="artisan-cabinet__label"
                    >
                      {listingForm.type === "service"
                        ? "Варіанти (період участі, вид практики)"
                        : "Варіанти (об’єм, розмір, вага)"}
                    </span>
                    <button
                      id="artisan-listing-add-variant"
                      type="button"
                      className="button button--secondary button--sm"
                      disabled={
                        listingForm.priceVariants.length >=
                        MAX_ARTISAN_PRICE_VARIANTS
                      }
                      onClick={() =>
                        (() => {
                          const nextIndex = listingForm.priceVariants.length;
                          setAssistantFocus(`priceVariants.${nextIndex}.label`);
                          updateListingField("priceVariants", [
                            ...listingForm.priceVariants,
                            {
                              label: "",
                              priceUah: "",
                              free: false,
                              description: "",
                            },
                          ]);
                        })()
                      }
                    >
                      + Додати варіант
                    </button>
                  </div>
                  {listingForm.priceVariants.map((variant, index) => (
                    <div
                      // Rows are controlled and the field IDs reflect their current position.
                      key={index}
                      className="artisan-variants__row"
                      role="group"
                      aria-label={`Варіант ${index + 1}`}
                    >
                      {(["label", "priceUah"] as const).map((field) => {
                        const id = `artisan-listing-variant-${index}-${field}`;
                        const error =
                          listingErrors[`priceVariants.${index}.${field}`];
                        const isPrice = field === "priceUah";
                        return (
                          <div key={field}>
                            <input
                              id={id}
                              className="artisan-cabinet__control"
                              aria-label={
                                isPrice ? "Ціна, ₴" : "Назва варіанта"
                              }
                              placeholder={
                                isPrice
                                  ? "Ціна, ₴"
                                  : listingForm.type === "service"
                                    ? "Назва, напр. 1 місяць"
                                    : "Назва, напр. 10 мл"
                              }
                              type={isPrice ? "number" : "text"}
                              {...(isPrice
                                ? {
                                    min: variant.free ? 0 : 1,
                                    max: 100_000,
                                    step: 1,
                                    inputMode: "numeric",
                                  }
                                : { maxLength: 60 })}
                              value={
                                isPrice && variant.free ? "0" : variant[field]
                              }
                              disabled={isPrice && variant.free}
                              onChange={(event) => {
                                setAssistantFocus(
                                  `priceVariants.${index}.${field}`,
                                );
                                updateListingField(
                                  "priceVariants",
                                  listingForm.priceVariants.map(
                                    (row, rowIndex) =>
                                      rowIndex === index
                                        ? {
                                            ...row,
                                            [field]: event.target.value,
                                            ...(field === "priceUah"
                                              ? { free: false }
                                              : {}),
                                          }
                                        : row,
                                  ),
                                );
                              }}
                              aria-invalid={error ? true : undefined}
                              aria-describedby={
                                error ? `${id}-error` : undefined
                              }
                            />
                            {error ? (
                              <p
                                id={`${id}-error`}
                                className="artisan-cabinet__field-error"
                              >
                                {error}
                              </p>
                            ) : null}
                          </div>
                        );
                      })}
                      <label className="artisan-variant-free">
                        <input
                          type="checkbox"
                          checked={variant.free}
                          aria-label={`Варіант ${index + 1} безкоштовний`}
                          onChange={(event) =>
                            updateListingField(
                              "priceVariants",
                              listingForm.priceVariants.map((row, rowIndex) =>
                                rowIndex === index
                                  ? {
                                      ...row,
                                      free: event.target.checked,
                                      priceUah: event.target.checked
                                        ? "0"
                                        : row.priceUah === "0"
                                          ? ""
                                          : row.priceUah,
                                    }
                                  : row,
                              ),
                            )
                          }
                        />
                        <span>Безкоштовно</span>
                      </label>
                      <div className="artisan-variants__description">
                        <label
                          htmlFor={`artisan-listing-variant-${index}-description`}
                          className="artisan-cabinet__label"
                        >
                          Опис варіанта (необов’язково)
                        </label>
                        <textarea
                          id={`artisan-listing-variant-${index}-description`}
                          className="artisan-cabinet__control artisan-cabinet__textarea"
                          rows={3}
                          maxLength={500}
                          placeholder="Що входить, тривалість, особливості…"
                          value={variant.description ?? ""}
                          onChange={(event) => {
                            setAssistantFocus(
                              `priceVariants.${index}.description`,
                            );
                            updateListingField(
                              "priceVariants",
                              listingForm.priceVariants.map((row, rowIndex) =>
                                rowIndex === index
                                  ? {
                                      ...row,
                                      description: event.target.value,
                                    }
                                  : row,
                              ),
                            );
                          }}
                          aria-invalid={
                            listingErrors[`priceVariants.${index}.description`]
                              ? true
                              : undefined
                          }
                          aria-describedby={
                            listingErrors[`priceVariants.${index}.description`]
                              ? `artisan-listing-variant-${index}-description-error`
                              : undefined
                          }
                        />
                        {listingErrors[`priceVariants.${index}.description`] ? (
                          <p
                            id={`artisan-listing-variant-${index}-description-error`}
                            className="artisan-cabinet__field-error"
                          >
                            {
                              listingErrors[
                                `priceVariants.${index}.description`
                              ]
                            }
                          </p>
                        ) : null}
                      </div>
                      <div
                        className="artisan-variants__actions"
                        aria-label={`Порядок варіанта ${index + 1}`}
                      >
                        <button
                          type="button"
                          className="button button--secondary button--sm"
                          aria-label={`Перемістити варіант ${index + 1} угору`}
                          disabled={index === 0}
                          onClick={() => moveVariant(index, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="button button--secondary button--sm"
                          aria-label={`Перемістити варіант ${index + 1} униз`}
                          disabled={
                            index === listingForm.priceVariants.length - 1
                          }
                          onClick={() => moveVariant(index, 1)}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="button button--secondary button--sm"
                          aria-label={`Прибрати варіант ${index + 1}`}
                          onClick={() => removeVariant(index)}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  ))}
                  {listingErrors.priceVariants ? (
                    <p className="artisan-cabinet__field-error">
                      {listingErrors.priceVariants}
                    </p>
                  ) : null}
                  {hasVariants ? (
                    <p className="artisan-cabinet__hint" aria-live="polite">
                      {startingPrice === null
                        ? "Стартова ціна з’явиться після заповнення цін варіантів."
                        : `Стартова ціна: ${startingPrice === 0 && !hasFreeAndPaidVariants ? "Безкоштовно" : `від ${formatHryvnia(startingPrice)}`}`}
                    </p>
                  ) : null}
                  {listingForm.priceVariants.some(({ description }) =>
                    /додатков(?:а|ий|е|і)?\s+(?:опц|послуг|скраб)/iu.test(
                      description,
                    ),
                  ) ? (
                    <p className="notice notice--warning" role="status">
                      Перевірте, чи серед варіантів вказана основна послуга.
                      Стартову ціну вітрина бере з найдешевшого варіанта, навіть
                      якщо його описано як додаткову опцію.
                    </p>
                  ) : null}
                </div>

                {!hasVariants ? (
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
                ) : null}
                {mediaUpload.enabled ? (
                  <div className="form-group artisan-cabinet__field-full artisan-draft-photos">
                    <label
                      htmlFor="artisan-draft-photos"
                      className="artisan-cabinet__label"
                    >
                      Фото позиції
                    </label>
                    {editor.kind === "edit" &&
                    editedListingPhotos.length > 0 ? (
                      <>
                        <p className="artisan-cabinet__hint">
                          Наявні фото. Приберіть зайве, щоб замінити його новим.
                        </p>
                        <ul
                          className="artisan-draft-photos__previews"
                          aria-label="Наявні фото позиції"
                        >
                          {editedListingPhotos.map((photo, index) => (
                            <li
                              key={photo.id}
                              data-confirming={
                                photo.id === confirmingPhotoId || undefined
                              }
                            >
                              <ListingPhoto
                                listingId={editor.listingId}
                                photo={photo}
                                alt={`Фото ${index + 1}: ${
                                  editedListing?.title ?? listingForm.title
                                }`}
                              />
                              <button
                                type="button"
                                className="button button--secondary button--sm"
                                aria-label={`Прибрати фото ${index + 1}`}
                                disabled={deletingPhotoId !== null}
                                onClick={() => setConfirmingPhotoId(photo.id)}
                              >
                                Прибрати
                              </button>
                            </li>
                          ))}
                        </ul>
                        {confirmingPhotoIndex >= 0 ? (
                          <div
                            className="artisan-photos__confirm"
                            role="group"
                            aria-label="Підтвердження видалення фото"
                          >
                            <p>
                              Прибрати фото {confirmingPhotoIndex + 1}?
                              Відновити його не вийде.
                            </p>
                            <div className="artisan-photos__confirm-actions">
                              <button
                                type="button"
                                className="button button--danger"
                                disabled={deletingPhotoId !== null}
                                onClick={() => {
                                  if (confirmingPhotoId) {
                                    void removeEditedListingPhoto(
                                      confirmingPhotoId,
                                    );
                                  }
                                }}
                              >
                                {deletingPhotoId
                                  ? "Видаляємо..."
                                  : "Так, видалити"}
                              </button>
                              <button
                                type="button"
                                className="button button--secondary"
                                disabled={deletingPhotoId !== null}
                                onClick={() => setConfirmingPhotoId(null)}
                              >
                                Скасувати
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </>
                    ) : null}
                    <input
                      id="artisan-draft-photos"
                      className="artisan-cabinet__control"
                      type="file"
                      accept={DRAFT_PHOTO_ACCEPT}
                      multiple
                      disabled={
                        uploadedDraftPhotoCount + draftPhotos.length >=
                        draftPhotoLimit
                      }
                      aria-describedby="artisan-draft-photos-hint"
                      onChange={addDraftPhotos}
                    />
                    <p
                      id="artisan-draft-photos-hint"
                      className="artisan-cabinet__hint"
                    >
                      Фото: {uploadedDraftPhotoCount + draftPhotos.length} з{" "}
                      {draftPhotoLimit}. Перше фото стане обкладинкою.
                    </p>
                    {draftPhotos.length > 0 ? (
                      <ul
                        className="artisan-draft-photos__previews"
                        aria-label="Вибрані фото"
                      >
                        {draftPhotos.map(({ file, url }) => (
                          <li key={url}>
                            <img src={url} alt={file.name} />
                            <button
                              type="button"
                              className="button button--secondary button--sm"
                              aria-label={`Прибрати фото: ${file.name}`}
                              onClick={() => removeDraftPhoto(url)}
                            >
                              Прибрати
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {draftPhotoNotice ? (
                      <p className="artisan-cabinet__field-error" role="alert">
                        {draftPhotoNotice}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {editor.kind === "create" &&
                aiDraftEnabled &&
                !aiAssistanceHidden ? (
                  <div className="form-group artisan-cabinet__field-full artisan-ai-box">
                    <p className="artisan-cabinet__hint">
                      {ARTISAN_AI_DRAFT_PRIVACY}
                    </p>
                    <label
                      htmlFor="artisan-ai-note"
                      className="artisan-cabinet__label"
                    >
                      Нотатка для ШІ-помічника{" "}
                      {draftPhotos.length > 0 ? "(необов’язково)" : ""}
                    </label>
                    <div className="artisan-ai-box__row">
                      <input
                        id="artisan-ai-note"
                        type="text"
                        className="artisan-cabinet__control"
                        placeholder="Напр.: свічка з бджолиного воску, лаванда, 200 мл, 380 грн"
                        maxLength={600}
                        value={aiNote}
                        onChange={(event) => setAiNote(event.target.value)}
                        onKeyDown={(event) => {
                          if (
                            event.key === "Enter" &&
                            !event.nativeEvent.isComposing
                          ) {
                            event.preventDefault();
                            void handleGenerateAi("draft");
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="button button--secondary button--sm"
                        disabled={
                          isGeneratingAi ||
                          isSavingListing ||
                          !canGenerateDraft ||
                          !aiDataConsent
                        }
                        aria-busy={generatingAiMode === "draft" || undefined}
                        onClick={() => void handleGenerateAi("draft")}
                      >
                        {generatingAiMode === "draft"
                          ? "Готуємо чернетку..."
                          : "Заповнити картку з фото / нотатки ✨"}
                      </button>
                    </div>
                    {aiError?.mode === "draft" ? (
                      <p className="artisan-cabinet__field-error" role="alert">
                        {aiError.message}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </fieldset>

              <ListingEditorPreview
                form={listingForm}
                existingListingId={
                  editor.kind === "edit"
                    ? editor.listingId
                    : (savedDraft?.listingId ?? "")
                }
                existingPhotos={
                  savedDraft
                    ? (listings.find(
                        (listing) => listing.id === savedDraft.listingId,
                      )?.media ?? [])
                    : editedListingPhotos
                }
                newPhotos={draftPhotos}
              />

              {Object.keys(listingErrors).length > 0 ? (
                <div className="notice notice--warning" role="alert">
                  <p>{VALIDATION_SUMMARY_MESSAGE}</p>
                </div>
              ) : null}

              {listingSubmitError ? (
                <div className="notice notice--warning" role="alert">
                  <p>{listingSubmitError}</p>
                </div>
              ) : null}

              {aiWarnings.length > 0 ? (
                <div
                  className="notice notice--warning artisan-cabinet__ai-warnings"
                  role="status"
                >
                  <p>Перед збереженням перевірте ці підказки:</p>
                  <ul>
                    {aiWarnings.map((warning, index) => (
                      <li key={index}>{warning}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="artisan-cabinet__form-actions">
                <button
                  type="submit"
                  className="button button--primary"
                  disabled={isSavingListing || isGeneratingAi}
                  value="submit"
                >
                  {isSavingListing
                    ? "Зберігаємо..."
                    : isEditingPublishedVersion || editor.kind === "create"
                      ? "Зберегти і надіслати на модерацію"
                      : "Зберегти зміни"}
                </button>
                {editor.kind === "create" || isEditingPublishedVersion ? (
                  <button
                    type="submit"
                    className="button button--secondary"
                    disabled={isSavingListing || isGeneratingAi}
                    value="draft"
                  >
                    Зберегти як чернетку
                  </button>
                ) : null}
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

        {!aiAssistanceHidden && aiAssistantEnabled ? (
          <ArtisanAiWidget
            refreshKey={artisanAiRefreshKey}
            profileDescription={profileData.profile.summary ?? ""}
            onSessionExpired={() => setViewState("unauthenticated")}
          />
        ) : null}
      </div>
    </section>
  );
}

function ListingEditorPreview({
  form,
  existingListingId,
  existingPhotos,
  newPhotos,
}: {
  form: ListingFormState;
  existingListingId?: string;
  existingPhotos: ArtisanListingMedia[];
  newPhotos: DraftPhoto[];
}) {
  const category = vendorCategoryOptions.find(
    (option) => option.value === form.categorySlug,
  )?.label;
  const hasVariants = form.priceVariants.length > 0;
  const hasGroup =
    form.type === "service" && form.serviceParticipation.includes("group");
  const groupCountLabel = formatGroupParticipantCount(
    form.minParticipants,
    form.maxParticipants,
  );
  const participation = form.serviceParticipation
    .map((value) => {
      const label = artisanServiceParticipationLabels[value];
      return value === "group" && groupCountLabel
        ? `${label} (${groupCountLabel})`
        : label;
    })
    .join(" · ");

  return (
    <details className="artisan-listing-preview">
      <summary>Попередній перегляд картки</summary>
      <article
        className="artisan-listing-preview__card"
        aria-label="Попередній перегляд картки позиції"
      >
        <div className="artisan-listing-preview__body">
          {category ? (
            <p className="artisan-listing-preview__category">{category}</p>
          ) : null}
          <h3>{form.title.trim() || "Назва позиції"}</h3>
          {form.description.trim() ? <p>{form.description.trim()}</p> : null}
          {form.type === "service" ? (
            <dl className="artisan-listing-preview__details">
              {form.serviceFormats.length > 0 ? (
                <div>
                  <dt>Формат</dt>
                  <dd>
                    {form.serviceFormats
                      .map((format) => artisanServiceFormatLabels[format])
                      .join(" · ")}
                  </dd>
                </div>
              ) : null}
              {participation ? (
                <div>
                  <dt>Участь</dt>
                  <dd>{participation}</dd>
                </div>
              ) : null}
              {form.duration.trim() ? (
                <div>
                  <dt>Тривалість</dt>
                  <dd>{form.duration.trim()}</dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          {hasVariants ? (
            <ul
              className="artisan-listing-preview__variants"
              aria-label="Варіанти та ціни"
            >
              {form.priceVariants.map((variant, index) => {
                const priceText = formatListingEditorPrice(
                  variant.priceUah,
                  "variant",
                  variant.free,
                );
                return (
                  <li key={`${index}-${variant.label}`}>
                    {variant.label.trim() || `Варіант ${index + 1}`} —{" "}
                    {priceText}
                    {hasGroup && form.priceUnit
                      ? ` / ${artisanServicePriceUnitLabels[form.priceUnit].toLocaleLowerCase("uk-UA")}`
                      : ""}
                    {variant.description.trim() ? (
                      <span>{variant.description.trim()}</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="artisan-listing-preview__price">
              {formatListingEditorPrice(form.priceUah, "base")}
              {hasGroup && form.priceUnit
                ? ` / ${artisanServicePriceUnitLabels[form.priceUnit].toLocaleLowerCase("uk-UA")}`
                : ""}
            </p>
          )}
        </div>
        {existingListingId && existingPhotos.length > 0 ? (
          <ul
            className="artisan-listing-preview__photos"
            aria-label="Фото картки"
          >
            {existingPhotos.map((photo, index) => (
              <li key={photo.id}>
                <ListingPhoto
                  listingId={existingListingId}
                  photo={photo}
                  alt={`Фото ${index + 1}: ${form.title || "позиції"}`}
                />
              </li>
            ))}
          </ul>
        ) : null}
        {newPhotos.length > 0 ? (
          <ul
            className="artisan-listing-preview__photos"
            aria-label="Нові фото картки"
          >
            {newPhotos.map(({ file, url }) => (
              <li key={url}>
                <img src={url} alt={file.name} />
              </li>
            ))}
          </ul>
        ) : null}
      </article>
    </details>
  );
}
