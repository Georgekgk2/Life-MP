type DemoCatalogNoteProps = Readonly<{
  /** Heading for the full notice variant. */
  title?: string;
  /** Short inline variant for compact listing sections. */
  compact?: boolean;
}>;

/**
 * Honest disclosure shown when a demo listing surface renders the static demo
 * fixtures because the live Medusa catalog snapshot is unavailable. Prices stay
 * visible next to this note; only the data source is disclosed.
 */
export function DemoCatalogNote({
  title = "Демонстраційні позиції",
  compact = false,
}: DemoCatalogNoteProps) {
  if (compact) {
    return (
      <p className="notice">
        Живий каталог Medusa недоступний — показано демонстраційні позиції з
        цінами у гривнях (₴).
      </p>
    );
  }

  return (
    <aside
      className="notice notice--warning"
      aria-label="Статус демонстраційних даних"
    >
      <h2 className="notice__title">{title}</h2>
      <p>
        Живий каталог Medusa недоступний, тому показано демонстраційні позиції з
        цінами у гривнях (₴). Це записи для ознайомлення з вітриною, а не
        пропозиція до продажу.
      </p>
    </aside>
  );
}
