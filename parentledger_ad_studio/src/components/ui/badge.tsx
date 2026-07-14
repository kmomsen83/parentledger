import { cn } from "@/lib/utils";

export function Badge({
  className,
  variant = "default",
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { variant?: "default" | "success" | "warning" | "danger" }) {
  const styles = {
    default: "bg-[#E8F4FC] text-[#1B4F72]",
    success: "bg-[#E8F6F3] text-[#0E6655]",
    warning: "bg-[#FEF5E7] text-[#9A7D0A]",
    danger: "bg-[#FDEDEC] text-[#922B21]",
  }[variant];
  return (
    <div
      className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium", styles, className)}
      {...props}
    />
  );
}
