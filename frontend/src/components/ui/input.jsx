/* eslint-disable */
import * as React from "react"

import { cn } from "@/lib/utils"

const Input = React.forwardRef(({ className, type, ...props }, ref) => {
  return (
    <input
      type={type}
      className={cn(
        "flex h-10 w-full py-1 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground rounded-xl border border-black/[0.08] bg-white px-3.5 text-base transition-[border-color,box-shadow] hover:border-black/[0.14] placeholder:text-zinc-400 focus-visible:outline-none focus-visible:border-[#7380b6]/60 focus-visible:ring-4 focus-visible:ring-[#7380b6]/15 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className
      )}
      ref={ref}
      {...props} />
  );
})
Input.displayName = "Input"

export { Input }
