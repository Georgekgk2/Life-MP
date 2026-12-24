import cabinetStyles from "@/components/artisan-cabinet-v3.module.css";
import type { CabinetSection } from "@/lib/artisan-today";

const LABELS: { section: CabinetSection; label: string }[] = [
  { section: "today", label: "Сьогодні" },
  { section: "listings", label: "Позиції" },
  { section: "inquiries", label: "Звернення" },
  { section: "profile", label: "Профіль" },
];

/** Links, not tabs: every section has its own address, so «Back» works. */
export function ArtisanCabinetNav({
  current,
  showInquiries,
  unreadMessages,
  onNavigate,
}: {
  current: CabinetSection;
  showInquiries: boolean;
  unreadMessages: number;
  onNavigate: () => void;
}) {
  return (
    <nav className={cabinetStyles["sectionNav"]} aria-label="Розділи кабінету">
      {LABELS.filter(
        ({ section }) => section !== "inquiries" || showInquiries,
      ).map(({ section, label }) => (
        <a
          key={section}
          href={`#${section}`}
          aria-current={current === section ? "page" : undefined}
          onClick={onNavigate}
        >
          {label}
          {section === "inquiries" && unreadMessages > 0 ? (
            <>
              {" "}
              <span className="artisan-cabinet__unread-badge">
                +{unreadMessages}
              </span>
            </>
          ) : null}
        </a>
      ))}
    </nav>
  );
}
