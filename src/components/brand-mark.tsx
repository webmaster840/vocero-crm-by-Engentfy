import type { Branding } from "@/lib/branding";
import {
  BRAND_MARK_BOTTOM,
  BRAND_MARK_TOP,
  BRAND_MARK_VIEWBOX,
  BRAND_WORDMARK_PATH,
  BRAND_WORDMARK_VIEWBOX,
  isEngentfyName,
} from "@/lib/brand";
import { faviconHref, faviconInitial } from "@/lib/favicon";
import { cn } from "@/lib/utils";

/**
 * Lo que la marca necesita para dibujarse: el nombre, el acento y si hay
 * logo subido (el acento entra en la URL versionada del icono generado).
 */
export type BrandingMark = Pick<Branding, "name" | "accent" | "favicon">;

/**
 * El símbolo de Engentfy: dos paralelogramos que se cruzan, como en
 * engentfy.com. Hereda `currentColor`: píntalo con `text-brand` (o blanco
 * sobre el mosaico).
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox={BRAND_MARK_VIEWBOX} aria-hidden="true" className={className}>
      <path d={BRAND_MARK_TOP} fill="currentColor" fillRule="evenodd" />
      <path d={BRAND_MARK_BOTTOM} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}

/** El wordmark «engentfy» en contorno: se ve igual con cualquier letra elegida. */
export function BrandWordmark({ className }: { className?: string }) {
  return (
    <svg
      viewBox={BRAND_WORDMARK_VIEWBOX}
      aria-hidden="true"
      className={cn("w-auto", className)}
    >
      <path d={BRAND_WORDMARK_PATH} fill="currentColor" />
    </svg>
  );
}

/**
 * Mosaico cuadrado con degradado del acento: es el favicon en grande. Con un
 * logo subido lleva el logo (el MISMO archivo y la MISMA URL versionada que
 * la pestaña, así lo que se sube en Ajustes → Marca se ve en los dos sitios);
 * sin él, el símbolo de Engentfy o la inicial del nombre white-label.
 */
export function BrandTile({
  branding,
  className,
}: {
  branding: BrandingMark;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "brand-tile flex shrink-0 items-center justify-center overflow-hidden text-brand-fg",
        className
      )}
      aria-hidden
    >
      {branding.favicon ? (
        // Sin next/image a propósito: es un archivo de una ruta propia, ya
        // pequeño; pasarlo por el optimizador sería trabajo para no ahorrar.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={faviconHref(branding)}
          alt=""
          className="h-full w-full object-contain"
        />
      ) : isEngentfyName(branding.name) ? (
        <BrandMark className="h-[66%] w-[66%] text-white" />
      ) : (
        <span className="font-bold leading-none">{faviconInitial(branding.name)}</span>
      )}
    </span>
  );
}

/** Alto del wordmark (el símbolo va a ~70 % de él, como en engentfy.com). */
const WORDMARK_SIZE = {
  md: "h-[19px]",
  lg: "h-[28px]",
} as const;

const MARK_SIZE = {
  md: "h-[20px] w-[20px]",
  lg: "h-[30px] w-[30px]",
} as const;

const CRM_SIZE = {
  md: "text-[12px] px-1.5 py-[3px] rounded-[6px]",
  lg: "text-[15px] px-2 py-1 rounded-[8px]",
} as const;

const TILE_SIZE = {
  md: "h-[30px] w-[30px] rounded-[9px] text-[15px]",
  lg: "h-[44px] w-[44px] rounded-[13px] text-[22px]",
} as const;

/**
 * La marca completa, como en la cabecera de engentfy.com: símbolo + wordmark
 * «engentfy» y la etiqueta «CRM». Una instancia rebautizada ve en su lugar el
 * mosaico con la inicial y su nombre (white-label). Con logo subido gana el
 * logo, se llame como se llame: quien sube un archivo quiere verlo.
 */
export function BrandLogo({
  branding,
  size = "md",
  className,
}: {
  branding: BrandingMark;
  size?: keyof typeof WORDMARK_SIZE;
  className?: string;
}) {
  if (isEngentfyName(branding.name) && !branding.favicon) {
    return (
      <span
        className={cn("flex items-center gap-2 text-foreground", className)}
        role="img"
        aria-label={branding.name}
      >
        <BrandMark className={cn("shrink-0 text-brand", MARK_SIZE[size])} />
        <BrandWordmark className={cn("shrink-0", WORDMARK_SIZE[size])} />
        <span
          className={cn(
            // tint + text: el par que lib/branding garantiza a ≥ 4.5:1 en
            // claro, en oscuro y dentro de la barra lateral.
            "bg-brand-tint font-bold leading-none tracking-[0.02em] text-brand-text",
            CRM_SIZE[size]
          )}
        >
          CRM
        </span>
      </span>
    );
  }
  return (
    <span className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <BrandTile branding={branding} className={TILE_SIZE[size]} />
      <span
        className={cn(
          "truncate font-[750] leading-none tracking-tight",
          size === "lg" ? "text-[26px]" : "text-[17px]"
        )}
      >
        {branding.name}
      </span>
    </span>
  );
}
