import { useEffect, type ComponentType } from "react";
import { useSearchParams } from "react-router";
import { motion } from "motion/react";
import { ArrowRight, ChevronRight, Mail, Phone, User } from "lucide-react";
import { FiX } from "react-icons/fi";
import { useFlow } from "../context";
import { useDisclosure } from "@/hooks/use-disclosure";
import GoogleSignInButton from "@/components/auth/google-sign-in-button";
import AppleSignInButton from "@/components/auth/apple-sign-in-button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { AUTH_METHODS } from "@/constants";
import useDesktopDetection from "@/hooks/use-desktop-detection";
import { PosterTitle, Emphasis, Blob, MicroLabel } from "@/v2/ui/brand";

type MethodKey = "phone" | "email" | "username-password";
const METHODS: {
  key: MethodKey;
  enabled: boolean;
  /**
   * Whether this method may CREATE an account. Separate from `enabled`
   * because username+password can still sign in but can no longer sign up —
   * the backend answers 403 PASSWORD_SIGNUP_DISABLED — so showing it on the
   * sign-up sheet would be a button that cannot work.
   */
  signupEnabled: boolean;
  icon: ComponentType<{ className?: string }>;
  title: string;
  signup: string;
  login: string;
}[] = [
  { key: "phone", enabled: AUTH_METHODS.phone, signupEnabled: AUTH_METHODS.phone, icon: Phone, title: "Phone number", signup: "Quick verification with SMS", login: "Sign in with an SMS code" },
  { key: "email", enabled: AUTH_METHODS.email, signupEnabled: AUTH_METHODS.email, icon: Mail, title: "Email address", signup: "Verification via email", login: "Sign in with an email code" },
  {
    key: "username-password",
    enabled: AUTH_METHODS.usernamePassword,
    signupEnabled: AUTH_METHODS.usernamePasswordSignup,
    icon: User,
    title: "Username & password",
    signup: "Classic login",
    login: "Sign in with your credentials",
  },
];

/**
 * Full-bleed midnight color takeover (brand §0.7): two soft violet blobs bleed
 * off the edges — a large one off the top-right, a smaller one off the
 * bottom-left. Always midnight so the poster reads the same in light and dark
 * — raw palette, never theme-flip ink.
 */
function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden bg-midnight">
      {/* large violet blob off the top-right */}
      <Blob color="violet" variant={1} size={560} opacity={0.5} className="absolute -right-40 -top-48" />
      {/* smaller violet blob off the bottom-left */}
      <Blob color="violet" variant={2} size={360} opacity={0.3} className="absolute -left-32 bottom-[-9rem]" />
    </div>
  );
}

