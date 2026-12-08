/* eslint-disable */
import * as React from "react"

import { cn } from "@/lib/utils"

const Textarea = React.forwardRef(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        "flex min-h-[72px] w-full py-2.5 rounded-xl border border-black/[0.08] bg-white px-3.5 text-base transition-[border-color,box-shadow] hover:border-black/[0.14] placeholder:text-zinc-400 focus-visible:outline-none focus-visible:border-[#7380b6]/60 focus-visible:ring-4 focus-visible:ring-[#7380b6]/15 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className
      )}
      ref={ref}
      {...props} />
  );
})
Textarea.displayName = "Textarea"

export { Textarea }
