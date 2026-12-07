/** Types for csp.mjs — plain JS so vite.config.ts and tests share one source. */
export declare function csp(opts?: { dev?: boolean }): {
  enforced: string;
  reportOnly: string;
};
export declare function securityHeaders(): { key: string; value: string }[];
