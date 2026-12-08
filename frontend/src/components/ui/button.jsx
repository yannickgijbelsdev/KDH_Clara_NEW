/* eslint-disable */
import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva } from "class-variance-authority";

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#7380b6]/20 active:scale-[0.98] transition-[background-color,color,box-shadow,transform] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-[#7380b6] !text-white shadow-[0_6px_16px_-6px_rgba(115,128,182,0.7)] hover:bg-[#5f6ca3] [&_svg]:!text-white",
        destructive:
          "bg-[#7380b6] !text-white shadow-sm hover:bg-[#5f6ca3] [&_svg]:!text-white",
        outline:
          "bg-white text-zinc-700 border border-black/[0.08] hover:border-black/[0.14] hover:text-zinc-900",
        secondary:
          "bg-zinc-100 text-zinc-700 hover:bg-zinc-200/80 hover:text-zinc-900",
        ghost: "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900",
        link: "text-[#7380b6] underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-8 rounded-full px-3 text-xs",
        lg: "h-11 rounded-full px-7",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

const Button = React.forwardRef(({ className, variant, size, asChild = false, ...props }, ref) => {
  const Comp = asChild ? Slot : "button"
  return (
    <Comp
      className={cn(buttonVariants({ variant, size, className }))}
      ref={ref}
      {...props} />
  );
})
Button.displayName = "Button"

export { Button, buttonVariants }
