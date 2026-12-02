'use client';

import { useSyncExternalStore } from 'react';

const noop = () => () => {};

/** Which copy of the app this is, from the web address: LOCAL on this machine, UAT on the test site, nothing in production. */
function envOf(host: string): 'LOCAL' | 'UAT' | null {
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost')) return 'LOCAL';
  if (/(^|[.-])uat([.-]|$)/i.test(host)) return 'UAT';
  return null;
}

/** Top bar badge so nobody mistakes local or UAT for the real system (owner 2026-12-01). */
export function EnvBadge() {
  const host = useSyncExternalStore(noop, () => window.location.hostname, () => '');
  const env = envOf(host);
  if (!env) return null;
  return (
    <span
      className={
        env === 'LOCAL'
          ? 'rounded-full border border-info/40 bg-info-soft px-2 text-[11px] font-bold leading-5 tracking-wide text-info'
          : 'rounded-full border border-warning/40 bg-warning-soft px-2 text-[11px] font-bold leading-5 tracking-wide text-warning'
      }
      title={env === 'LOCAL' ? 'Local copy on this computer: changes stay here' : 'UAT test site: not the real system'}
    >
      {env}
    </span>
  );
}
