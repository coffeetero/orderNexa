import Link from 'next/link';
import { ArrowRight, Mail, MapPin, MessageSquare, Phone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ContactDialog } from '@/components/features/home/ContactDialog';

// Alpine's contact details, from its public site (alpinebakerynj.com). Content pass only; the page is to be redesigned.
const MAP_URL = 'https://maps.app.goo.gl/U4DkN3sbDyveVKVG7';

export function ContactSection() {
  return (
    <section id="contact" className="py-24 bg-background">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-12 text-center">
          <h2
            className="text-4xl font-bold text-foreground sm:text-5xl mb-4"
            style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
          >
            Interested in working with us?
          </h2>
          <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
            Our friendly team would love to hear from you. Contact us to learn more about our products, request a
            sample or ask about pricing.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 max-w-4xl mx-auto">
          <Card className="border-border/60 bg-card">
            <CardContent className="p-8 space-y-5">
              <h3 className="text-xl font-semibold text-foreground">Contact us</h3>
              <a href="mailto:info@AlpineBakeryNJ.com" className="flex items-center gap-3 text-foreground hover:text-primary">
                <Mail className="h-5 w-5 text-primary" />
                info@AlpineBakeryNJ.com
              </a>
              <a href="tel:+12019020605" className="flex items-center gap-3 text-foreground hover:text-primary">
                <Phone className="h-5 w-5 text-primary" />
                (201) 902-0605
              </a>
              <a
                href={MAP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-3 text-foreground hover:text-primary"
              >
                <MapPin className="h-5 w-5 text-primary" />
                521 30th St, Union City, NJ 07087
              </a>
              <ContactDialog>
                <Button variant="outline" className="w-full">
                  <MessageSquare className="mr-2 h-4 w-4" />
                  Send us a message
                </Button>
              </ContactDialog>
            </CardContent>
          </Card>

          <Card className="border-border/60 bg-primary text-primary-foreground">
            <CardContent className="p-8">
              <h3 className="text-xl font-semibold mb-3">Already a customer?</h3>
              <p className="text-primary-foreground/80 mb-6 leading-relaxed text-sm">
                Log in to place and change orders, manage standing orders, and see your invoices and statements, any
                time, without a phone call. Staff log in here too.
              </p>
              <Button asChild variant="secondary" className="w-full group/btn">
                <Link href="/login">
                  Log in
                  <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover/btn:translate-x-1" />
                </Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  );
}
