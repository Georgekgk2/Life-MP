"use client";

import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";

import { TeamApplicationsPanel } from "@/components/team-applications-panel";
import { TeamListingsPanel } from "@/components/team-listings-panel";
import { TeamServiceReviewsPanel } from "@/components/team-service-reviews-panel";
import {
  getTeamApplications,
  getTeamListings,
  getTeamMe,
  logoutTeam,
  TeamApiError,
} from "@/lib/team-api";
import { teamRoleLabels, type TeamMe } from "@/schema/team-portal";

const TABS = [
  { id: "applications", label: "Заявки майстрів" },
  { id: "listings", label: "Вироби та послуги" },
  { id: "service-reviews", label: "Відгуки про послуги" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export function TeamDashboard() {
  const router = useRouter();
  const [me, setMe] = useState<TeamMe | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<TabId>("applications");
  const [counts, setCounts] = useState<Partial<Record<TabId, number>>>({});
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const handleUnauthorized = useCallback(() => {
    router.replace("/team/login?reason=session");
  }, [router]);

  // Badge numbers are a convenience: on failure the previous value stays, and
  // the queue itself reports the problem.
  const refreshCounts = useCallback(async () => {
    const [applications, listings] = await Promise.allSettled([
      getTeamApplications("pending", 0, 1),
      getTeamListings("submitted", 0, 1),
    ]);
    setCounts((previous) => ({
      ...previous,
      ...(applications.status === "fulfilled"
        ? { applications: applications.value.count }
        : {}),
      ...(listings.status === "fulfilled"
        ? { listings: listings.value.count }
        : {}),
    }));
  }, []);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    getTeamMe()
      .then((loaded) => {
        if (!active) return;
        setMe(loaded);
        void refreshCounts();
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof TeamApiError && error.status === 401) {
          handleUnauthorized();
          return;
        }
        setLoadError(
          error instanceof TeamApiError
            ? error.message
            : "Не вдалося відкрити модерацію. Спробуйте ще раз.",
        );
      });
    return () => {
      active = false;
    };
  }, [attempt, handleUnauthorized, refreshCounts]);

  async function handleLogout() {
    setIsLoggingOut(true);
    setLogoutError(null);
    try {
      await logoutTeam();
      router.replace("/team/login");
    } catch (error) {
      setLogoutError(
        error instanceof TeamApiError
          ? error.message
          : "Не вдалося вийти. Спробуйте ще раз.",
      );
      setIsLoggingOut(false);
    }
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = TABS.findIndex(({ id }) => id === tab);
    const target = {
      ArrowRight: TABS[(index + 1) % TABS.length],
      ArrowLeft: TABS[(index - 1 + TABS.length) % TABS.length],
      Home: TABS[0],
      End: TABS[TABS.length - 1],
    }[event.key];
    if (!target) return;
    event.preventDefault();
    setTab(target.id);
    document.getElementById(`team-tab-${target.id}`)?.focus();
  }

  const logoutButton = (
    <button
      type="button"
      className="button button--secondary"
      onClick={() => void handleLogout()}
      disabled={isLoggingOut}
    >
      {isLoggingOut ? "Виходимо…" : "Вийти"}
    </button>
  );
  const logoutAlert = logoutError ? (
    <p className="notice notice--warning" role="alert">
      {logoutError}
    </p>
  ) : null;

  if (!me) {
    return (
      <section className="page-section team-page">
        <div className="page-shell team">
          <h1>Модерація</h1>
          {loadError ? (
            <div className="team-state" role="alert">
              <p>{loadError}</p>
              <div className="team-card__actions">
                <button
                  type="button"
                  className="button button--primary"
                  onClick={() => setAttempt((value) => value + 1)}
                >
                  Спробувати ще раз
                </button>
                {logoutButton}
              </div>
            </div>
          ) : (
            <p className="team-state" role="status">
              Завантажуємо…
            </p>
          )}
          {logoutAlert}
        </div>
      </section>
    );
  }

  return (
    <section className="page-section team-page">
      <div className="page-shell team">
        <header className="team__header">
          <div className="team__intro">
            <p className="artisan-cabinet__eyebrow">Команда ЛАЙФ</p>
            <h1>Модерація</h1>
            <p className="team-card__meta">
              {me.user.email ? `${me.user.email} · ` : ""}
              {teamRoleLabels[me.role]}
            </p>
          </div>
          {logoutButton}
        </header>
        {logoutAlert}

        <div className="team-tabs" role="tablist" aria-label="Що перевіряємо">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              id={`team-tab-${id}`}
              type="button"
              role="tab"
              className="team-tabs__tab"
              aria-selected={tab === id}
              aria-controls={`team-panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={handleTabKeyDown}
            >
              <span>{label}</span>
              {counts[id] ? (
                <span className="team-tabs__count">
                  {counts[id]}
                  <span className="visually-hidden"> нових</span>
                </span>
              ) : null}
            </button>
          ))}
        </div>

        {TABS.map(({ id }) => (
          <div
            key={id}
            id={`team-panel-${id}`}
            role="tabpanel"
            aria-labelledby={`team-tab-${id}`}
            hidden={tab !== id}
          >
            {tab !== id ? null : id === "applications" ? (
              <TeamApplicationsPanel
                onUnauthorized={handleUnauthorized}
                onChanged={() => void refreshCounts()}
              />
            ) : id === "listings" ? (
              <TeamListingsPanel
                onUnauthorized={handleUnauthorized}
                onChanged={() => void refreshCounts()}
              />
            ) : (
              <TeamServiceReviewsPanel
                onUnauthorized={handleUnauthorized}
                onChanged={() => void refreshCounts()}
              />
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
