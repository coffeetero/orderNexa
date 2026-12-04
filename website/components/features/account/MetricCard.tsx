import { TrendingUp, TrendingDown } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import type { DashboardMetric } from '@/lib/types';
import { cn } from '@/lib/utils';

interface MetricCardProps {
  metric: DashboardMetric;
  icon: React.ElementType;
  accentColor?: string;
}

export function MetricCard({ metric, icon: Icon, accentColor = 'bg-primary/10 text-primary' }: MetricCardProps) {
  const isPositive = (metric.change ?? 0) >= 0;
  const displayValue =
    typeof metric.value === 'number'
      ? `${metric.prefix ?? ''}${metric.value.toLocaleString()}${metric.suffix ?? ''}`
      : metric.value;

  return (
    <Card className="border-border/60 bg-card hover:shadow-md transition-shadow duration-200">
      <CardContent className="p-5">
        <div className="flex items-start justify-between mb-3">
          <div className={cn('flex h-9 w-9 items-center justify-center rounded-lg', accentColor)}>
            <Icon className="h-4.5 w-4.5" />
          </div>
          {metric.change !== undefined && (
            <div
              className={cn(
                'flex items-center gap-1 rounded-full px-2 py-0.5 text-note leading-4 font-medium',
                isPositive
                  ? 'bg-success/10 text-success'
                  : 'bg-destructive/10 text-destructive'
              )}
            >
              {isPositive ? (
                <TrendingUp className="h-3 w-3" />
              ) : (
                <TrendingDown className="h-3 w-3" />
              )}
              {Math.abs(metric.change)}%
            </div>
          )}
        </div>
        <div
          className="text-2xl font-bold text-foreground mb-1 tabular-nums"
          style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
        >
          {displayValue}
        </div>
        <p className="text-data leading-4 font-medium text-muted-foreground">{metric.label}</p>
        {metric.changeLabel && (
          <p className="text-note text-muted-foreground/70 mt-0.5">{metric.changeLabel}</p>
        )}
      </CardContent>
    </Card>
  );
}
