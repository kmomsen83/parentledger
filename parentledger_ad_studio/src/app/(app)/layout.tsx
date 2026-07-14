import { AppSidebar } from "@/components/layout/app-sidebar";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <div className="sticky top-0 hidden h-screen md:block">
        <AppSidebar />
      </div>
      <main className="flex-1 px-4 py-6 md:px-8">{children}</main>
    </div>
  );
}
