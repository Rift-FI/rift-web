import { cn } from "@/lib/utils";
import { cva, VariantProps } from "class-variance-authority";
import React, { ReactNode } from "react";
import RiftLoader from "@/components/ui/rift-loader";

const actionButtonVariants = cva(
  "flex flex-row items-center justify-center gap-2 h-14 px-5 rounded-full cursor-pointer font-sans font-semibold text-[15px] transition-[background-color,border-color,color,transform,box-shadow] duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-60 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid focus-visible:ring-offset-2",
  {
    variants: {
      variant: {
        // Primary CTA = lime pill, midnight text, midnight outline + hard
        // sticker shadow (brand-v2); press drops the shadow.
        default:
          "bg-accent-solid text-on-accent border-2 border-midnight shadow-hard hover:bg-accent-solid-hover active:bg-accent-solid-hover active:shadow-none",
        secondary:
          "bg-accent-secondary text-white hover:bg-accent-secondary/90",
        danger: "bg-danger text-white hover:bg-danger/90",
        // success flips with theme: green fill on light (white text), lime fill
        // on dark (midnight text).
        success: "bg-success text-white dark:text-on-accent hover:bg-success/90",
        disabled: "bg-surface !text-text-muted",
        ghost:
          "bg-card border border-border !text-text-default hover:bg-surface-subtle",
      },
      size: {
        default: "w-full",
        small: "px-3 h-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

interface Props {
  loading?: boolean;
  className?: string;
  children?: ReactNode;
}

export default function ActionButton({
  variant,
  className,
  children,
  loading,
  disabled,
  ...props
}: Props &
  React.ComponentProps<"button"> &
  VariantProps<typeof actionButtonVariants>) {
  return (
    <button
      disabled={disabled || loading}
      className={cn(
        actionButtonVariants({
          variant: disabled && variant !== "danger" ? "disabled" : variant,
          className,
        }),
        loading && "opacity-95"
      )}
      {...props}
    >
      {loading ? (
        <div className="flex items-center gap-2">
          <RiftLoader size="sm" message="" />
          <span className="opacity-70">{children}</span>
        </div>
      ) : (
        <>
          <div />
          {children}
        </>
      )}
    </button>
  );
}
