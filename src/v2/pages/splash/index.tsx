import { useCallback, useEffect } from "react";
import { useNavigate } from "react-router";
import {
  miniApp,
  mountClosingBehavior,
  enableClosingConfirmation,
  unmountClosingBehavior,
  isSwipeBehaviorSupported,
  mountSwipeBehavior,
  disableVerticalSwipes,
  unmountSwipeBehavior,
  useLaunchParams,
} from "@telegram-apps/sdk-react";
import { usePlatformDetection, useSafeLaunchParams } from "@/utils/platform";
import { colors } from "@/constants";

import { landingPath } from "@/lib/afterAuth";
export default function Splash() {
  const navigate = useNavigate();
  const { isTelegram } = usePlatformDetection();
  const safeLaunchParams = useSafeLaunchParams(); // tg-start params
  const searchParams = new URLSearchParams(window.location.search); // browser-start params

  const address = localStorage.getItem("address");
  const token = localStorage.getItem("token");

  const startparam = safeLaunchParams?.startParam;
  const searchParamsData = searchParams.get("data");

  const isAuthenticated = () => {
    if (address == null || token == null) {
      navigate("/auth");
    } else {
      navigate(landingPath());
    }
  };

  const handleStartParams = useCallback(() => {
    if (startparam || searchParamsData) {
      if (
        startparam?.includes("send_link") ||
        searchParamsData?.includes("send_link")
      ) {
        // handle collect >> send_link-base64 encoded collect object
        const collectobjectb64 = isTelegram
          ? startparam?.split("-")[1]
          : searchParamsData?.split("-")[1];
        localStorage.setItem("collectobject", collectobjectb64!);

        isAuthenticated();
      }

      if (
        startparam?.includes("request_link") ||
        searchParamsData?.includes("request_link")
      ) {
        // handle payment request >> request_link-base64 encoded payment request object
        const requestobjectb64 = isTelegram
          ? startparam?.split("-")[1]
          : searchParamsData?.split("-")[1];
        localStorage.setItem("requestobject", requestobjectb64!);

        isAuthenticated();
      }
    } else {
      isAuthenticated();
    }
  }, []);

  useEffect(() => {
    handleStartParams();
  }, []);

  useEffect(() => {
    if (isTelegram) {
      try {
        if (miniApp.mount.isAvailable()) {
          miniApp.mount();
          miniApp.setHeaderColor(colors.surface);
          miniApp.setBottomBarColor(colors.surface);
          miniApp.setBackgroundColor(colors.surface);

          mountClosingBehavior();
        }

        if (isSwipeBehaviorSupported()) {
          mountSwipeBehavior();
        }

        // Wrap these in try-catch as they fail outside Telegram context
        try {
          enableClosingConfirmation();
        } catch (error) {
          
        }

        try {
          disableVerticalSwipes();
        } catch (error) {
          
        }

        return () => {
          try {
            unmountClosingBehavior();
          } catch (error) {
            
          }
          try {
            unmountSwipeBehavior();
          } catch (error) {
            
          }
        };
      } catch (error) {
        
      }
    }
  }, [isTelegram]);

  // Redirect-only shim: no interactive UI. Render a full-bleed brand surface
  // (not a bare white div) so there is no unstyled flash before navigate().
  return <div className="h-[100dvh] w-full bg-canvas" aria-hidden="true" />;
}
