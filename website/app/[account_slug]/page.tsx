import Link from 'next/link';
import { ShoppingCart, FileText, CreditCard, Calendar, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CustomerMetricCard } from '@/components/features/customer/CustomerMetricCard';
import { OrderHistoryTable } from '@/components/features/customer/OrderHistoryTable';
import { mockCustomerMetrics, mockOrders, mockInvoices } from '@/lib/mock-data';

type Props = { params: Promise<{ account_slug: string }> };

export default async function AccountCustomerDashboardPage({ params }: Props) {
  const { account_slug } = await params;
  const base = `/${account_slug}`;

  const myOrders = mockOrders.filter((o) => o.customerId === 'c1');
  const myInvoices = mockInvoices.filter((i) => i.customerId === 'c1');

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <CustomerMetricCard
          metric={mockCustomerMetrics.totalOrders}
          icon={ShoppingCart}
          accentColor="bg-info/10 text-info"
        />
        <CustomerMetricCard
          metric={mockCustomerMetrics.openInvoices}
          icon={FileText}
          accentColor="bg-warning/10 text-warning"
        />
        <CustomerMetricCard
          metric={mockCustomerMetrics.lastOrderDate}
          icon={Calendar}
          accentColor="bg-primary/10 text-primary"
        />
        <CustomerMetricCard
          metric={mockCustomerMetrics.outstandingBalance}
          icon={CreditCard}
          accentColor="bg-orange-500/10 text-orange-600 dark:text-orange-400"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="border-border/60 lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle
              className="text-title font-semibold"
              style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
            >
              Recent Orders
            </CardTitle>
            <Button asChild variant="ghost" size="sm" className="text-data leading-4 text-primary gap-1">
              <Link href={`${base}/orders`}>
                View all <ArrowRight className="h-3 w-3" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="p-0 pb-1">
            <OrderHistoryTable orders={myOrders} />
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card className="border-border/60">
            <CardHeader className="pb-3">
              <CardTitle
                className="text-title font-semibold"
                style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
              >
                Open Invoices
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {myInvoices.map((invoice) => (
                <div key={invoice.id} className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-data leading-4 font-medium text-foreground truncate">{invoice.invoiceNumber}</p>
                    <p className="text-note text-muted-foreground">
                      Due:{' '}
                      {new Date(invoice.dueAt).toLocaleDateString('en-GB', {
                        day: 'numeric',
                        month: 'short',
                      })}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-data leading-4 font-semibold text-foreground tabular-nums">
                      ${invoice.balance.toFixed(2)}
                    </p>
                    <Badge
                      variant="outline"
                      className={
                        invoice.status === 'overdue'
                          ? 'text-note bg-destructive/10 text-destructive border-destructive/25 mt-0.5'
                          : 'text-note bg-warning/10 text-warning border-warning/25 mt-0.5'
                      }
                    >
                      {invoice.status === 'overdue' ? 'Overdue' : 'Open'}
                    </Badge>
                  </div>
                </div>
              ))}
              <Button asChild variant="outline" size="sm" className="w-full text-data leading-4 mt-2">
                <Link href={`${base}/invoicing`}>View Statements</Link>
              </Button>
            </CardContent>
          </Card>

          <Card className="border-border/60 bg-primary/5 border-primary/20">
            <CardContent className="p-5">
              <h3
                className="text-nav font-semibold text-foreground mb-2"
                style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
              >
                Next Delivery
              </h3>
              <div className="flex items-center gap-2 mb-3">
                <Calendar className="h-4 w-4 text-primary" />
                <span className="text-nav font-medium text-foreground">Tuesday, 17 Dec 2024</span>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-data leading-4">
                  <span className="text-muted-foreground">Pane di Altamura 1kg</span>
                  <span className="font-medium text-foreground">6x</span>
                </div>
              </div>
              <Button asChild size="sm" className="w-full mt-4 text-data leading-4">
                <Link href={`${base}/orders`}>Manage Order</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
