"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import {
  Clapperboard,
  FolderKanban,
  ImageIcon,
  LayoutDashboard,
  LogOut,
  Palette,
  Settings,
  Sparkles,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { withBasePath } from "@/lib/base-path";
import { Button } from "@/components/ui/button";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["OWNER", "ADMIN", "EDITOR", "VIEWER"] },
  { href: "/create", label: "Create Ad", icon: Sparkles, roles: ["OWNER", "ADMIN", "EDITOR"] },
  { href: "/projects", label: "Projects", icon: FolderKanban, roles: ["OWNER", "ADMIN", "EDITOR", "VIEWER"] },
  { href: "/media", label: "Media Library", icon: ImageIcon, roles: ["OWNER", "ADMIN", "EDITOR", "VIEWER"] },
  { href: "/brand", label: "Brand Settings", icon: Palette, roles: ["OWNER", "ADMIN"] },
  { href: "/templates", label: "Templates", icon: Clapperboard, roles: ["OWNER", "ADMIN", "EDITOR", "VIEWER"] },
  { href: "/users", label: "Users", icon: Users, roles: ["OWNER", "ADMIN"] },
  { href: "/settings", label: "Settings", icon: Settings, roles: ["OWNER", "ADMIN", "EDITOR", "VIEWER"] },
] as const;

export function AppSidebar() {
  const pathname = usePathname();
  const { data } = useSession();
  const role = data?.user?.role || "VIEWER";

  return (
    <aside className="flex h-full w-64 flex-col border-r border-[#E5EEF5] bg-white/90 px-4 py-6">
      <div className="mb-8 px-2">
        <div className="text-xs font-semibold uppercase tracking-[0.18em] text-[#148F77]">
          ParentLedger
        </div>
        <div className="mt-1 text-xl font-semibold text-[#1B2631]">Ad Studio</div>
        <p className="mt-1 text-xs text-[#5D6D7E]">Internal marketing workspace</p>
        <p className="mt-2 text-xs font-medium text-[#1B4F72]">{role}</p>
      </div>
      <nav className="flex flex-1 flex-col gap-1">
        {NAV.filter((item) => (item.roles as readonly string[]).includes(role)).map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                active
                  ? "bg-[#E8F4FC] text-[#1B4F72]"
                  : "text-[#5D6D7E] hover:bg-[#F8FBFD] hover:text-[#1B4F72]",
              )}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <Button
        variant="ghost"
        className="justify-start gap-3 text-[#5D6D7E]"
        onClick={() =>
          signOut({
            callbackUrl: `${typeof window !== "undefined" ? window.location.origin : ""}${withBasePath("/login")}`,
          })
        }
      >
        <LogOut className="h-4 w-4" />
        Logout
      </Button>
    </aside>
  );
}
