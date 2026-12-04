'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { NutritionFactsLabel, type NutritionLabelData } from '@/components/features/inventory/NutritionFactsLabel';
import { cn } from '@/lib/utils';

type Status = 'NONE' | 'DRAFT' | 'APPROVED';
interface Detail { label: NutritionLabelData | null; profile: { status: Status } | null }

/**
 * Item Management › Details: the item's Nutrition Facts label, read-only, left of the Specification Sheet (owner request
 * 2026-12-01). Same label the Nutrition Labels screen builds (inv_item_nutrition_get); edited and approved there.
 */
export function ItemNutritionPanel({ tenantId, itemId }: { tenantId: number; itemId: number | null }) {
  const [state, setState] = useState<{ id: number; detail?: Detail; error?: string } | null>(null);

  useEffect(() => {
    if (itemId === null) return;
    let live = true;
    fetch(`/api/inventory/nutrition?tenant_id=${tenantId}&item_id=${itemId}`)
      .then(async (r) => {
        const json = (await r.json()) as { data?: Detail; error?: string };
        if (!live) return;
        setState(!r.ok || json.error ? { id: itemId, error: json.error ?? 'Could not load the label.' } : { id: itemId, detail: json.data });
      })
      .catch(() => live && setState({ id: itemId, error: 'Could not load the label.' }));
    return () => { live = false; };
  }, [tenantId, itemId]);

  const current = itemId !== null && state?.id === itemId ? state : null;
  const status: Status = current?.detail?.profile?.status ?? 'NONE';
  const pill = status === 'APPROVED' ? { cls: 'bg-success-soft text-success', text: 'Approved' }
    : status === 'DRAFT' ? { cls: 'bg-warning-soft text-warning', text: 'Draft' }
      : { cls: 'bg-muted text-muted-foreground', text: 'No label' };

  return (
    <fieldset className="min-w-0 rounded-lg border border-border/60 bg-muted/20 p-4">
      <legend className="m-0 px-1 text-data leading-4 font-semibold text-muted-foreground">Nutrition Label</legend>
      <div className="-mt-2 mb-3 flex items-center justify-between gap-2">
        <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-note leading-4 font-medium', pill.cls)}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" />{pill.text}
        </span>
        <Link href="/inventory/labels" className="text-data leading-4 font-medium text-primary hover:underline">Edit in Nutrition Labels</Link>
      </div>
      {itemId === null ? <p className="text-nav text-muted-foreground">Save the item first.</p>
        : !current ? <p className="text-nav text-muted-foreground">Loading…</p>
          : current.error ? <p className="text-nav text-muted-foreground">{current.error}</p>
            : current.detail?.label
              ? <div className="overflow-x-auto"><NutritionFactsLabel label={current.detail.label} /></div>
              : <p className="text-nav text-muted-foreground">This item has no nutrition label yet.</p>}
    </fieldset>
  );
}
