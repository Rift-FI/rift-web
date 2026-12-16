import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer rounded-full text-sm font-semibold transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-accent-solid aria-invalid:ring-destructive/20 aria-invalid:border-destructive active:scale-[0.97]",
  {
    variants: {
      variant: {
        // Primary action = lime pill, midnight text, midnight outline + hard
        // sticker shadow (brand-v2); press drops the shadow.
        default:
          "bg-accent-solid text-on-accent border-2 border-midnight shadow-hard hover:bg-accent-solid-hover active:bg-accent-solid-hover active:shadow-none",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive",
        outline:
          "border border-border bg-card text-text-default hover:bg-surface-subtle hover:border-text-default/25",
        secondary:
          "border border-border bg-surface-subtle text-text-default hover:bg-surface",
        ghost:
          "text-text-default hover:bg-surface-subtle",
        link: "text-accent-primary underline-offset-4 hover:underline",
        soft:
          "bg-accent-primary/8 text-accent-primary hover:bg-accent-primary/12",
      },
      size: {
        default: "h-10 px-4 py-2 has-[>svg]:px-3.5",
        sm: "h-8 rounded-full gap-1.5 px-3.5 text-[13px] has-[>svg]:px-2.5",
        xs: "h-7 rounded-full gap-1 px-2.5 text-xs has-[>svg]:px-2",
        lg: "h-11 rounded-full px-5 text-[15px] has-[>svg]:px-4",
        xl: "h-14 rounded-full px-6 text-base has-[>svg]:px-5",
        icon: "size-10 rounded-full",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
