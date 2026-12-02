import { Card, CardContent } from '@/components/ui/card';

// Alpine's wholesale products, from its public site (alpinebakerynj.com). Content pass only; the page is to be redesigned.
const products = [
  {
    name: 'Baguette Ciabatta',
    image: '/images/alpine/ciabatta-baguette.jpg',
    description:
      'A rustic, rectangular loaf with a crispy crust and a chewy, airy interior. Soft and sturdy, perfect for sandwiches or dipping into soups and sauces.',
  },
  {
    name: 'Baguette 9 Grain Demi',
    image: '/images/alpine/nine-grain-demi.jpg',
    description:
      'A hearty demi-baguette packed with a blend of ancient grains: crusty outside, tender and chewy inside, with a complex, nutty flavor.',
  },
  {
    name: 'Baguette Cuban',
    image: '/images/alpine/cuban-baguette.webp',
    description:
      'French and Cuban traditions in one loaf: a crisp, golden crust like a classic French baguette with a soft interior that sets it apart.',
  },
];

export function FeaturedProducts() {
  return (
    <section id="products" className="py-24 bg-background">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-4 flex items-center gap-2">
          <div className="h-px flex-1 bg-border" />
          <span className="text-xs font-medium uppercase tracking-widest text-primary">Artisanal Bread</span>
          <div className="h-px flex-1 bg-border" />
        </div>
        <div className="mb-12 text-center">
          <h2
            className="text-4xl font-bold text-foreground sm:text-5xl mb-4"
            style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
          >
            Our Wholesale Products
          </h2>
          <p className="text-muted-foreground text-lg max-w-2xl mx-auto leading-relaxed">
            Naturally cold proofed and crafted with the finest ingredients. Brioche, pretzel and ciabatta, plus buns,
            kaiser rolls, hot dog rolls, baguettes, sandwich breads and dinner rolls.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {products.map((product) => (
            <Card key={product.name} className="overflow-hidden border-border/60 bg-card">
              <div className="h-56 overflow-hidden">
                <img src={product.image} alt={product.name} className="h-full w-full object-cover" />
              </div>
              <CardContent className="p-5">
                <h3
                  className="text-lg font-semibold text-foreground mb-2 leading-tight"
                  style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
                >
                  {product.name}
                </h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{product.description}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}
