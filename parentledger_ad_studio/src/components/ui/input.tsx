import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      className={cn(
        "flex h-11 w-full rounded-xl border border-[#D6EAF8] bg-white px-3 py-2 text-sm text-[#1B2631] placeholder:text-[#7F8C8D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5DADE2]",
        className,
      )}
      ref={ref}
      {...props}
    />
  ),
);
Input.displayName = "Input";
