import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { Order, OrderStatus } from '@/lib/types';
import { cn } from '@/lib/utils';

const statusConfig: Record<OrderStatus, { label: string; className: string }> = {
  pending: { label: 'Pending', className: 'bg-warning/10 text-warning border-warning/25' },
  confirmed: { label: 'Confirmed', className: 'bg-info/10 text-info border-info/25' },
  in_production: { label: 'In Production', className: 'bg-primary/10 text-primary border-primary/25' },
  packed: { label: 'Packed', className: 'bg-violet-500/10 text-violet-700 border-violet-500/25' },
  dispatched: { label: 'Dispatched', className: 'bg-orange-500/10 text-orange-700 dark:text-orange-400 border-orange-500/25' },
  delivered: { label: 'Delivered', className: 'bg-success/10 text-success border-success/25' },
  cancelled: { label: 'Cancelled', className: 'bg-destructive/10 text-destructive border-destructive/25' },
};

interface OrderHistoryTableProps {
  orders: Order[];
}

export function OrderHistoryTable({ orders }: OrderHistoryTableProps) {
  return (
    <div className="rounded-xl border border-border/60 overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40 border-b border-border/60">
            <TableHead className="text-data leading-4 font-semibold text-muted-foreground">Order #</TableHead>
            <TableHead className="text-data leading-4 font-semibold text-muted-foreground">Items</TableHead>
            <TableHead className="text-data leading-4 font-semibold text-muted-foreground">Status</TableHead>
            <TableHead className="text-data leading-4 font-semibold text-muted-foreground">Delivery Date</TableHead>
            <TableHead className="text-right text-data leading-4 font-semibold text-muted-foreground">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {orders.map((order) => {
            const status = statusConfig[order.status];
            return (
              <TableRow
                key={order.id}
                className="border-b border-border/40 hover:bg-muted/20 transition-colors cursor-pointer"
              >
                <TableCell className="font-mono text-data leading-4 text-muted-foreground">
                  {order.orderNumber}
                </TableCell>
                <TableCell>
                  <div className="space-y-0.5">
                    {order.lines.slice(0, 2).map((line) => (
                      <div key={line.id} className="text-data leading-4 text-foreground">
                        {line.quantity}x {line.itemName}
                      </div>
                    ))}
                    {order.lines.length > 2 && (
                      <div className="text-data leading-4 text-muted-foreground">
                        +{order.lines.length - 2} more items
                      </div>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge
                    variant="outline"
                    className={cn('text-data leading-4 font-medium border', status.className)}
                  >
                    {status.label}
                  </Badge>
                </TableCell>
                <TableCell>
                  <span className="text-data leading-4 text-muted-foreground">
                    {new Date(order.deliveryDate).toLocaleDateString('en-GB', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </span>
                </TableCell>
                <TableCell className="text-right">
                  <span className="text-nav font-semibold text-foreground tabular-nums">
                    ${order.total.toFixed(2)}
                  </span>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
