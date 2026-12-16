import { motion } from "motion/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { toast } from "sonner";
import { useNavigate } from "react-router";
import { useFlow } from "../context";
import useWalletAuth from "@/hooks/wallet/use-wallet-auth";
import ActionButton from "@/components/ui/action-button";
import { Field, INPUT_CLASS } from "@/v2/ui";
import { PosterTitle, MicroLabel, Emphasis } from "@/v2/ui/brand";
import RenderErrorToast from "@/components/ui/helpers/render-error-toast";
import { usePlatformDetection } from "@/utils/platform";
import { shortenString } from "@/lib/utils";
import useDesktopDetection from "@/hooks/use-desktop-detection";
import DesktopPageLayout from "@/components/layouts/desktop-page-layout";
import rift from "@/lib/rift";

import { landingPath } from "@/lib/afterAuth";
const usernamePasswordSchema = z.object({
  externalId: z.string().min(3, "Username must be at least 3 characters"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

type USERNAME_PASSWORD_SCHEMA = z.infer<typeof usernamePasswordSchema>;

interface Props {
  flow?: "onboarding" | "login";
}

export default function UsernamePassword(props: Props) {
  const { flow: flowType } = props;
  const navigate = useNavigate();
  const flow = useFlow();
  const { isTelegram, telegramUser } = usePlatformDetection();
  const stored = flow.stateControl.getValues();
  const { signUpMutation, signInMutation } = useWalletAuth();
  const isDesktop = useDesktopDetection();

  const form = useForm<USERNAME_PASSWORD_SCHEMA>({
    resolver: zodResolver(usernamePasswordSchema),
    mode: "onChange",
    defaultValues: {
      externalId: stored?.externalId ?? "",
      password: stored?.password ?? "",
    },
  });

  const EXTERNAL_ID = form.watch("externalId");
  const PASSWORD = form.watch("password");
  const ENABLE_CONTINUE =
    EXTERNAL_ID?.trim().length > 0 &&
    PASSWORD?.trim().length > 0 &&
    form.formState.isValid;

  const handleSubmit = async (values: USERNAME_PASSWORD_SCHEMA) => {
    

    flow.stateControl.setValue("externalId", values.externalId);
    flow.stateControl.setValue("password", values.password);

    if (flowType === "login") {
      try {
        await signInMutation.mutateAsync({
          externalId: values.externalId,
          password: values.password,
        });

        navigate(landingPath());
      } catch (e) {
        
        toast.custom(
          () => <RenderErrorToast message="Invalid username or password" />,
          {
            duration: 2000,
            position: "top-center",
          }
        );
      }
      return;
    }

    try {
      let isNewUser = false;
      try {
        await signUpMutation.mutateAsync({
          externalId: values.externalId,
          password: values.password,
        });
        isNewUser = true;
      } catch (signupError: any) {
        const is409Error =
          signupError?.status === 409 ||
          signupError?.response?.status === 409 ||
          signupError?.message?.includes("409") ||
          signupError?.message?.toLowerCase()?.includes("already exists");

        if (is409Error) {
          
          signUpMutation.reset();
        } else {
          throw signupError;
        }
      }

      await signInMutation.mutateAsync({
        externalId: values.externalId,
        password: values.password,
      });

      // Save referrer immediately after signup+login for new users only
      if (isNewUser) {
        const pendingReferrer = localStorage.getItem("pending_referrer");
        if (pendingReferrer) {
          const token = localStorage.getItem("token");
          if (token) {
            try {
              rift.setBearerToken(token);
              await rift.auth.updateUser({ referrer: pendingReferrer });
              localStorage.removeItem("pending_referrer");
            } catch {}
          }
        }
      }

      flow.goToNext();
    } catch (e) {
      
      toast.custom(() => <RenderErrorToast />, {
        duration: 2000,
        position: "top-center",
      });
    }
  };

  const handleError = (error: any) => {
    
    toast.custom(
      () => <RenderErrorToast message="Please fill all fields correctly" />,
      {
        duration: 2000,
        position: "top-center",
      }
    );
  };

  const isLoading = signUpMutation.isPending || signInMutation.isPending;

  const content = (
    <motion.div
      initial={{ x: 4, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      transition={{ duration: 0.2, ease: "easeInOut" }}
      className={`w-full h-full ${isDesktop ? "p-8" : "p-4 pb-0 flex flex-col"}`}
    >
      <div className={isDesktop ? "max-w-lg mx-auto w-full" : "flex-1 flex flex-col min-h-0 overflow-y-auto"}>
        <MicroLabel>{flowType === "login" ? "Sign in" : "Create account"}</MicroLabel>
        <PosterTitle size={isDesktop ? "display-l" : "display-m"} as="h1" className="mt-3 text-ink">
          {flowType === "login" ? (
            <>
              Welcome <Emphasis mark="squiggle" color="lime">back.</Emphasis>
            </>
          ) : (
            <>
              Pick a <Emphasis mark="squiggle" color="lime">username.</Emphasis>
            </>
          )}
        </PosterTitle>
        <p className={`mt-3 text-ink-3 ${isDesktop ? "text-base mb-6" : "text-sm mb-4"}`}>
          {flowType === "login"
            ? "Enter your username and password to sign in."
            : "Choose a username and password for your account."}
        </p>

        <div className={`flex flex-col w-full gap-4 ${isDesktop ? "mt-6" : "mt-4"}`}>
          <Field label="Username">
            <Controller
              control={form.control}
              name="externalId"
              render={({ field }) => {
                return (
                  <input
                    {...field}
                    type="text"
                    inputMode="text"
                    placeholder="Username"
                    className={INPUT_CLASS}
                  />
                );
              }}
            />
          </Field>

          {isTelegram && (
            <div className="-mt-1">
              <p
                className="w-full text-sm text-accent-primary cursor-pointer active:scale-95"
                onClick={() =>
                  form.setValue("externalId", telegramUser?.username ?? "")
                }
              >
                Use my telegram username @
                {shortenString(telegramUser?.username ?? "")}
              </p>

              <p
                className="w-full text-sm text-accent-primary cursor-pointer active:scale-95 mt-2"
                onClick={() =>
                  form.setValue("externalId", telegramUser?.id.toString() ?? "")
                }
              >
                Use my telegram id&nbsp;
                {shortenString(telegramUser?.id.toString() ?? "")}
              </p>
            </div>
          )}

          <Field label="Password">
            <Controller
              control={form.control}
              name="password"
              render={({ field }) => {
                return (
                  <input
                    {...field}
                    type="password"
                    inputMode="text"
                    placeholder="Password"
                    className={INPUT_CLASS}
                  />
                );
              }}
            />
          </Field>
        </div>

        {flowType == "login" && (
          <p
            className={`w-full ${isDesktop ? "mt-6" : "mt-4"} text-right ${isDesktop ? "text-sm" : "text-xs"} font-medium text-accent-primary cursor-pointer active:scale-95`}
            onClick={() => flow.goToNext("forgot-password")}
          >
            Forgot Password ?
          </p>
        )}

        <div className={`flex flex-row flex-nowrap gap-3 ${isDesktop ? "mt-8 p-4 py-2" : "sticky bottom-0 -mx-4 px-4 py-3 border-t border-hairline bg-canvas pb-[max(0.75rem,env(safe-area-inset-bottom))]"}`}>
          <ActionButton
            onClick={() => flow.gotBack()}
            variant="ghost"
            className={isDesktop ? "flex-1" : "w-[48%]"}
          >
            Go Back
          </ActionButton>

          <ActionButton
            disabled={!ENABLE_CONTINUE}
            loading={isLoading}
            onClick={form.handleSubmit(handleSubmit, handleError)}
            className={isDesktop ? "flex-1" : ""}
          >
            {flowType === "login" ? "Login" : "Continue"}
          </ActionButton>
        </div>
      </div>
    </motion.div>
  );

  return (
    <div className="h-full flex flex-col">
      {isDesktop ? (
        <DesktopPageLayout maxWidth="lg" className="h-full flex items-center justify-center">
          {content}
        </DesktopPageLayout>
      ) : (
        content
      )}
    </div>
  );
}
