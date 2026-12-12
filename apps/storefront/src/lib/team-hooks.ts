import { useCallback, useEffect, useRef, useState } from "react";

import { TeamApiError, type TeamPage } from "@/lib/team-api";
import type { TeamNotification } from "@/schema/team-portal";

const UNEXPECTED_ERROR = "Щось пішло не так. Спробуйте ще раз.";

type ListState<Item> = {
  status: "loading" | "error" | "ready";
  items: Item[];
  count: number;
  error: string | null;
};

/** A paginated queue. `loadPage` must be stable; a new identity reloads. */
export function useTeamList<Item extends { id: string }>(
  loadPage: (offset: number) => Promise<TeamPage<Item>>,
  onUnauthorized: () => void,
) {
  const [state, setState] = useState<ListState<Item>>({
    status: "loading",
    items: [],
    count: 0,
    error: null,
  });
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  // Responses that arrive after a newer reload (or unmount) are dropped.
  const generation = useRef(0);

  const reload = useCallback(async () => {
    const current = ++generation.current;
    setState({ status: "loading", items: [], count: 0, error: null });
    setMoreError(null);
    setIsLoadingMore(false);
    try {
      const page = await loadPage(0);
      if (current !== generation.current) return;
      setState({ status: "ready", ...page, error: null });
    } catch (error) {
      if (current !== generation.current) return;
      if (error instanceof TeamApiError && error.status === 401) {
        onUnauthorized();
        return;
      }
      setState({
        status: "error",
        items: [],
        count: 0,
        error: error instanceof TeamApiError ? error.message : UNEXPECTED_ERROR,
      });
    }
  }, [loadPage, onUnauthorized]);

  useEffect(() => {
    void reload();
    return () => {
      generation.current += 1;
    };
  }, [reload]);

  async function loadMore() {
    const current = generation.current;
    setIsLoadingMore(true);
    setMoreError(null);
    try {
      const page = await loadPage(state.items.length);
      if (current !== generation.current) return;
      setState((previous) => {
        const known = new Set(previous.items.map((item) => item.id));
        const items = [
          ...previous.items,
          ...page.items.filter((item) => !known.has(item.id)),
        ];
        return {
          ...previous,
          items,
          // An empty page means the queue shrank: stop offering more.
          count: page.items.length === 0 ? items.length : page.count,
        };
      });
    } catch (error) {
      if (current !== generation.current) return;
      if (error instanceof TeamApiError && error.status === 401) {
        onUnauthorized();
        return;
      }
      setMoreError(
        error instanceof TeamApiError ? error.message : UNEXPECTED_ERROR,
      );
    } finally {
      if (current === generation.current) setIsLoadingMore(false);
    }
  }

  /** Replaces an item in place, or drops it from the queue when null. */
  function updateItem(id: string, next: Item | null) {
    setState((previous) => ({
      ...previous,
      items: previous.items.flatMap((item) =>
        item.id === id ? (next ? [next] : []) : [item],
      ),
      count: next ? previous.count : Math.max(0, previous.count - 1),
    }));
  }

  return { ...state, isLoadingMore, moreError, reload, loadMore, updateItem };
}

export type TeamNotice = { tone: "success" | "warning"; text: string };

type DecisionOptions<Item, Target, Result> = {
  submit: (item: Item, target: Target, text: string) => Promise<Result>;
  onDone: (
    item: Item,
    target: Target,
    text: string,
    result: Result,
  ) => TeamNotice | Promise<TeamNotice>;
  /** The item changed on the server behind the moderator's back. */
  onStale: () => void;
  onUnauthorized: () => void;
};

/** Confirmation dialog, in-flight and result state shared by both queues. */
export function useTeamDecision<
  Item extends { id: string },
  Target,
  Result = TeamNotification,
>(options: DecisionOptions<Item, Target, Result>) {
  const [draft, setDraft] = useState<{ item: Item; target: Target } | null>(
    null,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<TeamNotice | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const noticeRef = useRef<HTMLDivElement | null>(null);

  // The card with the pressed button may be gone by now, so the result message
  // takes the focus instead of letting it fall back to <body>.
  useEffect(() => {
    if (notice) noticeRef.current?.focus({ preventScroll: true });
  }, [notice]);

  function open(item: Item, target: Target, trigger: HTMLElement) {
    triggerRef.current = trigger;
    setDialogError(null);
    setNotice(null);
    setDraft({ item, target });
  }

  function cancel() {
    setDraft(null);
    triggerRef.current?.focus();
  }

  async function run(item: Item, target: Target, text: string) {
    setBusyId(item.id);
    setDialogError(null);
    setNotice(null);
    try {
      const result = await options.submit(item, target, text);
      setDraft(null);
      setNotice(await options.onDone(item, target, text, result));
    } catch (error) {
      const status = error instanceof TeamApiError ? error.status : -1;
      const message =
        error instanceof TeamApiError ? error.message : UNEXPECTED_ERROR;
      if (status === 401) {
        options.onUnauthorized();
      } else if (status === 400 || status === 404 || status === 409) {
        // Medusa reports a forbidden listing transition as 400, not 409.
        setDraft(null);
        setNotice({
          tone: "warning",
          text:
            status === 409
              ? "Цей запис уже опрацьовано кимось із команди. Ми оновили список."
              : "Рішення не збережено: запис уже опрацьовано або він недоступний для вас. Ми оновили список.",
        });
        options.onStale();
      } else if (draft) {
        setDialogError(message);
      } else {
        setNotice({ tone: "warning", text: message });
      }
    } finally {
      setBusyId(null);
    }
  }

  return {
    draft,
    busyId,
    dialogError,
    notice,
    noticeRef,
    open,
    cancel,
    run,
    dismissNotice: () => setNotice(null),
  };
}
