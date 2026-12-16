import React from 'react';


// Temporary outage screen: while true, this replaces the entire app.
const MAINTENANCE_MODE = false; // Set to true to show the outage screen

const SUPPORT_EMAIL = 'amschel@riftfi.com';

const MaintenanceMode: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  if (!MAINTENANCE_MODE) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-5 text-ink">
      <div className="w-full max-w-md text-center">
        {/* mono micro-label */}
        <p className="mb-5 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-ink-3">
          [ Rift &middot; Status ]
        </p>

        {/* Poster headline — one emphasized word (violet, never lime text) */}
        <h1 className="font-display text-[44px] font-extrabold leading-[0.95] tracking-[-0.03em] text-ink">
          Down for a
          <br />
          <span className="text-accent-primary">tune-up.</span>
        </h1>

        <p className="mx-auto mt-5 max-w-sm text-[16px] leading-relaxed text-ink-2">
          Rift is temporarily down. We{'’'}re working to restore service as quickly as
          possible.
        </p>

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
