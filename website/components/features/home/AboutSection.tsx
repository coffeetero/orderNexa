// Alpine's story, from its public site (alpinebakerynj.com). Content pass only; the page is to be redesigned.
export function AboutSection() {
  return (
    <section id="about" className="py-24 bg-muted/30">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-16 lg:grid-cols-2 items-center">
          <div>
            <div className="mb-4">
              <span className="text-xs font-medium uppercase tracking-widest text-primary">About us</span>
            </div>
            <h2
              className="text-4xl font-bold text-foreground sm:text-5xl mb-6 leading-tight"
              style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
            >
              Our Story, <em className="not-italic text-primary">Freshly Baked</em>
            </h2>
            <p className="text-muted-foreground text-lg leading-relaxed mb-6">
              Alpine Bakery is an artisan European-style wholesale bakery at 521 30th St in Union City, NJ, just minutes
              from the Lincoln Tunnel. Since 1997 we have delivered fresh, high-quality breads daily to restaurants,
              hotels, cafés, caterers, retailers and corporate foodservice providers, including S&amp;P 500 companies,
              throughout the New York City metro area.
            </p>
            <p className="text-muted-foreground leading-relaxed mb-6">
              We specialize in traditional European-style breads like brioche, pretzel and ciabatta, and offer a full
              range of baked goods. What sets us apart is our commitment to customizing flavors and shapes based on
              customer feedback, so every product is tailored to our clients&apos; needs.
            </p>
            <p className="text-muted-foreground leading-relaxed">
              Our mission is simple: consistent quality, exceptional service and reliable delivery. Whether you are a
              local café or a luxury hotel, Alpine Bakery is your trusted partner for fresh, flavorful bread crafted with
              care.
            </p>
          </div>

          <div className="relative rounded-2xl overflow-hidden h-96">
            <img
              src="/images/alpine/ciabatta-baguette.jpg"
              alt="Alpine Bakery ciabatta baguettes"
              className="h-full w-full object-cover"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
