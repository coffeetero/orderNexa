'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setError('');
    const res = await fetch('/api/auth/forgot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
    setBusy(false);
    if (res.ok) setDone(true); else setError('Something went wrong. Please try again.');
  }

  return (
    <div className="relative flex min-h-[calc(100vh-4rem)] items-center justify-center overflow-hidden px-4 py-12 text-foreground">
      {/* the landing page's hero photo behind the form, like the login page (owner 2026-12-02) */}
      <div className="absolute inset-0 z-0" style={{ backgroundImage: `url('/images/alpineHero.webp')`, backgroundSize: 'cover', backgroundPosition: 'center 40%' }} aria-hidden>
        <div className="absolute inset-0 bg-[#1a0f08]/70 dark:bg-[#0d0806]/80" />
      </div>
      <div className="relative z-10 w-full max-w-md">
        <div className="mb-8 text-center">
          <Link href="/login" className="mb-6 inline-flex items-center gap-1.5 text-nav text-white/80 transition-colors hover:text-white">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
          </Link>
          <div className="mb-4 flex justify-center text-amber-300">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-white/10 backdrop-blur-sm"><Mail className="h-6 w-6" /></div>
          </div>
          <h1 className="text-3xl font-bold text-white" style={{ fontFamily: "'Playfair Display', Georgia, serif" }}>Forgot password</h1>
        </div>
        <Card className="border-border/60 bg-card shadow-lg">
          <CardContent className="pt-6">
            {done ? (
              <p className="text-nav">If <strong>{email}</strong> has an account, we sent it a link to choose a new password. Check your inbox (and spam folder).</p>
            ) : (
              <form onSubmit={submit} className="space-y-4">
                <div className="space-y-1.5 text-left">
                  <Label htmlFor="email">Email address</Label>
                  <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                </div>
                {error && <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-data leading-4 text-destructive">{error}</div>}
                <Button type="submit" className="h-10 w-full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