export default function Start() {
  const flow = useFlow();
  const [searchParams] = useSearchParams();
  const isDesktop = useDesktopDetection();
  const signup = useDisclosure();
  const login = useDisclosure();

  // Keep a referrer from the link for sign-up.
  useEffect(() => {
    const referrer = searchParams.get("referrer");
    if (referrer) localStorage.setItem("pending_referrer", referrer);
  }, [searchParams]);

  const choose = (mode: "signup" | "login", method: MethodKey) => {
    flow.stateControl.setValue("authMethod", method);
    if (mode === "signup") {
      signup.onClose();
      flow.goToNext();
      return;
    }
    login.onClose();
    flow.goToNext(method === "phone" ? "login-phone" : method === "email" ? "login-email" : "login-username-password");
  };

  const sheet = (mode: "signup" | "login") => {
    const d = mode === "signup" ? signup : login;
    const social = AUTH_METHODS.google || AUTH_METHODS.apple;
    return (
      <Drawer open={d.isOpen} onClose={d.onClose} onOpenChange={(open) => (open ? d.onOpen() : d.onClose())}>
        <DrawerContent className={isDesktop ? "max-w-md bg-card overflow-hidden" : "bg-card"}>
          <DrawerHeader className={`${isDesktop ? "p-6 pb-4" : "p-5 pb-3"} relative text-left`}>
            {isDesktop && (
              <button
                onClick={d.onClose}
                aria-label="Close"
                className="absolute top-5 right-5 p-2 hover:bg-surface-subtle rounded-full transition-colors"
              >
                <FiX className="w-5 h-5 text-ink-3" aria-hidden="true" />
              </button>
            )}
            <MicroLabel className="mb-2 block text-accent-primary">
              {mode === "signup" ? "GET STARTED" : "SIGN IN"}
            </MicroLabel>
            <DrawerTitle className="font-display text-[28px] font-extrabold leading-[1.05] tracking-[-0.02em] text-ink">
              {mode === "signup" ? "Create your account" : "Welcome back"}
            </DrawerTitle>
            <DrawerDescription className="text-[14px] mt-1.5 text-ink-3">
              {mode === "signup" ? "Choose how you'd like to sign up" : "Sign in to your Rift account"}
            </DrawerDescription>
          </DrawerHeader>

          <div className={`w-full flex flex-col ${isDesktop ? "pb-6 px-6" : "pb-6 px-5"} gap-2.5`}>
            {social && (
              <>
                {AUTH_METHODS.google && (
                  <div className="w-full flex justify-center">
                    <GoogleSignInButton text="continue_with" />
                  </div>
                )}
                {AUTH_METHODS.apple && (
                  <div className="w-full flex justify-center">
                    <AppleSignInButton />
                  </div>
                )}
                <div className="flex items-center gap-3 text-ink-3 text-xs my-1">
                  <div className="flex-1 h-px bg-hairline" />
                  <span className="font-mono uppercase tracking-[0.08em]">or</span>
                  <div className="flex-1 h-px bg-hairline" />
                </div>
              </>
            )}

            {METHODS.filter((m) =>
              // A method hidden for sign-up is not shown greyed out — it is
              // not shown at all. A disabled row invites a tap and explains
              // nothing; the remaining options are the answer.
              mode === "signup" ? m.signupEnabled : m.enabled
            ).map((m) => (
              <motion.button
                key={m.key}
                type="button"
                whileTap={m.enabled ? { scale: 0.99 } : undefined}
                disabled={!m.enabled}
                onClick={() => m.enabled && choose(mode, m.key)}
                className={`w-full flex items-center gap-3.5 p-3.5 rounded-3xl text-left transition-colors ${
                  m.enabled ? "bg-surface-subtle hover:bg-surface cursor-pointer" : "bg-surface-subtle opacity-60 cursor-not-allowed"
                }`}
              >
                <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-violet-soft">
                  <m.icon className={`h-[18px] w-[18px] ${m.enabled ? "text-accent-primary" : "text-ink-3"}`} />
                </span>
                <span className="flex flex-col flex-1 min-w-0">
                  <span className={`text-[15px] font-semibold ${m.enabled ? "text-ink" : "text-ink-3"}`}>{m.title}</span>
                  <span className="text-[13px] text-ink-3">
                    {m.enabled ? (mode === "signup" ? m.signup : m.login) : "Under maintenance"}
                  </span>
                </span>
                {m.enabled ? (
                  <ChevronRight className="w-[18px] h-[18px] text-ink-3" aria-hidden="true" />
                ) : (
                  <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] border border-warning/35 bg-tint-pending text-pending rounded-sm">
                    Maintenance
                  </span>
                )}
              </motion.button>
            ))}

            {mode === "login" && (
              <button
                onClick={() => {
                  login.onClose();
                  flow.goToNext("account-recovery-start");
                }}
                className="w-full text-center pt-2 text-[13px] text-ink-3 hover:text-accent-primary transition-colors"
              >
                Lost access to your phone or email? <span className="text-accent-primary font-medium">Recover account</span>
              </button>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    );
  };

  const ctas = (
    <div className="w-full flex flex-col gap-2">
      <motion.button
        type="button"
        whileTap={{ scale: 0.97 }}
        onClick={signup.onOpen}
        className="relative w-full h-[60px] rounded-full bg-accent-solid text-on-accent border-2 border-midnight shadow-hard font-bold text-[18px] transition-[background-color,box-shadow] hover:bg-accent-solid-hover active:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid focus-visible:ring-offset-2 focus-visible:ring-offset-midnight"
      >
        Get started
        <ArrowRight className="absolute right-6 top-1/2 -translate-y-1/2 w-[22px] h-[22px]" aria-hidden="true" />
      </motion.button>
      <button
        type="button"
        onClick={login.onOpen}
        className="w-full h-[52px] text-[17px] font-semibold text-cream/90 hover:text-cream transition-colors"
      >
        Sign in
      </button>
    </div>
  );

  const brandMark = (
    <span className="flex items-center gap-2" aria-label="Rift">
      <img src="/rift-mark.png" alt="" className="h-8 w-8" />
      <span className="font-display text-[26px] font-extrabold tracking-[-0.03em] leading-none text-cream">rift</span>
    </span>
  );

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
      className="relative h-full w-full overflow-hidden text-cream"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <Backdrop />

      {/* Mobile: one centered column. Desktop (lg+): two columns — text on the
          left, a huge hero character filling the right side. */}
      <div className="relative z-10 mx-auto flex h-full w-full max-w-[480px] flex-col px-7 pb-5 pt-8 lg:max-w-[1240px] lg:flex-row lg:items-stretch lg:gap-12 lg:px-14 lg:pb-10 lg:pt-10">
        {/* Text column */}
        <div className="flex flex-1 flex-col lg:max-w-[46%] lg:justify-between lg:py-4">
          {brandMark}

          <div className="mt-10 lg:mt-0">
            <PosterTitle
              as="h1"
              size="display-xl"
              className="text-cream"
              style={{ fontSize: "clamp(40px, 12vw, 66px)", lineHeight: 1.02, letterSpacing: "-0.03em" }}
            >
              Money moves
              <br />
              better with
              <br />
              your{" "}
              <Emphasis mark="squiggle" color="lime">
                people
              </Emphasis>
              .
            </PosterTitle>
          </div>

          {/* Hero character on mobile only — between the headline and CTAs,
              sitting on the bottom of the gap (half-body, legs below the fold). */}
          <div className="relative flex min-h-0 flex-1 items-end justify-center overflow-hidden pt-2 lg:hidden">
            <img
              src="/mascot-light.png"
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none max-h-full w-auto max-w-full translate-y-[2%] select-none object-contain drop-shadow-[0_0_60px_rgba(183,255,50,0.12)]"
            />
          </div>

          <div className="relative z-10 mt-6 lg:mt-0 lg:max-w-[440px]">{ctas}</div>
        </div>

        {/* Huge hero character on desktop — anchored to the bottom-right so the
            half-body cutout emerges from the floor (legs tucked below the fold). */}
        <div className="hidden overflow-hidden lg:flex lg:flex-1 lg:items-end lg:justify-center">
          <img
            src="/mascot-light.png"
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none w-full max-w-none translate-y-[6%] select-none object-contain drop-shadow-[0_0_80px_rgba(183,255,50,0.14)]"
          />
        </div>
      </div>

      {sheet("signup")}
      {sheet("login")}
    </motion.div>
  );
}
