import { createClient } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Plus } from 'lucide-react';

const methodLabels: Record<string, string> = {
  bank_transfer: 'Bank Transfer',
  credit_card: 'Credit Card',
  cash: 'Cash',
  cheque: 'Cheque',
};

type Payment = { ar_payment_id: number; payment_number: string | null; payment_date: string; amount: number; payment_method: string | null; reference_number: string | null };

export default async function AccountPaymentsPage(props: { params: Promise<{ account_slug: string }> }) {
  const { account_slug } = await props.params;
  const supabase = await createClient();
  // the customer behind this portal address, then its payments (row security keeps a customer user to their own account)
  const { data: customer } = await supabase.rpc('fnd_customer_by_slug_get', { p_slug: account_slug });
  const customerId = (customer as { customer_id: number } | null)?.customer_id ?? null;
  const { data, error } = customerId === null
    ? { data: [], error: null }
    : await supabase.rpc('ar_customer_payments_get', { p_customer_id: customerId });
  const myPayments = (data ?? []) as Payment[];

  if (error) {
    console.error(error);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2
            className="text-2xl font-bold text-foreground"
            style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
          >
            Payment Management
          </h2>
          <p className="text-nav text-muted-foreground mt-0.5">Manage and track your payments</p>
        </div>
        <Button size="sm" className="gap-1.5">
          <Plus className="h-3.5 w-3.5" />
          Make a Payment
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card className="border-border/60">
          <CardContent className="p-4">
            <div
              className="text-2xl font-bold text-foreground mb-0.5 tabular-nums"
              style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
            >
              $186.00
            </div>
            <div className="text-data leading-4 text-muted-foreground font-medium">Amount Due Now</div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="p-4">
            <div
              className="text-2xl font-bold text-success mb-0.5 tabular-nums"
              style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
            >
              $0.00
            </div>
            <div className="text-data leading-4 text-muted-foreground font-medium">Credits Available</div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="p-4">
            <div
              className="text-2xl font-bold text-foreground mb-0.5"
              style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
            >
              30 days
            </div>
            <div className="text-data leading-4 text-muted-foreground font-medium">Standard Payment Terms</div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-border/60">
        <CardHeader className="pb-3">
          <CardTitle
            className="text-title font-semibold"
            style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
          >
            Payment History
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 pb-1">
          <div className="rounded-xl overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40 border-b border-border/60">
                  <TableHead className="text-data leading-4 font-semibold text-muted-foreground">Payment #</TableHead>
                  <TableHead className="text-data leading-4 font-semibold text-muted-foreground">Method</TableHead>
                  <TableHead className="text-data leading-4 font-semibold text-muted-foreground">Reference</TableHead>
                  <TableHead className="text-data leading-4 font-semibold text-muted-foreground">Date</TableHead>
                  <TableHead className="text-right text-data leading-4 font-semibold text-muted-foreground">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {myPayments?.map((payment) => (
                  <TableRow
                    key={payment.ar_payment_id}
                    className="border-b border-border/40 hover:bg-muted/20 transition-colors"
                  >
                    <TableCell className="font-mono text-data leading-4 text-muted-foreground">
                      {payment.payment_number}
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="text-data leading-4">
                        {(payment.payment_method && methodLabels[payment.payment_method]) ?? payment.payment_method}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-data leading-4 text-muted-foreground">{payment.reference_number}</span>
                    </TableCell>
                    <TableCell>
                      <span className="text-data leading-4 text-muted-foreground">
                        {new Date(payment.payment_date).toLocaleDateString('en-GB', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <span className="text-nav font-semibold text-success tabular-nums">
                        ${Number(payment.amount).toFixed(2)}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
