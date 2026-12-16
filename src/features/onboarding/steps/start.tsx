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
import { PosterTitle, Emphasis, MicroLabel, MascotSlot, Blob, Doodle } from "@/v2/ui/brand";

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
 * Full-bleed midnight color takeover (brand §0.7): violet + lime blobs bleed
 * off the edges, sticker-bomb doodles near the header. Always midnight so the
 * poster reads the same in light and dark — raw palette, never theme-flip ink.
 */
function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden bg-midnight">
      <Blob color="violet" variant={1} size={520} opacity={0.5} className="absolute -right-32 -top-40" />
      <Blob color="lime" variant={2} size={460} opacity={0.14} className="absolute -left-40 bottom-[-10rem]" />
      <Blob color="violet" variant={3} size={300} opacity={0.22} className="absolute -left-24 top-24" />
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
            <DrawerTitle className="font-display text-[26px] font-extrabold tracking-[-0.02em] text-ink">
              {mode === "signup" ? "Create your account" : "Welcome back"}
            </DrawerTitle>
            <DrawerDescription className="text-[14px] mt-1 text-ink-3">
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
                <span className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 bg-violet-soft">
                  <m.icon className={`w-[18px] h-[18px] ${m.enabled ? "text-accent-primary" : "text-ink-3"}`} />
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
    <div className={`w-full ${isDesktop ? "max-w-[420px]" : ""} flex flex-col gap-2`}>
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
    <span className="flex items-center gap-2.5" aria-label="Rift">
      <img src="/rift-mark.png" alt="" className="w-[38px] h-[38px]" />
      <span className="font-display text-[34px] font-extrabold tracking-[-0.03em] leading-none text-cream">rift</span>
    </span>
  );

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
      className="relative w-full h-full overflow-hidden text-cream"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <Backdrop />

      {isDesktop ? (
        <div className="relative z-10 h-full max-w-6xl mx-auto px-12 grid grid-cols-[1fr_1fr] items-center gap-10">
          <div className="flex flex-col gap-10">
            {brandMark}
            <div>
              <MicroLabel className="text-cream/60">Money across Africa</MicroLabel>
              <PosterTitle size="poster" as="h1" className="mt-5 text-cream">
                Move money across{" "}
                <Emphasis mark="ellipse" color="lime">
                  borders.
                </Emphasis>
              </PosterTitle>
              <p className="mt-6 text-[19px] leading-[1.45] text-cream/70">
                Send, receive and manage
                <br />
                money across Africa.
              </p>
            </div>
            {ctas}
          </div>
          <div className="relative h-full flex items-center justify-center">
            <Blob color="lime" variant={2} size={420} opacity={0.14} className="absolute" />
            <Doodle kind="star" color="lime" size={34} className="absolute left-6 top-16" />
            <Doodle kind="sparkle" color="cream" size={26} className="absolute right-10 bottom-24" />
            <MascotSlot pose="home" size={300} className="relative z-10" />
          </div>
        </div>
      ) : (
        <div className="relative z-10 h-full flex flex-col">
          <div className="px-7 pt-8 flex flex-col gap-7">
            {brandMark}
            <div>
              <MicroLabel className="text-cream/60">Money across Africa</MicroLabel>
              <PosterTitle size="display-l" as="h1" className="mt-3 text-cream">
                Move money across{" "}
                <Emphasis mark="ellipse" color="lime">
                  borders.
                </Emphasis>
              </PosterTitle>
              <p className="mt-4 text-[17px] leading-[1.4] text-cream/70">
                Send, receive and manage money across Africa.
              </p>
            </div>
          </div>
          <div className="relative flex-1 min-h-0 flex items-center justify-center">
            <Doodle kind="sparkle" color="lime" size={24} className="absolute left-8 top-6" />
            <Doodle kind="star" color="cream" size={22} className="absolute right-9 top-12" />
            <MascotSlot pose="home" size={200} className="relative z-10" />
          </div>
          <div className="relative px-7 pb-4">{ctas}</div>
        </div>
      )}

      {sheet("signup")}
      {sheet("login")}
    </motion.div>
  );
}
