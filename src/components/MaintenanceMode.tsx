import React from 'react';


// Temporary outage screen: while true, this replaces the entire app.
const MAINTENANCE_MODE = false; // Set to true to show the outage screen

const SUPPORT_EMAIL = 'amschel@riftfi.com';
const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=xyz.riftfi.wallet';

const MaintenanceMode: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  if (!MAINTENANCE_MODE) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-5 text-ink">
      <div className="w-full max-w-md text-center">
        {/* mono micro-label */}
        <p className="mb-5 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-ink-3">
          Rift &middot; Status
        </p>

        {/* Poster headline — one emphasized word (violet, never lime text) */}
        <h1 className="font-display text-[44px] font-extrabold leading-[0.95] tracking-[-0.03em] text-ink">
          Down for a
          <br />
          <span className="text-accent-primary">tune-up.</span>
        </h1>

        <p className="mx-auto mt-5 max-w-sm text-[16px] leading-relaxed text-ink-2">
          The Rift web app is down for a bit. In the meantime you can keep using Rift
          on the mobile app. We{'’'}ll be back soon.
        </p>

        {/* Primary CTA — get the Android app (lime pill, midnight text, hard shadow) */}
        <a
          href={PLAY_STORE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-7 inline-flex h-[56px] items-center justify-center gap-2 rounded-full border-2 border-midnight bg-accent-solid px-7 text-[16px] font-bold text-on-accent shadow-hard transition-[background-color,box-shadow] hover:bg-accent-solid-hover active:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
        >
          Get the Android app
          <span aria-hidden="true">&rarr;</span>
        </a>

        <p className="mt-4 text-[14px] text-ink-3">
          For any queries, email{' '}
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="font-medium text-accent-primary underline underline-offset-2"
          >
            {SUPPORT_EMAIL}
          </a>
        </p>

        {/* Warning status pill (brand §6) */}
        <div className="mt-8 inline-flex items-center gap-2 rounded-full bg-tint-warning px-4 py-2 text-[13px] font-semibold text-warning">
          <span className="h-2 w-2 rounded-full bg-warning animate-pulse" aria-hidden="true" />
          Temporarily unavailable
        </div>
      </div>
    </div>
  );
};

export default MaintenanceMode;
