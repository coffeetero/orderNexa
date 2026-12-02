import { HeroSection } from '@/components/features/home/HeroSection';
import { FeaturedProducts } from '@/components/features/home/FeaturedProducts';
import { AboutSection } from '@/components/features/home/AboutSection';
import { ContactSection } from '@/components/features/home/ContactSection';

type HomeContentProps = {
  withFooter?: boolean;
};

export function HomeContent({ withFooter = true }: HomeContentProps) {
  return (
    <>
      <HeroSection />
      <FeaturedProducts />
      <AboutSection />
      <ContactSection />
      {withFooter ? (
        <footer className="border-t border-border bg-muted/30 py-10">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
              <span
                className="text-lg font-semibold text-foreground"
                style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
              >
                Alpine<span className="text-primary"> Bakery</span>
              </span>
              <p className="text-sm text-muted-foreground">
                &copy; {new Date().getFullYear()} Alpine Bakery. All rights reserved.
              </p>
              <div className="flex gap-6 text-sm text-muted-foreground">
                <a href="#contact" className="hover:text-foreground transition-colors">
                  Contact
                </a>
              </div>
            </div>
          </div>
        </footer>
      ) : null}
    </>
  );
}
