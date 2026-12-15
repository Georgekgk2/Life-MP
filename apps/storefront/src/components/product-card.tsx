import Link from "next/link";
import type { StorefrontCatalogProduct } from "@life/types";
import { SaveButton } from "./save-button";
import { AddToCartButton } from "./add-to-cart-button";
import { CardImage } from "./card-image";
import { formatHryvnia } from "@/formatters";
import { getArtisanInitials } from "@/lib/profile-photo";

type ProductCardProps = Readonly<{
  product: StorefrontCatalogProduct;
}>;

export function ProductCard({ product }: ProductCardProps) {
  const badge = product.certifiedProductBadge ? (
    <span
      className="badge badge--certified card-media-badge"
      style={{
        background: "var(--color-primary-quiet)",
        color: "var(--color-primary-strong)",
        fontWeight: 600,
      }}
      title={product.certificateTitle}
    >
      ✓ {product.certifiedProductBadge}
    </span>
  ) : product.verifiedVendorBadge ? (
    <span className="badge badge--verified card-media-badge">
      {product.verifiedVendorBadge}
    </span>
  ) : product.organicProductBadge ? (
    <span className="badge badge--organic card-media-badge">
      {product.organicProductBadge}
    </span>
  ) : (
    <span className="badge badge--demo card-media-badge">
      {product.isSynthetic
        ? "Синтетичні локальні дані"
        : "Лише перегляд у демо"}
    </span>
  );

  return (
    <article className="card product-card">
      <div className="card-media-wrap">
        <Link
          href={`/catalog/${product.categorySlug}/${product.slug}`}
          className="card__visual product-card__visual card__visual-link"
          tabIndex={-1}
          aria-hidden="true"
        >
          <CardImage src={product.imageSrc} alt={product.name} />
        </Link>
        {badge}
        <SaveButton product={product} size="sm" className="card-save-overlay" />
      </div>
      <div className="card__content product-card__content">
        {product.provider?.name ? null : (
          <p className="card__eyebrow">Виріб спільноти</p>
        )}
        <h3 className="card__title">
          <Link
            className="card__title-link"
            href={`/catalog/${product.categorySlug}/${product.slug}`}
          >
            {product.name}
          </Link>
        </h3>
        {product.provider?.name ? (
          <p className="card-maker-row">
            <span className="card-maker-avatar" aria-hidden="true">
              {getArtisanInitials(product.provider.name)}
            </span>
            <Link
              href={`/people/${product.provider.handle}`}
              className="text-link product-card__artisan-link"
            >
              Майстер: {product.provider.name}
              {product.provider.region ? ` · ${product.provider.region}` : ""}
            </Link>
          </p>
        ) : null}
        <p className="card__price">
          <data value={product.priceUah}>
            {formatHryvnia(product.priceUah)}
          </data>
        </p>
        <p className="card__description">{product.description}</p>
        <div className="product-card__actions-row">
          <AddToCartButton product={product} size="sm" />
        </div>
      </div>
    </article>
  );
}
