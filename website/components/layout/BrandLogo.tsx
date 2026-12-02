/** The company logo: dark lettering on the light theme, the original light lettering on the dark theme. */
export const ALPINE_LOGO = { onLight: '/images/alpine/logo-dark-text.png', onDark: '/images/alpine/logo-light-text.png' };

export function BrandLogo({ alt, className }: { alt: string; className: string }) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- small static logo, no optimisation needed */}
      <img src={ALPINE_LOGO.onLight} alt={alt} className={`${className} dark:hidden`} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={ALPINE_LOGO.onDark} alt={alt} className={`${className} hidden dark:block`} />
    </>
  );
}
