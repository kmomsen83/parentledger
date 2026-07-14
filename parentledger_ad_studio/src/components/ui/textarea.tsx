import * as React from "react";
import { cn } from "@/lib/utils";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  ({ className, ...props }, ref) => (
    <textarea
      className={cn(
        "flex min-h-[100px] w-full rounded-xl border border-[#D6EAF8] bg-white px-3 py-2 text-sm text-[#1B2631] placeholder:text-[#7F8C8D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5DADE2]",
        className,
      )}
      ref={ref}
      {...props}
    />
  ),
);
Textarea.displayName = "Textarea";
