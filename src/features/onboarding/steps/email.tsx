import { motion } from "motion/react";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { useFlow } from "../context";
import useWalletAuth from "@/hooks/wallet/use-wallet-auth";
import ActionButton from "@/components/ui/action-button";
import { INPUT_CLASS } from "@/v2/ui";
import { PosterTitle, MicroLabel, Emphasis } from "@/v2/ui/brand";
import RenderErrorToast from "@/components/ui/helpers/render-error-toast";
import { friendlyApiErrorMessage } from "@/lib/apiError";
import useDesktopDetection from "@/hooks/use-desktop-detection";
import DesktopPageLayout from "@/components/layouts/desktop-page-layout";

const emailSchema = z.object({
  email: z.string().email("Please enter a valid email address"),
});

type EMAIL_SCHEMA = z.infer<typeof emailSchema>;

interface Props {
  flow?: "onboarding" | "login";
}

export default function Email(props: Props) {
  const { flow: flowType } = props;
  const flow = useFlow();
  const stored = flow.stateControl.getValues();
  const isDesktop = useDesktopDetection();

  const form = useForm<EMAIL_SCHEMA>({
    resolver: zodResolver(emailSchema),
    mode: "onChange",
    defaultValues: {
      email: stored?.email ?? "",
    },
  });

  const { sendOTPMutation } = useWalletAuth();

  const EMAIL_VALUE = form.watch("email");
  const ENABLE_CONTINUE =
    EMAIL_VALUE?.trim().length > 0 && form.formState.isValid;

  const handleSubmit = async (values: EMAIL_SCHEMA) => {
    

    flow.stateControl.setValue("email", values.email);
    localStorage.setItem("email", values.email);

    try {
      await sendOTPMutation.mutateAsync({
        email: values.email,
      });

      if (flowType == "login") {
        return flow.goToNext("login-email-code");
      }
      flow.goToNext(); // Goes to email-otp step
    } catch (e) {
      
      const message = friendlyApiErrorMessage(e);
      toast.custom(() => <RenderErrorToast message={message} />, {
        duration: 2000,
        position: "top-center",
      });
    }
  };

  const handleError = (error: any) => {
    
    toast.error("Please enter a valid email address");
  };

  const content = (
    <motion.div
      initial={{ x: 4, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      transition={{ duration: 0.2, ease: "easeInOut" }}
      className={`w-full h-full ${isDesktop ? "p-8" : "p-4 pb-0 flex flex-col"}`}
    >
      <div className={isDesktop ? "max-w-md mx-auto" : "flex-1 flex flex-col min-h-0 overflow-y-auto"}>
        <MicroLabel>Your email</MicroLabel>
        <PosterTitle size={isDesktop ? "display-l" : "display-m"} as="h1" className="mt-3 text-ink">
          What&apos;s your <Emphasis mark="squiggle" color="lime">email?</Emphasis>
        </PosterTitle>
        <p className={`mt-3 text-ink-3 ${isDesktop ? "text-base mb-6" : "text-sm mb-4"}`}>
          {flowType === "login"
            ? "Enter your email address to sign in."
            : "We'll send you a code to verify it."}
        </p>

        <div className={`flex flex-row w-full ${isDesktop ? "mt-6" : "mt-4"}`}>
          <Controller
            control={form.control}
            name="email"
            render={({ field }) => {
              return (
                <input
                  {...field}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="your-email@example.com"
                  className={INPUT_CLASS}
                />
              );
            }}
          />
        </div>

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
            loading={sendOTPMutation.isPending}
            onClick={form.handleSubmit(handleSubmit, handleError)}
            className={isDesktop ? "flex-1" : ""}
          >
            Continue
          </ActionButton>
        </div>
      </div>
    </motion.div>
  );

  return (
    <div className="h-full flex flex-col">
      {isDesktop ? (
        <DesktopPageLayout maxWidth="md" className="h-full flex items-center justify-center">
          {content}
        </DesktopPageLayout>
      ) : (
        content
      )}
    </div>
  );
}
