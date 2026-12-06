import { useCallback, useEffect } from "react";
import { useLocation } from "react-router";
import { rememberNext } from "@/lib/afterAuth";
import OnboardingContextProvider, { useFlow } from "./context";
import Start from "./steps/start";
import Identifier from "./steps/identifier";
import Email from "./steps/email";
import EmailCode from "./steps/email-code";
import UsernamePassword from "./steps/username-password";
import Code from "./steps/code";
import Created from "./steps/created";
import AuthCheck from "./steps/auth-check";
import ForgotPassword from "./steps/forgot-password";
import AccountRecoveryStart from "./steps/account-recovery-start";

export default function Onboarding() {
  return (
    <OnboardingContextProvider>
      <_Onboarding />
    </OnboardingContextProvider>
  );
}

export function _Onboarding() {
  const flow = useFlow();
  /*
    Where to go when this flow finishes. The public pay page sends a payer
    here as "/auth?next=/app/send?...", and every landing site below used to
    call navigate("/app") and throw that away - the payer arrived at an empty
    dashboard with no idea what they had come for. Read once on mount, not per
    step, so a step that rewrites the query string cannot lose it.
  */
  const { search } = useLocation();
  useEffect(() => {
    rememberNext(search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const CURRENT_STEP = flow.currentStep;

  const RenderOnboardingStep = useCallback(() => {
    switch (CURRENT_STEP) {
      case "start": {
        return <Start />;
      }
      case "phone": {
        return <Identifier />;
      }
      case "email": {
        return <Email />;
      }
      case "username-password": {
        return <UsernamePassword />;
      }
      case "otp": {
        return <Code />;
      }
      case "email-otp": {
        return <EmailCode />;
      }
      case "created": {
        return <Created />;
        break;
      }
      case "login-phone": {
        return <Identifier flow="login" />;
      }
      case "login-email": {
        return <Email flow="login" />;
      }
      case "login-username-password": {
        return <UsernamePassword flow="login" />;
      }
      case "login-code": {
        return <Code flow="login" />;
      }
      case "login-email-code": {
        return <EmailCode flow="login" />;
      }
      case "auth-check": {
        return <AuthCheck />;
      }
      case "forgot-password": {
        return <ForgotPassword />;
      }
      case "account-recovery-start": {
        return <AccountRecoveryStart />;
      }
    }
  }, [CURRENT_STEP]);

  return (
    <div className="flex flex-col w-full h-[100dvh] bg-app-background">
      <RenderOnboardingStep />
    </div>
  );
}
